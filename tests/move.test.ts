import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planMove } from '../src/move.ts';
import { discoverRange } from '../src/range.ts';

function move(source: string, line: number, direction: 'up' | 'down', column = 2) {
  const plan = planMove(source, line, column, direction);
  assert.ok(plan, 'expected a move');
  return { document: source.slice(0, plan.range.from) + plan.text + source.slice(plan.range.to), cursor: plan.cursor };
}

const cases: [string, string, number, 'up' | 'down', string, number][] = [
  ['simple up', '- a\n- b\n- c', 1, 'up', '- b\n- a\n- c', 0],
  ['simple down', '- a\n- b\n- c', 1, 'down', '- a\n- c\n- b', 2],
  ['up over previous complete subtree', '- a\n  - a1\n    - a2\n- b\n  - b1\n- c', 3, 'up',
    '- b\n  - b1\n- a\n  - a1\n    - a2\n- c', 0],
  ['down over next complete subtree', '- a\n  - a1\n- b\n  - b1\n    - b2\n- c', 0, 'down',
    '- b\n  - b1\n    - b2\n- a\n  - a1\n- c', 3],
  ['nested siblings up', '- root\n  - a\n    - child\n  - b\n- end', 3, 'up',
    '- root\n  - b\n  - a\n    - child\n- end', 1],
  ['nested siblings down', '- root\n  - a\n    - child\n  - b\n- end', 1, 'down',
    '- root\n  - b\n  - a\n    - child\n- end', 2],
  ['continuation caret follows owning item', '- a\n  continued\n- b\n  more\n- c', 1, 'down',
    '- b\n  more\n- a\n  continued\n- c', 3],
  ['continuation in previous subtree', '- a\n\n  continued\n- b\n- c', 3, 'up',
    '- b\n- a\n\n  continued\n- c', 0],
  ['blank line down', '- a\n  - child\n\n# H2\n- b', 0, 'down',
    '\n# H2\n- a\n  - child\n- b', 2],
  ['blank line up', '# H1\n- a\n\n- b\n  - child', 3, 'up',
    '# H1\n- b\n  - child\n- a\n', 1],
  ['heading down', '# H1\n- a\n  - child\n# H2\n- b', 1, 'down',
    '# H1\n# H2\n- a\n  - child\n- b', 2],
  ['heading up', '# H1\n- a\n\n# H2\n- b\n  - child', 4, 'up',
    '# H1\n- a\n- b\n  - child\n\n# H2', 2],
  ['ordinary line swaps with previous subtree', '- a\n  - child\n# heading\nbody', 2, 'up',
    '# heading\n- a\n  - child\nbody', 0],
  ['ordinary line swaps with next subtree', '# heading\n- a\n  - child\n- b', 0, 'down',
    '- a\n  - child\n# heading\n- b', 2],
  ['paragraph down', 'first\nsecond\nthird', 0, 'down', 'second\nfirst\nthird', 1],
  ['EOF without newline up', '- a\n  - child\n- b', 2, 'up', '- b\n- a\n  - child', 0],
  ['EOF without newline down', '- a\n- b\n  - child', 0, 'down', '- b\n  - child\n- a', 2],
  ['EOF with newline up', '- a\n- b\n', 1, 'up', '- b\n- a\n', 0],
  ['EOF with newline down', '- a\n- b\n', 0, 'down', '- b\n- a\n', 1],
  ['tabs and checkbox formatting', '* [ ] a\t \n\t+ [x] child\n2) b', 0, 'down',
    '2) b\n* [ ] a\t \n\t+ [x] child', 1],
  ['ordered lists preserved without renumbering', '1. a\n   - child\n2. b\n3. c', 2, 'up',
    '2. b\n1. a\n   - child\n3. c', 0],
  ['CRLF preserved', '- a\r\n  - child\r\n- b', 0, 'down', '- b\r\n- a\r\n  - child', 1],
  ['CRLF with final newline', '- a\r\n- b\r\n', 1, 'up', '- b\r\n- a\r\n', 0],
  ['unicode and whitespace preserved', '- café 🌲  \n  - 子\n- 😀', 2, 'up', '- 😀\n- café 🌲  \n  - 子', 0],
  ['fenced code in preceding subtree', '- a\n  ```\n  - fake\n  ```\n- b', 4, 'up',
    '- b\n- a\n  ```\n  - fake\n  ```', 0],
  ['fenced code caret moves whole owning item', '- a\n  ```\n  - fake\n  ```\n- b', 2, 'down',
    '- b\n- a\n  ```\n  - fake\n  ```', 3],
  ['nested move across blank', '- root\n  - a\n\n  - b\n- next', 3, 'up',
    '- root\n  - b\n  - a\n\n- next', 1],
  ['nested move across ancestor sibling keeps raw indentation', '- root\n  - a\n- next\n  - child', 1, 'down',
    '- root\n- next\n  - child\n  - a', 3],
];

for (const [name, source, line, direction, expected, cursorLine] of cases) {
  test(name, () => {
    const result = move(source, line, direction, 3);
    assert.equal(result.document, expected);
    assert.deepEqual(result.cursor, { line: cursorLine, ch: 3 });
  });
}

for (const [name, source, line, direction] of [
  ['empty up', '', 0, 'up'],
  ['empty down', '', 0, 'down'],
  ['only trailing blanks', '- a\n\n', 0, 'down'],
  ['only leading blanks', '\n\n- a', 2, 'up'],
  ['ordinary blank is not movable content', '- a\n\n# h', 1, 'down'],
  ['only item up', '- a\n  - child', 0, 'up'],
  ['only item down', '- a\n  - child', 0, 'down'],
  ['last item down', '- a\n- b\n', 1, 'down'],
  ['empty EOF up', '- a\n', 1, 'up'],
  ['first child cannot swap with parent', '- root\n  - a\n  - b', 1, 'up'],
  ['child cannot split parent continuation', '- root\n  - a\n\n  continuation\n- end', 1, 'up'],
  ['child cannot move into ancestor heading', '- root\n  - a\n  # heading\n- end', 1, 'down'],
] as const) {
  test(name, () => assert.equal(planMove(source, line, 0, direction), null));
}

test('repeated moves skip separators while crossing a heading into the next list', () => {
  let document = '# H1\n- a\n  - child\n\n# H2\n- b\n  - child b\n- c';
  let line = 1;
  for (const expected of [
    '# H1\n\n# H2\n- a\n  - child\n- b\n  - child b\n- c',
    '# H1\n\n# H2\n- b\n  - child b\n- a\n  - child\n- c',
    '# H1\n\n# H2\n- b\n  - child b\n- c\n- a\n  - child',
  ]) {
    const result = move(document, line, 'down');
    assert.equal(result.document, expected);
    document = result.document;
    line = result.cursor.line;
  }
});

test('moving sibling subtrees down then up restores text and caret with and without final newline', () => {
  for (const eol of ['\n', '\r\n']) {
    for (const final of ['', eol]) {
      const source = ['- first', '  - child', '- second', '  continued'].join(eol) + final;
      const down = move(source, 0, 'down', 5);
      const up = move(down.document, down.cursor.line, 'up', down.cursor.ch);
      assert.equal(up.document, source);
      assert.deepEqual(up.cursor, { line: 0, ch: 5 });
    }
  }
});

test('the clarified example leaves the blank above the heading', () => {
  const source = '- A\n\n# Heading\n- B';
  assert.equal(move(source, 0, 'down').document, '\n# Heading\n- A\n- B');
});

test('multiple whitespace-only separator lines stay with stationary content', () => {
  const source = '- A\n\n \t\n# Heading\n- B';
  assert.equal(move(source, 0, 'down').document, '\n \t\n# Heading\n- A\n- B');
  const reverse = '# Heading\n\n \t\n- A\n- B';
  assert.equal(move(reverse, 3, 'up').document, '- A\n# Heading\n\n \t\n- B');
});

test('skipping blanks still moves past a whole previous subtree', () => {
  const source = '- a\n  - child\n\n\n- b\n  - child b\n- end';
  assert.equal(move(source, 4, 'up').document, '- b\n  - child b\n- a\n  - child\n\n\n- end');
});

test('internal paragraph blanks remain inside their item, unlike separator blanks', () => {
  const source = '- a\n\n  continuation\n\n# Heading\n- b';
  assert.equal(move(source, 0, 'down').document, '\n# Heading\n- a\n\n  continuation\n- b');
});

test('line map follows every original line, including blanks and the empty EOF line', () => {
  for (const direction of ['up', 'down'] as const) {
    const source = direction === 'down' ? '- a\n\n# Heading\n- b\n' : '# Heading\n\n- a\n- b\n';
    const plan = planMove(source, direction === 'down' ? 0 : 2, 0, direction)!;
    const result = source.slice(0, plan.range.from) + plan.text + source.slice(plan.range.to);
    const before = source.split('\n');
    const after = result.split('\n');
    assert.equal(plan.lineMap.length, before.length);
    assert.equal(new Set(plan.lineMap).size, before.length);
    before.forEach((text, line) => assert.equal(after[plan.lineMap[line]], text));
  }
});

for (const prefix of ['', '# ']) {
  for (const eol of ['\n', '\r\n']) {
    for (const final of ['', eol + eol]) {
      test(`repeated up moves keep ${JSON.stringify(prefix)}headings and separators stationary (${JSON.stringify(eol)}, final ${JSON.stringify(final)})`, () => {
        const heading1 = `${prefix}Heading 1`;
        const heading2 = `${prefix}Heading 2`;
        const assemble = (first: string[]) => [heading1, ...first, '', heading2, '- [ ] e', '- [ ] f'].join(eol) + final;
        let document = [heading1, '- [ ] a', '- [ ] b', '- [ ] c', '', heading2, '- [ ] d', '- [ ] e', '- [ ] f'].join(eol) + final;
        let line = 6;
        for (const firstList of [
          ['- [ ] a', '- [ ] b', '- [ ] c', '- [ ] d'],
          ['- [ ] a', '- [ ] b', '- [ ] d', '- [ ] c'],
          ['- [ ] a', '- [ ] d', '- [ ] b', '- [ ] c'],
          ['- [ ] d', '- [ ] a', '- [ ] b', '- [ ] c'],
        ]) {
          const result = move(document, line, 'up', 7);
          assert.equal(result.document, assemble(firstList));
          assert.deepEqual(result.cursor, { line: 1 + firstList.indexOf('- [ ] d'), ch: 7 });
          document = result.document;
          line = result.cursor.line;
          const range = discoverRange(document, line);
          assert.equal(document.slice(range.from, range.to), `- [ ] d${eol}`, 'the next command must not capture the stationary heading');
        }
      });
    }
  }
}

test('up crosses all leading whitespace-only separator lines before the neighbouring heading', () => {
  const source = '- [ ] c\n\n \t\nHeading 2\n- [ ] d\n- [ ] e';
  const result = move(source, 4, 'up', 7);
  assert.equal(result.document, '- [ ] c\n- [ ] d\n\n \t\nHeading 2\n- [ ] e');
  assert.deepEqual(result.cursor, { line: 1, ch: 7 });
});

test('moving down then up across a heading restores its leading separators', () => {
  const source = '- A\n\n# Heading\n- B';
  const down = move(source, 0, 'down');
  const up = move(down.document, down.cursor.line, 'up');
  assert.equal(up.document, source);
});

function selectedMove(source: string, anchor: { line: number; ch: number }, head: { line: number; ch: number }, direction: 'up' | 'down') {
  const plan = planMove(source, head.line, head.ch, direction, { anchor, head });
  assert.ok(plan);
  return { plan, document: source.slice(0, plan.range.from) + plan.text + source.slice(plan.range.to) };
}

test('selected items include descendants beyond the selection and skip separator gaps', () => {
  const result = selectedMove('- a\n- b\n  - child\n\n# H\n- c', { line: 0, ch: 2 }, { line: 1, ch: 3 }, 'down');
  assert.equal(result.document, '\n# H\n- a\n- b\n  - child\n- c');
  assert.deepEqual(result.plan.selection, { anchor: { line: 2, ch: 2 }, head: { line: 3, ch: 3 } });
});

test('a selection in a continuation paragraph expands to its whole owning child', () => {
  const result = selectedMove('- parent\n  - child\n\n    detail\n  - sibling\n- end', { line: 3, ch: 4 }, { line: 4, ch: 0 }, 'down');
  assert.equal(result.document, '- parent\n  - sibling\n  - child\n\n    detail\n- end');
  assert.deepEqual(result.plan.selection, { anchor: { line: 4, ch: 4 }, head: { line: 5, ch: 0 } });
});

test('column-zero endpoints exclude the following subtree in both selection directions', () => {
  for (const backward of [false, true]) {
    const start = { line: 1, ch: 0 };
    const end = { line: 3, ch: 0 };
    const result = selectedMove('- a\n- b\n- c\n- d\n  - child', backward ? end : start, backward ? start : end, 'up');
    assert.equal(result.document, '- b\n- c\n- a\n- d\n  - child');
    assert.deepEqual(result.plan.selection, {
      anchor: backward ? { line: 2, ch: 0 } : { line: 0, ch: 0 },
      head: backward ? { line: 0, ch: 0 } : { line: 2, ch: 0 },
    });
  }
});

test('selected ancestor includes all descendants without duplication', () => {
  const result = selectedMove('- before\n- parent\n  - a\n  - b\n- after', { line: 1, ch: 2 }, { line: 2, ch: 4 }, 'down');
  assert.equal(result.document, '- before\n- after\n- parent\n  - a\n  - b');
});

test('selected ordinary lines move as one block and boundaries remain no-ops', () => {
  const selection = { anchor: { line: 0, ch: 0 }, head: { line: 2, ch: 0 } };
  assert.equal(planMove('one\ntwo\nthree', 2, 0, 'up', selection), null);
  const result = selectedMove('one\ntwo\nthree', selection.anchor, selection.head, 'down');
  assert.equal(result.document, 'three\none\ntwo');
  assert.deepEqual(result.plan.selection, { anchor: { line: 1, ch: 0 }, head: { line: 2, ch: 3 } });
});
