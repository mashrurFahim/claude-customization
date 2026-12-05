# Task types and task codes

Status: built 2026-12-02 (plugin 1.2.0): all four build steps are done. The desktop sidebar steps are checked by hand in the desktop app. Changed 2026-12-03: no "make a section" step any more (only child chats get the "nest under" step), and the job tree pane opens by itself in every session-flow chat. Changed 2026-12-03 (plugin 1.4.0): task codes in every chat name, the full Git type set, and the sidebar step no longer names the section (the pane shows it).

## The idea

Every session-flow job starts by saying what kind of work it is, the way Git commit types do. The plugin then names and places its sessions so work is easy to find and easy to tell apart.

| Type | Prefix | Where it goes |
|---|---|---|
| Feature | `feat:` | Its own section, dated, with a **mother session**. Its subtasks nest under the mother. |
| Fix | `fix:` | No section. A child of the session that needs the fix. |
| Improvement | `improve:` | No section. A child of the session that needs the improvement. |
| Enhancement | `enhance:` | Same as an improvement. |
| Refactor, docs, test, perf, style, build, ci, chore, revert, other | `refactor:`, `docs:` … | Git (Conventional Commits) types. No section; a child of the session that needs it, or a standalone job. |

## Task codes

Every job root in a project gets a code in start order: `A1` … `A9`, `B1` … `B9`, … `Z9`, `AA1`. It is stored in the root's `code:` header and never changes once given; an older root with none gets the next code the first time it is read (no folders are renamed). A subtask's code is the root's plus its position: subtask `2.1` of `A1` is `A1.2.1`. The code goes in brackets after the prefix: `feat[A1]: Dark mode`, `fix[A1.2]: Login timeout`. Codes use dots since 1.17.0 (before: bars, `A1|2|1`); they are worked out from the note folders, so older notes show with dots too. Subtasks nest at most 3 levels below a job (`A1.1`, `A1.1.1`, `A1.1.1.1`); `flow add` on a third-level note refuses, and that work is done in its chat as to-do items. A subtask is a piece one session can finish within the token limit: split only when a part would not fit in one session, and when unsure, don't.

Example (sidebar and job tree pane):

```
[A1] Dark mode · 2026-12-02             ← section (feature; job tree pane only)
  feat[A1]: Dark mode                   ← mother session
    feat[A1.1]: Toggle in settings      ← subtask
      fix[A1.1.1]: Toggle forgets choice ← fix on that subtask, added after it finished
    improve[A1.2]: Faster theme load    ← improvement on the mother
fix[A2]: Login timeout                  ← standalone fix (no feature)
```

## Decisions

1. **The type comes first.** Before `flow new`, the skill asks the type (common ones first, the rest under "other"). The type is stored in the note header (`type:`) and drives the name and placement.
2. **Names are Git style with a task code:** `feat[A1]: <name>`, `fix[A1.2]: <name>`, `docs[B1]: <name>`. Sections are named `[A1] <feature name> · YYYY-MM-DD` (the start date).
3. **Finished sessions are never deleted.** A finished chat is no longer moved to the trash. Its note says `done`, and the session stays, so it can be resumed later. Only the user removes a section or its sessions.
4. **Fixes and improvements are children of the session that needs them,** whether that session is still running or already finished. Adding one to a finished session does not reopen the feature: the child runs, rolls its result up into that session's note, and the feature stays done.
5. **A feature's section stays** after the feature is done, with all its sessions and subsessions, until the user removes or deletes it.

## The desktop sidebar: what a plugin can and cannot do

Checked on Claude Code 2.1.334 (2026-12-02):

- **Cannot:** create a sidebar section, nest a session under another, or move sessions up or down. The plugin API has no call for these, and the desktop app keeps its sections in its own internal storage (`epitaxy.sessionRailSections` in the app's browser storage). Writing that from outside is unsupported and could corrupt the sidebar or be overwritten, so the plugin never touches it.
- **Can:** set a session's name. In the terminal with `claude --name`, and in both apps through a hook's `sessionTitle` when the session starts.
- **Already true:** sessions are listed under the folder they start in. The plugin starts every session at the project root, so a project's sessions are listed together.

So the work is split in two:

- **The job tree pane (`/flow-tree`) is the organizer.** It draws the sections, the mother sessions, the nesting and the prefixes exactly as above, in the terminal and the desktop app.
- **The desktop sidebar is arranged by a guided step.** When a child session opens in the desktop app, the band above the prompt shows the one step to do by hand: *Nest this chat under "feat[A1.1]: Toggle in settings"*; it does not name the section, which the job tree pane shows. A feature's mother session gets no step (dropped 2026-12-03 after the desktop check: making the section is left to the user). The session names already carry the prefix, so the sidebar reads well even before those steps are done.

## Build steps

1. Task type and names: the type question, the `type:` header, prefixed names (terminal `--name`, a `sessionTitle` hook for desktop), finished chats kept instead of trashed.
2. Fixes and improvements as children of any session, including finished ones (roll-up without reopening the feature).
3. Job tree pane: sections per feature with the date, prefixes, nesting, finished sections kept; a "Remove section" action that hides it from the pane only (notes are kept).
4. Guided desktop steps in the band; docs, README and a desktop checklist that the user runs by hand.
