import { discoverRange, planRemoval, type TextRange } from './range.ts';
import { planMove, type MovePlan, type MoveSelection } from './move.ts';

export type CommandKind = 'cut' | 'copy' | 'delete' | 'select' | 'move-up' | 'move-down';

export interface EditorState {
  document: string;
  line: number;
  column: number;
  selection: string;
  moveSelection?: MoveSelection;
  context: string;
  available: boolean;
}

/** Small adapter boundary keeps clipboard sequencing and edits testable. */
export interface CommandTarget {
  read(): EditorState;
  select(range: TextRange): void;
  remove(range: TextRange, cursor: number): void;
  move(plan: MovePlan): void;
}

export async function executeCommand(
  kind: CommandKind,
  target: CommandTarget,
  writeClipboard: (text: string) => Promise<void>,
): Promise<'done' | 'unavailable' | 'changed'> {
  const state = target.read();
  if (!state.available) return 'unavailable';
  if (kind === 'move-up' || kind === 'move-down') {
    const plan = planMove(state.document, state.line, state.column, kind === 'move-up' ? 'up' : 'down', state.moveSelection);
    if (!plan) return 'unavailable';
    target.move(plan);
    return 'done';
  }
  const range = discoverRange(state.document, state.line);
  const edit = planRemoval(state.document, range);
  if (kind === 'select') {
    target.select(range);
    return 'done';
  }
  if (kind === 'copy' || kind === 'cut') {
    // A rejected write must never reach the destructive operation below.
    await writeClipboard(edit.text);
    if (kind === 'copy') return 'done';
    const current = target.read();
    if (!current.available || current.document !== state.document ||
        current.selection !== state.selection || current.context !== state.context) return 'changed';
  }
  if (range.from !== range.to) target.remove(range, edit.cursor);
  return 'done';
}
