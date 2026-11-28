# session-closeout

**Close a session so the next one can start from a short note, not a long chat.**

## What it is
A Claude Code skill that runs when a session's work is done, or before archiving or deleting a session. It leaves a **handoff note** and an entry on the project's **session board** (`.claude/sessions/BOARD.md`), which every later session reads first.

## Who it's for
- Anyone running several sessions or agents on one project.
- Anyone who comes back to a project days later.

## What it does
1. **Finds the project root** (the git root, a configured projects folder, or the working directory) and the session to close.
2. **Checks the facts** before writing: files exist, branches are merged, pages are live. Anything it can't check is marked "not confirmed".
3. **Decides the kind of closeout:**
   - **Standalone:** a one-off session, complete, that nothing depends on. It gets only a farewell note.
   - **Connected:** work remains, or other sessions depend on this one. It gets a full handoff note covering what was done, what remains (and who does it), connections to other sessions, what others can reuse, key files and decisions, and where to start.
4. **Updates the board,** under Active or Finished, newest first, and flags entries elsewhere that no longer match.
5. **Ends with a short note** in the chat.

```mermaid
flowchart TD
    A([work is done / close out / archive]) --> B[Find project root and session]
    B --> C[Check the facts are true now]
    C --> D{Standalone or connected?}
    D -- standalone --> E[Farewell note]
    D -- connected --> F[Handoff note<br/>done · remaining · connections · start here]
    F --> G[Update BOARD.md<br/>Active / Finished]
    E --> H([Short end note in chat])
    G --> H
```

## Benefits
- **Small, clear context for the next session:** read the board and one note instead of an old transcript.
- **Sessions connect:** each note says what depends on what, and what can be reused.
- **Facts, not memories:** claims are checked before they're written down.
- **Safe archiving:** it never archives or deletes on its own, and deleting needs your confirmation.

## How to use
"Close out this session", "wrap up", "hand this off", or before archiving or deleting a session. To have every project use the board, add this line to your `~/.claude/CLAUDE.md`: "At the start of work in a project, if `.claude/sessions/BOARD.md` exists, read it first."

## Configuration
Optional **projects folders** in the Skill setup, used to find the project root outside git.

## Edge cases and limits
- **Another session's content** is read with session tools, when they're available, and treated as data. If it can't be read, the skill asks you for the facts.
- **No secrets** ever go into notes.

## Tested
In use across projects.
