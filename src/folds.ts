import { EditorState, StateEffect, Transaction, type Extension } from '@codemirror/state';
import { foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import { invertedEffects, isolateHistory } from '@codemirror/commands';
import type { TextRange } from './range.ts';
import type { MovePlan } from './move.ts';

export function readFolds(state: EditorState): TextRange[] {
  const result: TextRange[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => { result.push({ from, to }); });
  return result;
}

// A complete snapshot preserves expanded nodes too, by removing stale folds.
// History stores its inverse so undo/redo restore the folds with the text.
const restoreFolds = StateEffect.define<readonly TextRange[]>({
  map: (ranges, changes) => ranges.map(({ from, to }) => ({
    from: changes.mapPos(from, 1), to: changes.mapPos(to, -1),
  })).filter(({ from, to }) => from < to),
});

export const foldHistoryExtension: Extension = [
  invertedEffects.of((transaction) => transaction.effects.some((effect) => effect.is(restoreFolds))
    ? [restoreFolds.of(readFolds(transaction.startState))] : []),
  EditorState.transactionExtender.of((transaction) => {
    const snapshot = transaction.effects.find((effect) => effect.is(restoreFolds));
    if (!snapshot) return null;
    const effects: StateEffect<unknown>[] = [];
    foldedRanges(transaction.startState).map(transaction.changes).between(0, transaction.newDoc.length, (from, to) => {
      effects.push(unfoldEffect.of({ from, to }));
    });
    for (const range of [...snapshot.value].sort((a, b) => a.from - b.from || a.to - b.to)) effects.push(foldEffect.of(range));
    return { effects };
  }),
];

/** Remap whole fold contents, not just the final descendant's endpoint. */
function remapFolds(state: EditorState, next: EditorState['doc'], lineMap: number[]): TextRange[] {
  return readFolds(state).map((fold) => {
    const start = state.doc.lineAt(fold.from);
    // Fold endpoints are exclusive; a fold ending at the following line's
    // start does not contain that following line's content.
    const end = state.doc.lineAt(fold.to - 1);
    const mapped = lineMap.slice(start.number - 1, end.number);
    const first = lineMap[start.number - 1];
    let minimum = first;
    let last = first;
    for (const line of mapped) {
      minimum = Math.min(minimum, line);
      last = Math.max(last, line);
    }
    // A fold cannot represent disjoint text, or descendants moved before its
    // header. Refuse such moves rather than silently unfolding/reassigning it.
    if (minimum !== first || last - first + 1 !== mapped.length ||
        (lineMap[end.number - 1] !== last && fold.to < end.to)) {
      throw new Error('This move would split a collapsed region. Expand that region first.');
    }
    return {
      from: next.line(first + 1).from + fold.from - start.from,
      to: Math.min(next.length, lineMap[end.number - 1] === last
        ? next.line(last + 1).from + fold.to - end.from
        : next.line(last + 1).to + fold.to - end.to),
    };
  });
}

/** One document transaction, using only public CodeMirror APIs bundled by Obsidian. */
export function moveWithFolds(view: { state: EditorState; dispatch(transaction: Transaction): void }, plan: MovePlan): void {
  const changes = { from: plan.range.from, to: plan.range.to, insert: plan.text };
  const next = view.state.changes(changes).apply(view.state.doc);
  const folds = remapFolds(view.state, next, plan.lineMap);
  const headPosition = plan.selection?.head ?? plan.cursor;
  const anchorPosition = plan.selection?.anchor ?? headPosition;
  const head = next.line(headPosition.line + 1).from + headPosition.ch;
  const anchor = next.line(anchorPosition.line + 1).from + anchorPosition.ch;
  if (folds.some(({ from, to }) => (from < head && head < to) || (from < anchor && anchor < to))) {
    throw new Error('This move would place the caret inside a collapsed region. Expand that region first.');
  }
  const transaction = view.state.update({
    changes,
    selection: { anchor, head },
    scrollIntoView: true,
    effects: restoreFolds.of(folds),
    annotations: [isolateHistory.of('full'), Transaction.userEvent.of('move')],
  });
  const actual = readFolds(transaction.state);
  const expected = [...folds].sort((a, b) => a.from - b.from || a.to - b.to);
  actual.sort((a, b) => a.from - b.from || a.to - b.to);
  if (transaction.newDoc.toString() !== next.toString() || JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('The editor could not preserve the collapsed regions. No move was applied.');
  }
  view.dispatch(transaction);
}
