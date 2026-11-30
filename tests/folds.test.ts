import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState, Transaction, type Extension } from '@codemirror/state';
import { codeFolding, foldEffect } from '@codemirror/language';
import { history, undo, redo, undoDepth } from '@codemirror/commands';
import { foldHistoryExtension, moveWithFolds, readFolds } from '../src/folds.ts';
import { planMove } from '../src/move.ts';

const source = '- before\n  - before child\n- moving\n  - child\n    - grandchild\n  - second\n- after\n  - after child';

function fixture(document = source, line = 3, collapsed: [number, number][] = [[1, 2], [4, 5], [7, 8]], extra: Extension = []) {
  let state = EditorState.create({
    doc: document,
    extensions: [codeFolding(), history(), foldHistoryExtension, extra],
  });
  state = state.update({ selection: { anchor: state.doc.line(line).from + 2 } }).state;
  state = state.update({
    effects: [...collapsed].sort((a, b) => a[0] - b[0]).map(([from, to]) => foldEffect.of({ from: state.doc.line(from).to, to: state.doc.line(to).to })),
    annotations: Transaction.addToHistory.of(false),
  }).state;
  const transactions: Transaction[] = [];
  const view = {
    state,
    dispatch(transaction: Transaction) {
      transactions.push(transaction);
      view.state = transaction.state;
    },
  };
  function move(direction: 'up' | 'down') {
    const current = view.state.doc.lineAt(view.state.selection.main.head);
    const plan = planMove(view.state.doc.toString(), current.number - 1, view.state.selection.main.head - current.from, direction);
    assert.ok(plan);
    moveWithFolds(view, plan);
  }
  return { view, transactions, move };
}

function foldContents(state: EditorState) {
  return readFolds(state).map(({ from, to }) => ({
    header: state.doc.lineAt(from).text,
    hidden: state.sliceDoc(from, to),
  })).sort((a, b) => a.header.localeCompare(b.header));
}

for (const direction of ['up', 'down'] as const) {
  for (const collapsedParent of [false, true]) {
    test(`${direction} preserves all nested and neighbouring folds (moving parent collapsed: ${collapsedParent})`, () => {
      const folds: [number, number][] = [[1, 2], [4, 5], [7, 8]];
      if (collapsedParent) folds.push([3, 6]);
      const f = fixture(source, 3, folds);
      const before = foldContents(f.view.state);
      const snapshot = readFolds(f.view.state);
      f.move(direction);
      assert.equal(f.transactions.length, 1);
      assert.equal(undoDepth(f.view.state), 1);
      assert.deepEqual(foldContents(f.view.state), before);
      const movedDocument = f.view.state.doc.toString();
      const movedSnapshot = readFolds(f.view.state);
      assert.equal(undo(f.view), true);
      assert.equal(f.view.state.doc.toString(), source);
      assert.deepEqual(readFolds(f.view.state), snapshot);
      assert.equal(redo(f.view), true);
      assert.equal(f.view.state.doc.toString(), movedDocument);
      assert.deepEqual(readFolds(f.view.state), movedSnapshot);
    });
  }
}

test('fully expanded lists stay expanded during moves, undo, and redo', () => {
  const f = fixture(source, 3, []);
  f.move('down');
  assert.deepEqual(readFolds(f.view.state), []);
  undo(f.view);
  assert.deepEqual(readFolds(f.view.state), []);
  redo(f.view);
  assert.deepEqual(readFolds(f.view.state), []);
});

test('skipping blank separators and a heading retains fold states', () => {
  const document = '- moving\n  - child\n    - grandchild\n\n# Heading\n- other\n  - other child';
  const f = fixture(document, 1, [[1, 3], [2, 3], [6, 7]]);
  const before = foldContents(f.view.state);
  f.move('down');
  assert.equal(f.view.state.doc.toString(), '\n# Heading\n- moving\n  - child\n    - grandchild\n- other\n  - other child');
  assert.deepEqual(foldContents(f.view.state), before);
  undo(f.view);
  assert.equal(f.view.state.doc.toString(), document);
  assert.deepEqual(foldContents(f.view.state), before);
});

test('each consecutive move is its own undo event', () => {
  const document = '- a\n  - child\n- b\n- c';
  const f = fixture(document, 1, [[1, 2]]);
  f.move('down');
  const once = f.view.state.doc.toString();
  f.move('down');
  assert.equal(undoDepth(f.view.state), 2);
  undo(f.view);
  assert.equal(f.view.state.doc.toString(), once);
  undo(f.view);
  assert.equal(f.view.state.doc.toString(), document);
  assert.deepEqual(foldContents(f.view.state), [{ header: '- a', hidden: '\n  - child' }]);
});

test('typing adjacent to a move does not merge with that move in history', () => {
  const f = fixture();
  const before = foldContents(f.view.state);
  f.move('down');
  const moved = f.view.state.doc.toString();
  f.view.dispatch(f.view.state.update({ changes: { from: 0, insert: 'prefix ' }, userEvent: 'input.type' }));
  assert.equal(undoDepth(f.view.state), 2);
  undo(f.view);
  assert.equal(f.view.state.doc.toString(), moved);
  undo(f.view);
  assert.equal(f.view.state.doc.toString(), source);
  assert.deepEqual(foldContents(f.view.state), before);
});

test('refuses a move that would split a collapsed heading region, without modifying the editor', () => {
  const document = '# Heading\n- a\n  - child\n# End';
  const f = fixture(document, 1, [[1, 3]]);
  const folds = readFolds(f.view.state);
  assert.throws(() => f.move('down'), /split a collapsed region/);
  assert.equal(f.view.state.doc.toString(), document);
  assert.deepEqual(readFolds(f.view.state), folds);
  assert.equal(f.transactions.length, 0);
});

test('refuses a host-filtered edit rather than applying mismatched folds', () => {
  const f = fixture(source, 3, [[4, 5]], EditorState.changeFilter.of(() => false));
  assert.throws(() => f.move('down'), /could not preserve/);
  assert.equal(f.transactions.length, 0);
});

for (const direction of ['up', 'down'] as const) {
  test(`${direction} treats a fold ending at the next line start as exclusive`, () => {
    const f = fixture(source, 3, []);
    f.view.dispatch(f.view.state.update({
      effects: foldEffect.of({ from: f.view.state.doc.line(1).to, to: f.view.state.doc.line(3).from }),
      annotations: Transaction.addToHistory.of(false),
    }));
    const before = foldContents(f.view.state);
    f.move(direction);
    assert.deepEqual(foldContents(f.view.state), before);
    undo(f.view);
    assert.deepEqual(foldContents(f.view.state), before);
  });
}

for (const prefix of ['', '# ']) {
  test(`two up moves across ${JSON.stringify(prefix)}Heading 2 preserve nested folds and undo independently`, () => {
    const document = [`${prefix}Heading 1`, '- [ ] a', '- [ ] b', '- [ ] c', '  - child c', '',
      `${prefix}Heading 2`, '- [ ] d', '  - child d', '    - grandchild d', '- [ ] e', '- [ ] f'].join('\n');
    const f = fixture(document, 8, [[4, 5], [8, 10], [9, 10]]);
    const before = foldContents(f.view.state);
    const initialFolds = readFolds(f.view.state);
    f.move('up');
    const once = f.view.state.doc.toString();
    assert.equal(once, [`${prefix}Heading 1`, '- [ ] a', '- [ ] b', '- [ ] c', '  - child c',
      '- [ ] d', '  - child d', '    - grandchild d', '', `${prefix}Heading 2`, '- [ ] e', '- [ ] f'].join('\n'));
    assert.deepEqual(foldContents(f.view.state), before);
    f.move('up');
    const twice = f.view.state.doc.toString();
    assert.equal(twice, [`${prefix}Heading 1`, '- [ ] a', '- [ ] b', '- [ ] d', '  - child d',
      '    - grandchild d', '- [ ] c', '  - child c', '', `${prefix}Heading 2`, '- [ ] e', '- [ ] f'].join('\n'));
    assert.deepEqual(foldContents(f.view.state), before);
    assert.equal(undoDepth(f.view.state), 2);
    undo(f.view);
    assert.equal(f.view.state.doc.toString(), once);
    assert.deepEqual(foldContents(f.view.state), before);
    undo(f.view);
    assert.equal(f.view.state.doc.toString(), document);
    assert.deepEqual(readFolds(f.view.state), initialFolds);
    redo(f.view);
    redo(f.view);
    assert.equal(f.view.state.doc.toString(), twice);
    assert.deepEqual(foldContents(f.view.state), before);
  });
}
