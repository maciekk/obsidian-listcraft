import { Notice, Plugin, editorInfoField, type Editor, type MarkdownFileInfo } from 'obsidian';
import { ViewPlugin, type EditorView } from '@codemirror/view';
import { foldHistoryExtension, moveWithFolds } from './folds.ts';
import { executeCommand, type CommandKind, type CommandTarget } from './commands.ts';

export default class ListcraftPlugin extends Plugin {
  private editorViews = new WeakMap<Editor, EditorView>();

  onload(): void {
    const views = this.editorViews;
    this.registerEditorExtension([foldHistoryExtension, ViewPlugin.fromClass(class {
      private editor?: Editor;
      constructor(private view: EditorView) { this.update(); }
      update(): void {
        const editor = this.view.state.field(editorInfoField, false)?.editor;
        if (editor === this.editor) return;
        this.destroy();
        this.editor = editor;
        if (editor) views.set(editor, this.view);
      }
      destroy(): void {
        if (this.editor && views.get(this.editor) === this.view) views.delete(this.editor);
        this.editor = undefined;
      }
    })]);
    const commands: { kind: CommandKind; id: string; name: string }[] = [
      ...(['cut', 'copy', 'delete', 'select'] as const).map((kind) => ({
        kind, id: `${kind}-subtree`, name: `${kind[0].toUpperCase()}${kind.slice(1)} subtree`,
      })),
      { kind: 'move-up', id: 'move-subtree-up', name: 'Move subtree up' },
      { kind: 'move-down', id: 'move-subtree-down', name: 'Move subtree down' },
    ];
    for (const { kind, id, name } of commands) {
      this.addCommand({
        id,
        name,
        repeatable: kind === 'move-up' || kind === 'move-down',
        editorCheckCallback: (checking, editor, view) => {
          if (!this.available(editor, kind)) return false;
          if (!checking) void this.run(kind, editor, view);
          return true;
        },
      });
    }
  }

  private available(editor: Editor, kind: CommandKind): boolean {
    return editor.listSelections().length === 1 &&
      (kind === 'move-up' || kind === 'move-down' || !editor.somethingSelected());
  }

  private async run(kind: CommandKind, editor: Editor, view: MarkdownFileInfo): Promise<void> {
    const target: CommandTarget = {
      read: () => ({
        document: editor.getValue(),
        line: editor.getCursor().line,
        column: editor.getCursor().ch,
        selection: JSON.stringify(editor.listSelections()),
        moveSelection: editor.listSelections()[0],
        context: view.file?.path ?? '',
        available: this.available(editor, kind) && view.editor === editor &&
          this.app.workspace.activeEditor?.editor === editor,
      }),
      select: (range) => editor.setSelection(editor.offsetToPos(range.from), editor.offsetToPos(range.to)),
      move: (plan) => {
        const editorView = this.editorViews.get(editor);
        if (!editorView) throw new Error('The fold-aware editor is not ready. Reopen the note and try again.');
        moveWithFolds(editorView, plan);
      },
      remove: (range, cursor) => {
        // Offsets before the removed range don't change. At EOF the resulting
        // cursor can fall before that range, so compute it against the old text.
        const position = editor.offsetToPos(cursor);
        editor.transaction({
          changes: [{ from: editor.offsetToPos(range.from), to: editor.offsetToPos(range.to), text: '' }],
          selection: { from: position, to: position },
        });
      },
    };
    try {
      const result = await executeCommand(kind, target, (text) => navigator.clipboard.writeText(text));
      if (result === 'changed') new Notice('Subtree copied, but not cut: the document or cursor changed.');
    } catch (error) {
      console.error('Listcraft:', error);
      const detail = kind.startsWith('move-') && error instanceof Error ? `${error.message} `
        : kind === 'cut' || kind === 'copy' ? 'Check clipboard permissions. ' : '';
      new Notice(`Could not ${kind.replace('-', ' ')} subtree. ${detail}No further changes made.`);
    }
  }
}
