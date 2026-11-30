import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import * as stateAPI from '@codemirror/state';
import * as languageAPI from '@codemirror/language';
import * as commandsAPI from '@codemirror/commands';
import type { EditorView, PluginValue } from '@codemirror/view';
import type { Command, Editor, MarkdownFileInfo } from 'obsidian';

const bundle = await build({ entryPoints: ['src/main.ts'], bundle: true, external: ['obsidian', '@codemirror/*'], format: 'cjs', write: false });

function fixture(document = '- a\n  - child\n- b', line = 0, column = 2) {
  const commands: Command[] = [];
  const transactions: stateAPI.Transaction[] = [];
  const notices: string[] = [];
  let multiple = false;
  let pluginValue: PluginValue;
  let attach: (view: EditorView) => PluginValue;
  const cm = {
    state: stateAPI.EditorState.create({ doc: document }),
    dispatch(transaction: stateAPI.Transaction) {
      transactions.push(transaction);
      cm.state = transaction.state;
    },
  };
  cm.state = cm.state.update({ selection: { anchor: cm.state.doc.line(line + 1).from + column } }).state;
  const editor = {
    getValue: () => cm.state.doc.toString(),
    getCursor: () => {
      const position = cm.state.selection.main.head;
      const line = cm.state.doc.lineAt(position);
      return { line: line.number - 1, ch: position - line.from };
    },
    somethingSelected: () => !cm.state.selection.main.empty,
    listSelections: () => {
      const position = (offset: number) => {
        const line = cm.state.doc.lineAt(offset);
        return { line: line.number - 1, ch: offset - line.from };
      };
      const selection = { anchor: position(cm.state.selection.main.anchor), head: position(cm.state.selection.main.head) };
      return multiple ? [selection, selection] : [selection];
    },
  } as unknown as Editor;
  const view = { editor, file: { path: 'note.md' } } as MarkdownFileInfo;
  const editorInfoField = stateAPI.StateField.define({ create: () => view, update: (value) => value });
  class Plugin {
    app = { workspace: { activeEditor: view } };
    addCommand(command: Command) { commands.push(command); }
    registerEditorExtension(extension: stateAPI.Extension) {
      cm.state = stateAPI.EditorState.create({
        doc: cm.state.doc,
        selection: cm.state.selection,
        extensions: [editorInfoField, languageAPI.codeFolding(), commandsAPI.history(), extension],
      });
      pluginValue = attach(cm as unknown as EditorView);
    }
  }
  const module = { exports: {} as { default: new () => { onload(): void } } };
  runInNewContext(bundle.outputFiles[0].text, {
    module,
    exports: module.exports,
    require: (name: string) => {
      if (name === 'obsidian') return { Plugin, editorInfoField, Notice: class { constructor(message: string) { notices.push(message); } } };
      if (name === '@codemirror/state') return stateAPI;
      if (name === '@codemirror/language') return languageAPI;
      if (name === '@codemirror/commands') return commandsAPI;
      if (name === '@codemirror/view') return {
        ViewPlugin: { fromClass: (constructor: new (view: EditorView) => PluginValue) => {
          attach = (view) => new constructor(view);
          return [];
        } },
      };
      assert.fail(`Unexpected runtime module: ${name}`);
    },
    // No navigator: moving must not attempt clipboard access.
    console: { ...console, error: () => {} },
  });
  new module.exports.default().onload();
  function invoke(id: string, checking = false) {
    return commands.find((command) => command.id === id)!.editorCheckCallback!(checking, editor, view);
  }
  return {
    commands, transactions, notices, invoke, cm,
    read: () => ({ document: editor.getValue(), cursor: editor.getCursor() }),
    select: (anchor = 0, head = 3) => {
      cm.state = cm.state.update({ selection: { anchor, head } }).state;
    },
    multiple: () => { multiple = true; },
    detach: () => pluginValue.destroy!(),
  };
}

test('plugin registers six standard editor commands and no default hotkeys', () => {
  const f = fixture();
  assert.deepEqual(f.commands.map((command) => command.id).sort(), [
    'copy-subtree', 'cut-subtree', 'delete-subtree', 'move-subtree-down', 'move-subtree-up', 'select-subtree',
  ]);
  assert.ok(f.commands.every((command) => !command.hotkeys && command.editorCheckCallback));
});

test('registered public editor extension applies each move in one fold-aware transaction', () => {
  const f = fixture();
  assert.equal(f.invoke('move-subtree-down', true), true);
  assert.equal(f.transactions.length, 0, 'availability checks do not edit');
  assert.equal(f.invoke('move-subtree-down'), true);
  assert.equal(f.transactions.length, 1);
  assert.deepEqual(f.read(), { document: '- b\n- a\n  - child', cursor: { line: 1, ch: 2 } });
  f.invoke('move-subtree-up');
  assert.equal(f.transactions.length, 2);
  assert.deepEqual(f.read(), { document: '- a\n  - child\n- b', cursor: { line: 0, ch: 2 } });
  assert.deepEqual(f.notices, []);
});

test('move commands do not edit with multiple carets', () => {
  const f = fixture();
  f.multiple();
  assert.equal(f.invoke('move-subtree-down'), false);
  assert.equal(f.transactions.length, 0);
});

test('detached editors do not fall back to a move that could lose folds', async () => {
  const f = fixture();
  const before = f.read();
  f.detach();
  f.invoke('move-subtree-down');
  await Promise.resolve();
  assert.equal(f.transactions.length, 0);
  assert.deepEqual(f.read(), before);
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], /fold-aware editor is not ready/);
});

test('registered move commands preserve a collapsed subtree through undo/redo', () => {
  const f = fixture();
  f.cm.dispatch(f.cm.state.update({
    effects: languageAPI.foldEffect.of({ from: 3, to: 13 }),
    annotations: stateAPI.Transaction.addToHistory.of(false),
  }));
  const hidden = () => {
    const result: string[] = [];
    languageAPI.foldedRanges(f.cm.state).between(0, f.cm.state.doc.length, (from, to) => {
      result.push(f.cm.state.sliceDoc(from, to));
    });
    return result;
  };
  assert.deepEqual(hidden(), ['\n  - child']);
  f.invoke('move-subtree-down');
  assert.deepEqual(hidden(), ['\n  - child']);
  assert.equal(commandsAPI.undoDepth(f.cm.state), 1);
  commandsAPI.undo(f.cm);
  assert.deepEqual(hidden(), ['\n  - child']);
  commandsAPI.redo(f.cm);
  assert.deepEqual(hidden(), ['\n  - child']);
  assert.deepEqual(f.notices, []);
});

test('two registered move-up commands keep the separator above a plain heading and never drag it along', () => {
  const f = fixture('Heading 1\n- [ ] a\n- [ ] b\n- [ ] c\n\nHeading 2\n- [ ] d\n- [ ] e\n- [ ] f\n', 6, 7);
  f.invoke('move-subtree-up');
  assert.deepEqual(f.read(), {
    document: 'Heading 1\n- [ ] a\n- [ ] b\n- [ ] c\n- [ ] d\n\nHeading 2\n- [ ] e\n- [ ] f\n',
    cursor: { line: 4, ch: 7 },
  });
  f.invoke('move-subtree-up');
  assert.deepEqual(f.read(), {
    document: 'Heading 1\n- [ ] a\n- [ ] b\n- [ ] d\n- [ ] c\n\nHeading 2\n- [ ] e\n- [ ] f\n',
    cursor: { line: 3, ch: 7 },
  });
  assert.equal(f.transactions.length, 2);
  assert.deepEqual(f.notices, []);
});

test('only move commands opt into native hotkey repetition', () => {
  const f = fixture();
  for (const command of f.commands) assert.equal(command.repeatable, command.id.startsWith('move-'));
});

test('selected subtrees move repeatedly, preserving selection direction and undo', () => {
  for (const backward of [false, true]) {
    const f = fixture('- a\n  - child\n- b\n- c\n- d');
    const end = '- a\n  - child\n- b\n'.length;
    f.select(backward ? end : 0, backward ? 0 : end);
    const initial = f.cm.state.selection;
    assert.equal(f.invoke('delete-subtree', true), false);
    assert.equal(f.invoke('move-subtree-down', true), true);
    f.invoke('move-subtree-down');
    assert.equal(f.read().document, '- c\n- a\n  - child\n- b\n- d');
    assert.equal(f.cm.state.sliceDoc(f.cm.state.selection.main.from, f.cm.state.selection.main.to), '- a\n  - child\n- b\n');
    f.invoke('move-subtree-down');
    assert.equal(f.read().document, '- c\n- d\n- a\n  - child\n- b');
    assert.equal(f.cm.state.selection.main.anchor > f.cm.state.selection.main.head, backward);
    assert.equal(commandsAPI.undoDepth(f.cm.state), 2);
    commandsAPI.undo(f.cm);
    commandsAPI.undo(f.cm);
    assert.equal(f.read().document, '- a\n  - child\n- b\n- c\n- d');
    assert.ok(f.cm.state.selection.eq(initial));
    commandsAPI.redo(f.cm);
    assert.equal(f.read().document, '- c\n- a\n  - child\n- b\n- d');
    assert.deepEqual(f.notices, []);
  }
});

test('a selected block preserves its own and neighbouring folds through moves and history', () => {
  const source = '- a\n  - child a\n- b\n- c\n  - child c\n- d';
  const f = fixture(source);
  const childAEnd = source.indexOf('\n- b');
  const c = source.indexOf('\n- c') + 1;
  const childCEnd = source.indexOf('\n- d');
  f.cm.dispatch(f.cm.state.update({
    effects: [
      languageAPI.foldEffect.of({ from: 3, to: childAEnd }),
      languageAPI.foldEffect.of({ from: c + 3, to: childCEnd }),
    ],
    annotations: stateAPI.Transaction.addToHistory.of(false),
  }));
  f.select(0, c);
  const folds = () => {
    const result: string[] = [];
    languageAPI.foldedRanges(f.cm.state).between(0, f.cm.state.doc.length, (from, to) => {
      result.push(f.cm.state.sliceDoc(from, to));
    });
    return result.sort();
  };
  const expected = folds();
  f.invoke('move-subtree-down');
  assert.deepEqual(f.notices, []);
  assert.equal(f.read().document, '- c\n  - child c\n- a\n  - child a\n- b\n- d');
  assert.deepEqual(folds(), expected);
  assert.equal(f.cm.state.sliceDoc(f.cm.state.selection.main.from, f.cm.state.selection.main.to), source.slice(0, c));
  commandsAPI.undo(f.cm);
  assert.equal(f.read().document, source);
  assert.deepEqual(folds(), expected);
  commandsAPI.redo(f.cm);
  assert.deepEqual(folds(), expected);
  assert.deepEqual(f.notices, []);
});
