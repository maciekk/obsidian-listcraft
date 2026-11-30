/** Half-open UTF-16 offsets into the original, unmodified document. */
export interface TextRange {
  from: number;
  to: number;
}

interface Item {
  start: number;
  end: number;
  contentIndent: number;
  paragraph: boolean;
  parent?: Item;
  empty: boolean;
}

interface Marker {
  indent: number;
  contentIndent: number;
  content: string;
  ordered: boolean;
  number: string;
}

interface Fence {
  character: string;
  length: number;
  owner: Item | null;
}

interface HtmlBlock {
  end: RegExp | null; // null: ends at a blank line
  owner: Item | null;
}

function openingHtml(text: string, owner: Item | null, paragraph: boolean): HtmlBlock | null {
  if (text.startsWith('<!--')) return { end: /-->/, owner };
  if (text.startsWith('<?')) return { end: /\?>/, owner };
  if (text.startsWith('<![CDATA[')) return { end: /\]\]>/, owner };
  if (/^<![A-Z]/.test(text)) return { end: />/, owner };
  const raw = /^<(script|pre|style|textarea)(?:\s|>|$)/i.exec(text);
  if (raw) return { end: new RegExp(`</${raw[1]}\\s*>`, 'i'), owner };
  // Treat standalone HTML containers conservatively as opaque, rather than
  // discovering Markdown lists inside their literal body.
  if (!paragraph && /^<\/?[a-zA-Z][^>]*>\s*$/.test(text)) return { end: null, owner };
  return null;
}

function indentation(text: string): { columns: number; length: number } {
  let columns = 0;
  let length = 0;
  for (const character of text) {
    if (character === ' ') columns++;
    else if (character === '\t') columns += 4 - (columns % 4);
    else break;
    length++;
  }
  return { columns, length };
}

function thematicBreak(text: string): boolean {
  return /^(?:\*\s*){3,}$/.test(text) || /^(?:-\s*){3,}$/.test(text) || /^(?:_\s*){3,}$/.test(text);
}

function marker(text: string): Marker | null {
  const indent = indentation(text);
  const rest = text.slice(indent.length);
  if (thematicBreak(rest)) return null;
  const match = /^(?:([-+*])|(\d{1,9})[.)])([ \t]+|$)(.*)$/.exec(rest);
  if (!match) return null;
  const width = match[1] ? 1 : match[2].length + 1;
  let column = indent.columns + width;
  for (const character of match[3]) column += character === '\t' ? 4 - (column % 4) : 1;
  const padding = column - indent.columns - width;
  // CommonMark: five or more spaces after a marker use one space of padding;
  // the remaining whitespace belongs to (potentially indented-code) content.
  const normalPadding = padding >= 1 && padding <= 4;
  return {
    indent: indent.columns,
    contentIndent: indent.columns + width + (normalPadding ? padding : 1),
    content: normalPadding ? match[4] : ' '.repeat(Math.max(0, padding - 1)) + match[4],
    ordered: Boolean(match[2]),
    number: match[2] ?? '',
  };
}

function openingFence(text: string, owner: Item | null): Fence | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return { character: match[1][0], length: match[1].length, owner };
}

function blockStart(text: string): boolean {
  return /^(?:#{1,6}(?:\s|$)|>|`{3,}|~{3,}|<|(?:=+|-+)\s*$)/.test(text) || thematicBreak(text);
}

/**
 * Discover list containers from source, never from rendered/folded lines.
 * This intentionally implements a focused subset of CommonMark block parsing;
 * see README for conservative boundaries and unsupported containers.
 */
export function discoverDocument(document: string): { ranges: TextRange[]; items: TextRange[] } {
  const lines = document.split('\n');
  const starts: number[] = [];
  let offset = 0;
  for (const text of lines) {
    starts.push(offset);
    offset += text.length + 1;
  }
  const stack: Item[] = [];
  const items: Item[] = [];
  const owners: (Item | undefined)[] = [];
  let fence: Fence | null = null;
  let html: HtmlBlock | null = null;
  let frontmatter = lines[0].replace(/\r$/, '') === '---';
  let previousBlank = true;
  let outsideParagraph = false;

  function include(index: number): void {
    owners[index] = stack.at(-1);
    for (const item of stack) item.end = index;
  }

  for (let index = 0; index < lines.length; index++) {
    const text = lines[index].replace(/\r$/, '');
    const indent = indentation(text);
    const trimmed = text.slice(indent.length);
    const blank = trimmed.length === 0;

    if (frontmatter) {
      if (index > 0 && /^(?:---|\.\.\.)$/.test(text)) frontmatter = false;
      continue;
    }

    if (html) {
      if (html.owner && !blank && indent.columns < html.owner.contentIndent) {
        html = null;
        stack.length = 0;
      } else if (html.end === null && blank) {
        html = null;
      } else {
        if (html.owner) include(index);
        if (html.end?.test(text)) html = null;
        previousBlank = blank;
        outsideParagraph = false;
        continue;
      }
    }

    if (fence) {
      // An unindented nonblank line exits a list container even inside a fence.
      if (fence.owner && !blank && indent.columns < fence.owner.contentIndent) {
        fence = null;
        stack.length = 0;
      } else {
        if (fence.owner) include(index);
        const base = fence.owner?.contentIndent ?? 0;
        if (indent.columns >= base && indent.columns <= base + 3 &&
            new RegExp(`^${fence.character}{${fence.length},}\\s*$`).test(trimmed)) {
          fence = null;
        }
        previousBlank = blank;
        outsideParagraph = false;
        continue;
      }
    }

    if (blank) {
      // Defer blank lines: only include them if subsequent included content
      // extends this item's end. Separator blanks stay outside the range.
      // A blank immediately after an empty item closes that container; it
      // cannot capture a later indented paragraph or list as its descendants.
      while (stack.at(-1)?.empty) stack.pop();
      owners[index] = stack.at(-1);
      previousBlank = true;
      outsideParagraph = false;
      continue;
    }

    const candidate = marker(text);
    const deepest = stack.at(-1);
    // Lazy paragraph continuation can be less indented than its container, but
    // cannot cross a blank line or swallow a new block (heading, list, etc.).
    if (!candidate && deepest?.paragraph && !previousBlank && !blockStart(trimmed)) {
      include(index);
      previousBlank = false;
      continue;
    }

    while (stack.length && indent.columns < stack.at(-1)!.contentIndent) stack.pop();
    const parent = stack.at(-1);
    const base = parent?.contentIndent ?? 0;
    const relativeIndent = indent.columns - base;
    const paragraph: boolean = parent ? parent.paragraph && !previousBlank : outsideParagraph;
    const canStartList = candidate && relativeIndent <= 3 &&
      (!paragraph || (!candidate.ordered || candidate.number === '1') && candidate.content.trim() !== '');

    if (canStartList) {
      if (parent) {
        parent.paragraph = false;
        parent.empty = false;
      }
      const item: Item = {
        start: index,
        end: index,
        contentIndent: candidate.contentIndent,
        parent,
        empty: candidate.content.trim().length === 0,
        paragraph: candidate.content.trim().length > 0 &&
          indentation(candidate.content).columns < 4 && !blockStart(candidate.content.trimStart()),
      };
      stack.push(item);
      items.push(item);
      include(index);
      fence = openingFence(candidate.content, item);
      html = openingHtml(candidate.content, item, false);
      if (html?.end?.test(candidate.content)) html = null;
      outsideParagraph = false;
    } else if (parent) {
      parent.empty = false;
      include(index);
      // Indented code cannot open a fence; paragraph text can continue through
      // extra indentation, but after a blank line it becomes a code block.
      const isCode = relativeIndent >= 4 && !paragraph;
      parent.paragraph = !isCode && !blockStart(trimmed);
      if (!isCode && relativeIndent <= 3) {
        fence = openingFence(trimmed, parent);
        html = openingHtml(trimmed, parent, paragraph);
      }
    } else {
      fence = indent.columns <= 3 ? openingFence(trimmed, null) : null;
      html = indent.columns <= 3 ? openingHtml(trimmed, null, paragraph) : null;
      outsideParagraph = !fence && !html && !blockStart(trimmed) && (indent.columns < 4 || outsideParagraph);
    }
    if (html?.end?.test(trimmed)) html = null;
    previousBlank = false;
  }

  function range(first: number, last: number): TextRange {
    return { from: starts[first], to: last + 1 < lines.length ? starts[last + 1] : document.length };
  }
  return {
    ranges: lines.map((_, line) => {
      let owner = owners[line];
      while (owner && line > owner.end) owner = owner.parent;
      return range(owner?.start ?? line, owner?.end ?? line);
    }),
    items: items.map((item) => range(item.start, item.end)),
  };
}

export function discoverRange(document: string, cursorLine: number): TextRange {
  const { ranges } = discoverDocument(document);
  const line = Math.max(0, Math.min(Math.trunc(cursorLine) || 0, ranges.length - 1));
  return ranges[line];
}

/** Shared, pure edit plan; a clipboard write must succeed before applying it. */
export function planRemoval(document: string, range: TextRange): {
  text: string;
  document: string;
  cursor: number;
} {
  const remaining = document.slice(0, range.from) + document.slice(range.to);
  return {
    text: document.slice(range.from, range.to),
    document: remaining,
    cursor: Math.min(range.from, remaining.length),
  };
}
