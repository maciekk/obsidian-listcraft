import { discoverDocument, type TextRange } from './range.ts';

export interface MovePlan {
  range: TextRange;
  text: string;
  cursor: { line: number; ch: number };
  /** Original line index -> resulting line index, including blank lines. */
  lineMap: number[];
}

/** Relocate a subtree past the next nonblank unit, leaving separators behind. */
export function planMove(
  document: string,
  cursorLine: number,
  column: number,
  direction: 'up' | 'down',
): MovePlan | null {
  const { ranges, items } = discoverDocument(document);
  const lines = document.split('\n');
  const line = Math.max(0, Math.min(Math.trunc(cursorLine) || 0, lines.length - 1));
  const current = ranges[line];
  if (!document.slice(current.from, current.to).trim()) return null;
  const starts: number[] = [];
  let offset = 0;
  for (const text of lines) {
    starts.push(offset);
    offset += text.length + 1;
  }
  const firstLine = starts.indexOf(current.from);
  const endLine = starts.indexOf(current.to);
  const afterCurrent = endLine < 0 ? lines.length : endLine;
  let adjacentLine = direction === 'up' ? firstLine - 1 : afterCurrent;
  const step = direction === 'up' ? -1 : 1;
  while (adjacentLine >= 0 && adjacentLine < lines.length && !lines[adjacentLine].trim()) adjacentLine += step;
  if (adjacentLine < 0 || adjacentLine >= lines.length) return null;
  const adjacentStart = starts[adjacentLine];
  const adjacentEnd = adjacentLine + 1 < starts.length ? starts[adjacentLine + 1] : document.length;

  // A preceding item's final line may belong to a deeply nested leaf. Choose
  // the largest complete item covering that line which doesn't contain us.
  let neighbour: TextRange | undefined;
  for (const item of items) {
    if (item.from <= adjacentStart && item.to >= adjacentEnd &&
        (direction === 'up' ? item.to === adjacentEnd : item.from === adjacentStart) &&
        (item.to <= current.from || item.from >= current.to) &&
        (!neighbour || item.to - item.from > neighbour.to - neighbour.from)) neighbour = item;
  }
  if (!neighbour) {
    const owner = ranges[adjacentLine];
    if (owner.from < current.to && owner.to > current.from) return null;
    neighbour = { from: adjacentStart, to: adjacentEnd };
  }

  // Leading separators belong to the stationary neighbour. Moving upward
  // must insert before them, not between them and (for example) a heading.
  let beforeNeighbour = starts.indexOf(neighbour.from);
  if (direction === 'up') {
    while (beforeNeighbour > 0 && !lines[beforeNeighbour - 1].trim()) beforeNeighbour--;
  }
  // Rotate current past the neighbour and its separators, leaving those
  // separators with the stationary content in either direction.
  const left = direction === 'up' ? { from: starts[beforeNeighbour], to: current.from } : current;
  const right = direction === 'up' ? current : { from: current.to, to: neighbour.to };
  const leftText = document.slice(left.from, left.to);
  const rightText = document.slice(right.from, right.to);
  const leftEnding = /\r?\n$/.exec(leftText)?.[0] ?? '';
  const rightEnding = /\r?\n$/.exec(rightText)?.[0] ?? '';
  const leftBody = leftText.slice(0, leftText.length - leftEnding.length);
  const rightBody = rightText.slice(0, rightText.length - rightEnding.length);
  const text = rightBody + leftEnding + leftBody + rightEnding;

  const order = lines.map((_, index) => index);
  const moved = order.splice(firstLine, afterCurrent - firstLine);
  const neighbourEnd = starts.indexOf(neighbour.to);
  const insertion = direction === 'up' ? beforeNeighbour
    : (neighbourEnd < 0 ? lines.length : neighbourEnd) - moved.length;
  const reordered = order.slice(0, insertion).concat(moved, order.slice(insertion));
  const lineMap: number[] = [];
  reordered.forEach((oldLine, newLine) => { lineMap[oldLine] = newLine; });
  return {
    range: { from: left.from, to: right.to },
    text,
    cursor: { line: lineMap[line], ch: column },
    lineMap,
  };
}
