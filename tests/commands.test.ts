import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeCommand, type CommandKind, type CommandTarget, type EditorState } from '../src/commands.ts';
import { planRemoval, type TextRange } from '../src/range.ts';
import { type MovePlan } from '../src/move.ts';

function fixture(document = '- before\n- parent\n  - child\n- after', line = 1) {
  const state: EditorState = { document, line, column: 4, selection: `${line}:4`, context: 'note.md', available: true };
  const removals: { range: TextRange; cursor: number }[] = [];
  const selections: TextRange[] = [];
  const clipboard: string[] = [];
  const moves: MovePlan[] = [];
  const target: CommandTarget = {
    read: () => ({ ...state }),
    select: (range) => { selections.push(range); },
    move: (plan) => {
      moves.push(plan);
      state.document = state.document.slice(0, plan.range.from) + plan.text + state.document.slice(plan.range.to);
      state.line = plan.cursor.line;
      state.column = plan.cursor.ch;
    },
    remove: (range, cursor) => {
      removals.push({ range, cursor });
      state.document = planRemoval(state.document, range).document;
    },
  };
  const write = async (text: string) => { clipboard.push(text); };
  return { state, target, removals, selections, clipboard, moves, write };
}

for (const kind of ['cut', 'copy', 'delete', 'select'] as const) {
  test(`${kind} uses the shared subtree range`, async () => {
    const f = fixture();
    const initial = { ...f.state };
    assert.equal(await executeCommand(kind, f.target, f.write), 'done');
    const expected = '- parent\n  - child\n';
    if (kind === 'cut' || kind === 'copy') assert.deepEqual(f.clipboard, [expected]);
    else assert.deepEqual(f.clipboard, []);
    if (kind === 'cut' || kind === 'delete') {
      assert.equal(f.removals.length, 1, 'one transaction request');
      assert.equal(f.state.document, '- before\n- after');
      assert.equal(f.removals[0].cursor, '- before\n'.length);
      assert.equal(initial.document.slice(f.removals[0].range.from, f.removals[0].range.to), expected);
    } else {
      assert.deepEqual(f.state, initial, 'no document/cursor mutation');
      assert.equal(f.removals.length, 0);
    }
    if (kind === 'select') {
      assert.equal(f.selections.length, 1);
      const range = f.selections[0];
      assert.equal(initial.document.slice(range.from, range.to), expected);
    } else assert.deepEqual(f.selections, []);
  });

  test(`${kind} unavailable with a selection or multiple cursors`, async () => {
    const f = fixture();
    f.state.available = false;
    const initial = { ...f.state };
    assert.equal(await executeCommand(kind, f.target, f.write), 'unavailable');
    assert.deepEqual(f.state, initial);
    assert.deepEqual(f.clipboard, []);
    assert.deepEqual(f.removals, []);
    assert.deepEqual(f.selections, []);
  });

  test(`${kind} handles an empty document`, async () => {
    const f = fixture('', 0);
    await executeCommand(kind, f.target, f.write);
    assert.equal(f.state.document, '');
    assert.deepEqual(f.removals, []);
  });
}

for (const kind of ['cut', 'copy'] as const) {
  test(`${kind} clipboard rejection preserves document, cursor and selection`, async () => {
    const f = fixture();
    const initial = { ...f.state };
    await assert.rejects(executeCommand(kind, f.target, async () => { throw new Error('Denied'); }), /Denied/);
    assert.deepEqual(f.state, initial);
    assert.deepEqual(f.removals, []);
    assert.deepEqual(f.selections, []);
  });
}

test('caret column does not affect the range', async () => {
  for (const column of [0, 1, 2, 5, 8]) {
    const f = fixture();
    f.state.selection = `1:${column}`;
    await executeCommand('copy', f.target, f.write);
    assert.deepEqual(f.clipboard, ['- parent\n  - child\n']);
  }
});

test('cut waits for successful clipboard completion before deleting', async () => {
  const f = fixture();
  let finish!: () => void;
  const pending = executeCommand('cut', f.target, () => new Promise<void>((resolve) => { finish = resolve; }));
  assert.deepEqual(f.removals, []);
  finish();
  await pending;
  assert.equal(f.removals.length, 1);
});

for (const property of ['document', 'selection', 'context', 'available'] as const) {
  test(`cut cancels deletion if ${property} changes during clipboard write`, async () => {
    const f = fixture();
    const result = await executeCommand('cut', f.target, async (text) => {
      f.clipboard.push(text);
      if (property === 'available') f.state.available = false;
      else f.state[property] += 'changed';
    });
    assert.equal(result, 'changed');
    assert.deepEqual(f.removals, []);
    assert.equal(f.clipboard.length, 1);
  });
}

for (const kind of ['cut', 'delete'] as const) {
  for (const source of ['- last', '- last\n', 'ordinary', 'ordinary\n']) {
    test(`${kind} handles EOF: ${JSON.stringify(source)}`, async () => {
      const f = fixture(source, 0);
      await executeCommand(kind, f.target, f.write);
      assert.equal(f.state.document, '');
      assert.equal(f.removals.length, 1);
      assert.equal(f.removals[0].cursor, 0);
    });
  }
}

test('all commands have identical boundaries for multiline/fenced items', async () => {
  const source = '- before\n- parent\n\n  continuation\n\n  ```\n  - code\n  ```\n\n- after';
  const ranges: TextRange[] = [];
  let copied = '';
  for (const kind of ['cut', 'copy', 'delete', 'select'] satisfies CommandKind[]) {
    const f = fixture(source);
    await executeCommand(kind, f.target, async (text) => { copied = text; });
    if (kind === 'cut' || kind === 'delete') ranges.push(f.removals[0].range);
    if (kind === 'select') ranges.push(f.selections[0]);
  }
  for (const range of ranges) assert.equal(source.slice(range.from, range.to), copied);
});

for (const kind of ['move-up', 'move-down'] as const) {
  test(`${kind} makes one edit, retains the caret column, and never touches the clipboard`, async () => {
    const f = fixture();
    assert.equal(await executeCommand(kind, f.target, async () => { throw new Error('Clipboard must not be used'); }), 'done');
    assert.equal(f.moves.length, 1);
    assert.equal(f.state.column, 4);
    assert.equal(f.state.line, kind === 'move-up' ? 0 : 2);
    assert.equal(f.state.document, kind === 'move-up'
      ? '- parent\n  - child\n- before\n- after'
      : '- before\n- after\n- parent\n  - child');
    assert.deepEqual(f.removals, []);
    assert.deepEqual(f.selections, []);
    assert.deepEqual(f.clipboard, []);
  });

  test(`${kind} is unavailable with a selection or multiple cursors`, async () => {
    const f = fixture();
    f.state.available = false;
    const before = { ...f.state };
    assert.equal(await executeCommand(kind, f.target, f.write), 'unavailable');
    assert.deepEqual(f.state, before);
    assert.deepEqual(f.moves, []);
  });

  test(`${kind} is a no-op at the document boundary`, async () => {
    const f = fixture('- only\n  - child', 0);
    assert.equal(await executeCommand(kind, f.target, f.write), 'unavailable');
    assert.deepEqual(f.moves, []);
  });
}
