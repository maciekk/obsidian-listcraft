import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverRange, planRemoval } from '../src/range.ts';

function check(source: string, line: number, expected: string): void {
  const range = discoverRange(source, line);
  assert.equal(source.slice(range.from, range.to), expected);
  const edit = planRemoval(source, range);
  assert.equal(edit.text, expected);
  assert.equal(edit.document, source.slice(0, range.from) + source.slice(range.to));
  assert.equal(edit.cursor, Math.min(range.from, edit.document.length));
  assert.equal(edit.document.slice(0, range.from) + edit.text + source.slice(range.to), source);
}

const cases: [string, string, number, string][] = [
  ['single item', '- one\n', 0, '- one\n'],
  ['single item no final newline', '- one', 0, '- one'],
  ['empty item', '-\n- next', 0, '-\n'],
  ['empty item can have a descendant without blank', '-\n  - child\n- next', 0, '-\n  - child\n'],
  ['blank closes empty item before indented list', '-\n\n  - not child\n- next', 0, '-\n'],
  ['blank closes empty item before paragraph', '-\n\n  not continuation\n- next', 0, '-\n'],
  ['empty nested item closes without closing parent', '- parent\n\n  -\n\n    paragraph\n- next', 2, '  -\n'],
  ['empty document', '', 0, ''],
  ['ordinary line', 'before\nhello\nafter', 1, 'hello\n'],
  ['ordinary last line', 'before\nhello', 1, 'hello'],
  ['empty final line', 'before\n', 1, ''],
  ['blank line', 'before\n\nafter', 1, '\n'],
  ['heading is not a section', '# Heading\nparagraph\n- item', 0, '# Heading\n'],
  ['first item', '- a\n- b\n- c', 0, '- a\n'],
  ['middle item', '- a\n- b\n- c', 1, '- b\n'],
  ['last item', '- a\n- b\n- c', 2, '- c'],
  ['last with final newline', '- a\n- b\n', 1, '- b\n'],
  ['descendants', '- a\n- b\n    - b1\n    - b2\n        - b2a\n        - b2b\n- c', 1,
    '- b\n    - b1\n    - b2\n        - b2a\n        - b2b\n'],
  ['nested item', '- a\n  - b\n    - c\n  - d\n- e', 1, '  - b\n    - c\n'],
  ['leaf', '- a\n  - b\n    - c\n  - d\n- e', 2, '    - c\n'],
  ['tabs', '- a\n\t- b\n\t\t- c\n\t- d\n- e', 1, '\t- b\n\t\t- c\n'],
  ['mixed tabs and spaces', '- a\n  - b\n\t- c\n  - d', 1, '  - b\n\t- c\n'],
  ['ordered descendants', '1. a\n   1. b\n      1. c\n   2. d\n2. e', 1, '   1. b\n      1. c\n'],
  ['ordered close parentheses', '10) a\n    1) b\n11) c', 0, '10) a\n    1) b\n'],
  ['mixed bullets', '* a\n  + b\n    1. c\n  - d\n+ e', 0, '* a\n  + b\n    1. c\n  - d\n'],
  ['checkboxes', '- [ ] a\n  - [x] b\n    + [ ] c\n- [x] d', 0, '- [ ] a\n  - [x] b\n    + [ ] c\n'],
  ['indented continuation', '- a\n  continued\n- b', 0, '- a\n  continued\n'],
  ['cursor on continuation', '- a\n  continued\n- b', 1, '- a\n  continued\n'],
  ['lazy continuation', '- a\nunindented continuation\n- b', 1, '- a\nunindented continuation\n'],
  ['lazy nested continuation', '- a\n  - b\nlazy continuation\n- c', 1, '  - b\nlazy continuation\n'],
  ['less-indented lazy continuation', '- a\n  - b\n  continued\n- c', 1, '  - b\n  continued\n'],
  ['continuation paragraph', '- a\n\n  second paragraph\n\n- b', 0, '- a\n\n  second paragraph\n'],
  ['cursor on inner blank', '- a\n\n  second paragraph\n- b', 1, '- a\n\n  second paragraph\n'],
  ['separator blank is ordinary', '- a\n\n- b', 1, '\n'],
  ['blank belongs to surviving ancestor', '- a\n  - b\n\n  continuation\n- c', 2,
    '- a\n  - b\n\n  continuation\n'],
  ['blank between child siblings belongs to parent', '- a\n  - b\n\n  - c\n- d', 2,
    '- a\n  - b\n\n  - c\n'],
  ['final blank after descendants is ordinary', '- a\n  - b\n\n', 2, '\n'],
  ['blank before descendant', '- a\n\n  - b\n\n- c', 0, '- a\n\n  - b\n'],
  ['several separator blanks', '- a\n\n\n- b', 0, '- a\n'],
  ['blank within child', '- a\n  - b\n\n    paragraph\n\n  - c', 1, '  - b\n\n    paragraph\n'],
  ['ordinary paragraph boundary', '- a\n\nparagraph\n  indented text\n- b', 0, '- a\n'],
  ['heading adjacent to list', '- a\n  - b\n# heading\nbody', 0, '- a\n  - b\n'],
  ['ancestor heading boundary', '- a\n  - b\n  ## heading\n  paragraph\n- c', 1, '  - b\n'],
  ['indented heading belongs to parent', '- a\n  ## heading\n  text\n- b', 0, '- a\n  ## heading\n  text\n'],
  ['thematic break not list', '- a\n---\nparagraph', 0, '- a\n'],
  ['spaced thematic break', '- a\n* * *\nparagraph', 0, '- a\n'],
  ['indented thematic break', '- a\n  ***\n- b', 0, '- a\n  ***\n'],
  ['setext line is not sibling', '- a\n  -\n  paragraph\n- b', 0, '- a\n  -\n  paragraph\n'],
  ['less-indented marker is sibling', '- a\n - b\n- c', 0, '- a\n'],
  ['content column not marker column', '100. a\n  - not nested\n- c', 0, '100. a\n'],
  ['nested ordered non-one cannot interrupt', '- a\n  2. text\n- b', 1, '- a\n  2. text\n'],
  ['nested ordered siblings', '- a\n  1. b\n  2. c\n- d', 2, '  2. c\n'],
  ['ordered non-one after blank', '- a\n\n  2. b\n- c', 2, '  2. b\n'],
  ['ordinary ordered-like continuation', 'paragraph\n2. still paragraph\n\nend', 1, '2. still paragraph\n'],
  ['root indented code', '    - code\n        - also code\n\n- real', 0, '    - code\n'],
  ['nested indented code', '- a\n\n      - code\n        - more code\n- b', 2, '- a\n\n      - code\n        - more code\n'],
  ['backtick fence', '```md\n- fake\n  - child\n```\n- real', 1, '- fake\n'],
  ['tilde fence', '~~~markdown\n+ fake\n  + child\n~~~\n- real', 1, '+ fake\n'],
  ['unclosed fence', '```\n- fake\n  - child', 1, '- fake\n'],
  ['short fence cannot close', '````\n```\n- fake\n  - child\n````', 2, '- fake\n'],
  ['fence closing suffix not valid', '```\n``` suffix\n- fake\n  - child\n```', 2, '- fake\n'],
  ['list resumes after fence', '```\n- fake\n```\n- real\n  - child', 3, '- real\n  - child'],
  ['list fence is parent content', '- a\n  ```md\n  - code\n    - code child\n  ```\n- b', 2,
    '- a\n  ```md\n  - code\n    - code child\n  ```\n'],
  ['fence on item line', '- ```\n  - code\n  ```\n- next', 1, '- ```\n  - code\n  ```\n'],
  ['unindented line exits item fence', '- ```\n  code\n- next\n  - child', 0, '- ```\n  code\n'],
  ['extra marker padding starts code', '-     - code\n      - still code\n- next', 0, '-     - code\n      - still code\n'],
  ['trailing spaces preserved', '+ [ ] a  \n  continuation \t\n+ b', 0, '+ [ ] a  \n  continuation \t\n'],
  ['CRLF preserved', '- a\r\n  - b\r\n- c\r\n', 0, '- a\r\n  - b\r\n'],
  ['unicode offsets', '😀 before\n- café 🌲\n  - 子\n- end', 1, '- café 🌲\n  - 子\n'],
  ['YAML is not a Markdown list', '---\ntags:\n  - fake\n    - child\n---\n- real', 2, '  - fake\n'],
  ['list after YAML', '---\ntags: []\n---\n- real\n  - child', 3, '- real\n  - child'],
  ['unclosed YAML is opaque', '---\ntags:\n  - fake\n    - child', 2, '  - fake\n'],
  ['HTML comment is opaque', '<!--\n- fake\n  - child\n-->\n- real', 1, '- fake\n'],
  ['HTML container is opaque', '<div>\n- fake\n  - child\n</div>\n\n- real', 1, '- fake\n'],
  ['raw HTML code is opaque', '<pre>\n- fake\n  - child\n</pre>\n- real', 1, '- fake\n'],
  ['HTML in list belongs to parent', '- a\n  <!--\n  - fake\n    - child\n  -->\n- b', 2,
    '- a\n  <!--\n  - fake\n    - child\n  -->\n'],
  ['list resumes after HTML', '<!--\n- fake\n-->\n- real\n  - child', 3, '- real\n  - child'],
  ['blockquote is not an ordinary list marker', '> - quoted\n>   - child\nparagraph', 0, '> - quoted\n'],
];

for (const [name, source, line, expected] of cases) {
  test(name, () => check(source, line, expected));
}

test('all descendants at arbitrary depth', () => {
  const source = Array.from({ length: 100 }, (_, depth) => `${'  '.repeat(depth)}- level ${depth}`).join('\n');
  check(source + '\n- neighbour', 0, source + '\n');
  check(source + '\n- neighbour', 50, source.split('\n').slice(50).join('\n') + '\n');
});

test('deleting a middle subtree preserves exact neighbouring text', () => {
  const source = '# Title\n\n- before\n- parent\n  + child\n\n  continuation\n\n- after\n\nfooter';
  const edit = planRemoval(source, discoverRange(source, 3));
  assert.equal(edit.document, '# Title\n\n- before\n\n- after\n\nfooter');
  assert.equal(edit.text, '- parent\n  + child\n\n  continuation\n');
  assert.equal(edit.cursor, '# Title\n\n- before\n'.length);
});

test('deleting the final item clamps cursor to the remaining document', () => {
  assert.deepEqual(planRemoval('- only', discoverRange('- only', 0)), { text: '- only', document: '', cursor: 0 });
});
