# Listcraft

A small Obsidian plugin for keyboard-driven structural editing of Markdown lists. No settings, runtime dependencies beyond Obsidian and its bundled CodeMirror, default keybindings, UI additions, or changes to native editor behaviour. Works independently of Outliner and installs no keyboard handlers.

## Install in any vault

Download **listcraft.zip** from the [latest GitHub release](https://github.com/maciekk/obsidian-listcraft/releases/latest). Extract the `listcraft` folder into `<vault>/.obsidian/plugins/`, restart Obsidian, and enable **Listcraft** under **Settings → Community plugins**. Repeat for each vault/computer; hotkeys are configured per vault. This plugin is not yet listed in Obsidian's community catalogue.

Alternatively, download the release's `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/listcraft/`. No `node_modules`, source files, or stylesheet are needed. Optional: [BRAT](https://github.com/TfTHacker/obsidian42-brat) users can add `maciekk/obsidian-listcraft` to install/update from GitHub.

**Upgrading from Subtree Commands:** disable the old plugin before enabling Listcraft; its ID changed from `subtree-commands` to `listcraft`. Preserve your assigned hotkeys by changing command prefixes from `subtree-commands:` to `listcraft:` in `.obsidian/hotkeys.json` while Obsidian is closed, or reassign them in Settings. Command suffixes are unchanged. Remove the old `.obsidian/plugins/subtree-commands/` directory after verifying the new installation.

## Commands

Assign these yourself under **Settings → Hotkeys** (search “Listcraft”):

| Command | Suggested macOS | Suggested Windows/Linux |
| --- | --- | --- |
| Cut subtree | Cmd+Shift+X | Ctrl+Shift+X |
| Copy subtree | Cmd+Shift+C | Ctrl+Shift+C |
| Delete subtree | Cmd+Shift+K | Ctrl+Shift+K |
| Select subtree | Cmd+Shift+A | Ctrl+Shift+A |
| Move subtree up | Your choice | Your choice |
| Move subtree down | Your choice | Your choice |

Existing bindings may conflict. None are registered automatically.

Put a single caret anywhere on an item's line. The command targets that entire item and its descendants, including folded text. A caret on a continuation paragraph targets its owning item. Ordinary lines—including headings—target only that logical line, not a section. Multiple carets make all commands unavailable. Non-empty selections are supported by move commands only (see below). Commands run in an editable Markdown view, not Reading view.

Cut, copy, delete, and select use exactly the same half-open source range. It starts at column zero and includes the final newline if present. Tabs, list markers, checkbox states, spacing, and Markdown are not rewritten. Blank separator lines after the last included content stay untouched; blank lines between included content are included. An internal blank targets the deepest item whose range contains it; a trailing separator blank targets only itself. At an empty EOF there is nothing to remove.

Copy uses the system clipboard without changing the selection or caret. Cut waits for the clipboard write to succeed before deleting anything. If the document, selection, active editor, or note changes while waiting, it copies but cancels deletion and shows a notice. Clipboard rejection leaves the document untouched. Delete never accesses the clipboard. A deletion uses one editor transaction and places the caret at the beginning of the removed range, clamped to EOF.

### Moving between subtrees and lists

**Move subtree up/down** relocates the current subtree past the next **nonblank** complete subtree or ordinary line. Hold the assigned hotkey to keep moving. With a selection, it moves all touched lines and their complete subtrees as one block; touching a continuation paragraph includes its whole owning item. An endpoint at column zero excludes that final line. The selection follows the moved text, preserving its direction, so repeated moves keep targeting the block. It skips any intervening separator blanks in the same keystroke. Those blanks stay with the stationary content, not the moved item. A heading is one line, not a section root. For example, moving A down once:

```markdown
- A

# Heading
- B
```

becomes:

```markdown

# Heading
- A
- B
```

The leading blank in the result is intentional: the blank that preceded the heading still precedes it. Moving **up** inserts before the preceding unit's leading separator blanks too: `- c\n\nHeading 2\n- d` becomes `- c\n- d\n\nHeading 2` in one move. A second move takes only `d` above `c`; it does not drag the heading into the list. Keeping the separator above the heading also prevents a plain-text label from becoming a new lazy continuation of the moved item. Whitespace-only separator lines are also skipped and preserved. Blank-only ordinary lines cannot be moved. **Internal** blank lines inside an item's continuation paragraphs or fenced code stay inside that subtree to preserve its Markdown; they are not separator gaps.

Each move is one isolated, undoable editor transaction, never accesses the clipboard, and keeps the caret or selection on the same text at the same columns (including a caret in a continuation paragraph). Collapsed/expanded states are preserved for the moved subtree, its nested sublists, and neighbouring subtrees; undo/redo restore both the text and its fold snapshot. Indentation, markers, numbering, and internal whitespace are unchanged: moving a nested item across a different nesting level can change its parentage. Ordered lists are not renumbered.

Moves at document boundaries (including when only blank lines remain) are no-ops. Moving a child above its containing parent's opening line, or into the parent's continuation content, is also a no-op rather than splitting the ancestor. The empty cursor line after a final newline is not an extra move target. Line separators remain valid at EOF; a separator left behind at EOF can naturally become an empty final line. Opposite-direction moves need not restore separator placement: use Undo for an exact reversal. As with the other commands, subsequent discovery follows the resulting Markdown structure (including lazy continuations).

If relocating text would split a collapsed region into disjoint pieces, put descendants before its folded header, or force the caret into hidden text, the move is refused with a notice. Expand that containing region first. There is deliberately no fallback that moves text while silently losing fold state.

## Markdown boundaries

Discovery reads the complete source, not the DOM, visible lines, or folding state. It uses list **content columns**, not merely “any greater indentation”:

- `-`, `*`, `+`, ordered `1.` / `1)`, task lists, and mixed nesting are supported. Tabs advance to four-column tab stops, following CommonMark rather than the editor's display-tab setting.
- Continuation paragraphs must be indented to their item's content column after a blank line. Without a blank, plain paragraph text may be a **lazy continuation**, even if unindented. Thus `- item\ncontinued` is one item, whereas `- item\n\nparagraph` is not.
- A nested ordered marker other than `1` cannot interrupt an existing paragraph; after a blank or within an established nested list it can begin an item. Thematic breaks such as `---` and `* * *` are not list items.
- Top-level fenced/indented code is not parsed as a list. Code inside an item belongs to that item, but list-like code does not become a descendant. Both backtick and tilde fences are supported, including unclosed fences and fences opened on an item's first line.
- Unindented headings and other block starts stop a list; correctly indented blocks can belong to the item. An item's range never expands to an unrelated heading section.
- Initial YAML frontmatter and recognized raw HTML blocks are opaque: list-like text inside them does not create items. Outside a list, commands there operate on one line.

This is a focused block scanner, **not a full CommonMark or Obsidian Markdown AST**. Lists inside blockquotes/callouts are not traversed (`> - item` is an ordinary line). It does not interpret every HTML-block variant, Markdown extension, or plugin-specific container. HTML handling recognizes standalone tags, comments, processing instructions, declarations, and raw `pre`/`script`/`style`/`textarea` blocks; it is intentionally conservative. For unfamiliar syntax, use Select subtree to inspect the range before a destructive command. Inline Markdown is preserved, not parsed.

The parsing decisions were checked against the [CommonMark list-item rules](https://spec.commonmark.org/0.31.2/#list-items), [lists](https://spec.commonmark.org/0.31.2/#lists), and [fenced code blocks](https://spec.commonmark.org/0.31.2/#fenced-code-blocks), with ambiguous fixtures also compared against the reference `commonmark` parser during development. That parser is not a project dependency.

## Build and install

Requires Node.js **22.18+**, npm, and Obsidian **1.8+**.

```sh
git clone https://github.com/maciekk/obsidian-listcraft.git ~/src/obsidian-listcraft
cd ~/src/obsidian-listcraft
npm ci
npm run typecheck
npm test
npm run build
```

The build writes `main.js` and an installable directory:

```text
dist/listcraft/
  manifest.json
  main.js
```

Copy that directory to `<vault>/.obsidian/plugins/listcraft/`, then reload Obsidian and enable **Listcraft** under Community plugins. No stylesheet is needed. Desktop and mobile use the public clipboard API; availability/permissions depend on the host. Clipboard failure reports a notice; there is deliberately no insecure clipboard fallback.

For development, run `npm run dev` to watch/rebuild the root `main.js`. Copy `main.js` and `manifest.json` into a test vault's plugin directory, or develop from that directory. Reload the plugin after changes. The watcher does not update `dist`; run `npm run build` for a fresh installable bundle.

## Shared source and releases

Keep one clone at `~/src/obsidian-listcraft/` as the source of truth, independent of any vault. On another computer, clone the same repository; existing clones can use `git pull --ff-only`. Vault installations contain only built files, not separate source copies.

CI runs type checking, tests, and the build for pushes and pull requests. To publish an update:

1. Update the version in `package.json` and `manifest.json` (also update the package lock with `npm install --package-lock-only`). Add that version's minimum Obsidian version to `versions.json`.
2. Run `npm run typecheck`, `npm test`, and `npm run build`; commit and push to `main`.
3. Tag the commit with the exact version, **without `v`**, and push the tag (for example, `git tag 1.3.1 && git push origin 1.3.1`).

The release workflow checks the tag/version, runs tests/build, and publishes `main.js`, `manifest.json`, and `listcraft.zip` on GitHub Releases. Download the new release into each vault, or use BRAT for updates. Building from `main` locally does not automatically update installed vaults.

## Code layout

- `src/range.ts`: pure source-range discovery and removal planning, with UTF-16 offsets.
- `src/move.ts`: pure subtree relocation planning, separator skipping, EOF handling, and line/caret mapping.
- `src/folds.ts`: fold snapshot remapping and transaction/history effects via public CodeMirror APIs. These modules are supplied by Obsidian, external to the bundle; npm installs them only as development dependencies.
- `src/commands.ts`: shared execution logic through a small editor/clipboard adapter; validates state after asynchronous clipboard writes.
- `src/main.ts`: six public Obsidian command registrations, clipboard access, selection, and single-transaction edits.
- `tests/`: Node built-in tests for boundaries, exact text preservation, removal/move plans, shared command ranges, clipboard failure, asynchronous-cut safety, fold-preserving CodeMirror transactions/undo/redo, and the bundled editor adapter. No test framework or runtime Markdown parser.

Future indent/outdent operations can reuse the source ranges without coupling discovery to clipboard or folding APIs. They are not implemented here.

## Manual integration checklist

Use a disposable vault; repeat relevant checks in both Source mode and Live Preview, with Outliner disabled and enabled. These host behaviours cannot be verified by the Node tests and have **not** been exercised in a running Obsidian instance by this build process.

- [ ] Invoke each command at column zero, in the marker/checkbox, mid-text, and at EOL. Confirm identical scope; cut/copy/delete/select are unavailable for non-empty selections, and all commands are unavailable for multiple carets.
- [ ] Fold a parent and nested descendants, then select its subtree. Verify native copy/cut/delete act on all underlying text, including hidden descendants. Repeat expanded and with a folded neighbouring sibling; neighbours must survive.
- [ ] Copy/cut a subtree and paste into another note, vault, and external application. Compare indentation, markers, whitespace, Unicode, and terminating newline. Copy must leave caret, selection, text, and folds alone. Delete must leave the clipboard unchanged.
- [ ] Simulate denied clipboard access (or an unavailable clipboard API): cut/copy should report failure, with no document/selection changes. If a write is delayed, move the caret, edit, or switch notes/panes; a pending cut must not delete.
- [ ] Cut/delete first, middle, final, and only items, including files without final newlines. Undo once restores exactly the text; redo once removes it. Check caret placement and neighbours.
- [ ] Move expanded and folded subtrees up/down past siblings with descendants. Collapse both a parent and one of its nested sublists before testing. Confirm every moved, nested, and neighbouring sublist retains its collapsed/expanded status, including after undo/redo. Confirm the caret follows the moved text and the clipboard is unchanged.
- [ ] Hold each move hotkey and confirm repeated movement. Select several items (forward and backward), including items with descendants and continuation paragraphs; confirm the whole block moves and the selection follows. Test a selection ending at column zero, folded selected/neighbouring subtrees, and undo/redo.
- [ ] Move repeatedly across blank lines and a heading into another list. Check the exact A/heading example above: one move skips the blank and crosses the heading, leaving the blank above it. Repeat upward from the first item below a heading, using both `#` headings and plain-text labels; a second upward move must leave the heading and its separator untouched. Test nested siblings and ancestor boundaries, continuation-paragraph carets, and EOF with/without a final newline. Undo once must restore a move; redo once must reapply it.
- [ ] Check continuation paragraphs, internal/separator blanks, mixed tabs/spaces, fenced code, headings, ordinary lines, and an empty note.
- [ ] Check clipboard permissions and command availability on mobile if used; ensure no hotkeys were installed automatically.

**Editor integration:** range discovery uses source text only. A registered editor extension locates the editor through Obsidian's public `editorInfoField`; moves use public CodeMirror folding and history APIs. No private `editor.cm` or DOM hooks are used. Fold snapshots are verified before a move is dispatched; if the fold-aware editor is unavailable or another extension prevents preserving the snapshot, the move is refused without changing the document. Automated tests exercise real CodeMirror state/history, but actual Obsidian rendering and interaction with other plugins still require the checklist above. Select subtree, cut, and delete retain their original public Obsidian editor behaviour; selecting hidden text can reveal it, and destructive commands do not promise fold restoration.
