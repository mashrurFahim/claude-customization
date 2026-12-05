---
name: session-flow
description: The one fixed, ordered way every session works. Each job gets its own session and a note at <project>/.session-flow-note/<job>/NOTE.md. Subtasks run one at a time, in order, each in its own new session, and a parent session waits until all its subtasks are done. When a job splits, something new comes up, or a fix, revamp or sub-feature is needed, it becomes a subtask. At the token limit a session hands off to a fresh one. Every job has a type, like a Git commit (feat, fix, improve, docs, refactor ... other), and a task code (A1, A2, ... B1), and its chats are named 'feat[A1]: <name>', 'fix[A1.2]: <name>' and so on. A finished session writes its result into its note and its chat is kept to resume later, and results roll up to the root note. Use at the start of any new job, when a message says "Run the session-flow skill", when work needs to split into steps, when a subtask or fix comes up, when any session's work is done (wrap up, close out, hand off, finish, or archive or delete a session), and when a hook says the chat hit the token limit; in any words, or /session-flow.
---

# Session flow

One job per session. Steps run **one at a time, in order**. `flow` means `python3 <this skill's folder>/scripts/flow.py`; it makes every "what next" decision (which session opens, when a parent rolls up, who hands off). Never do those by hand, never open or delete sessions any other way, never skip a step.

Rare details (terminal openers, desktop app steps, the sidebar, every command, settings, the job tree pane, hooks): read `reference.md` in this folder **only when you need one**.

## The note

Header (only flow.py changes it): `job`, `type`, `code`, `status` (pending, working, waiting, done), `rollup`, `model`, `effort`, `suggested`, `session`, `handovers`, `iterm`, `folder`, dates. Sections: **Task** (what to do, done when), **Gist in** (flow.py), **Work** (your short log), **Result** (required to finish), **Gist out** (what the next step needs), **Children's results** (flow.py), **Handoff** (token limit only).

Write sections with `flow write <note> <section> "<text>"` (or the text on stdin): Result and Gist out are replaced, Work and Handoff are added to. You don't need to read the note file for that. Write for an agent that never saw this chat: facts, paths, decisions, why. No secrets.

Types: feature (`feat`), fix, improve, enhance, refactor, docs, test, perf, style, build, ci, chore, revert, other. Chats are named `feat[A1]: <job>`, `fix[A1.2]: <name>` by a hook.

## 1. Start

**"Run the session-flow skill. Your note: <path>":** run `flow claim "<note>"`. It prints the Task, Gist in, any Handoff and Children's results: that is all you need; don't read the note file or old chats. Read only the files they name. Then do what the message says (start the Task, continue from the Handoff, or roll up as in step 5).

**A new job, no note yet:**
1. Project root = the git root of the folder the work is in (else that folder). If the job belongs to another project or is a different job from this chat's, say so in one line and suggest a new chat in the right folder.
2. Ask the user the type in one short question (feature, fix, improvement, enhancement; the rest under "other"), unless they said it. At the token limit or when finishing a chat with no note, pick it yourself and say so.
3. `flow new "<project root>" "<job name>" --type <type> --task "<the ask in the user's words, and when it is done>"`. It prints the note path.
4. If `<project>/.session-flow-note/INDEX.md` shows open jobs, mention them in one line.

## 2. Work

Do only this note's Task. Log key steps and decisions in Work (`flow write … Work`), a few lines. Before the first edit, decide: one step, or several? Split only when a part would not fit in one session (it would pass the token limit, `flow config token_limit`, e.g. 400K). A subtask is a piece one session can finish, never a granular step; parts that fit together are done here as to-do items. When unsure, don't split.

## 3. Split into subtasks

When the job splits (step 2), something new and big comes up, or finished work needs a fix, revamp or sub-feature. Subtasks nest at most 3 levels below a job (1, 1.1, 1.1.1); on a note at the third level `flow add` refuses: do that work in its own chat as to-do items.
1. In run order: `flow add "<note>" "<step>" [--type <type>] --task "<what, inputs with paths, done when>"`. No `--type`: the root's type. Later items are added at the end (order never changes; if one must run earlier, say so in one line).
   flow.py prints a suggested model and effort for each (from type and size; `--size S|M|L` fixes the size). Never pick one yourself: show the suggestions in your reply; if the user names a model, `flow model "<note>" <opus|sonnet|haiku> [effort]` (or `flow add --model/--effort`). The next chat starts with the pick, else the suggestion.
2. Write in Work why you split.
3. `flow split "<note>"`. Add `--rollup model` **only** if joining the results needs a model (wire parts together, a final check); then a fresh, small roll-up chat does it. By default flow.py rolls the results up into this note by itself, and this chat is never woken.
4. **Stop.** One line: "Waiting for subtasks: <names>." A later follow-up the user types here becomes a new subtask (`flow add` + `flow split`).

A fix found inside a subtask that belongs to its own Task is done there. A fix or improvement to something already finished is `flow add --type fix|improve|…` on the **deepest note that owns that part** (find it in INDEX.md or `flow status <project>`), then `flow split` on it. A done note stays done; its child's Result rolls into it.

## 4. Finish

When the Task's "done when" holds (a chat with no note: `flow new` first, fill Task and Work):
1. Check the claims are true now (files exist, tests pass, branch pushed). Write "not confirmed" for anything you couldn't check.
2. `flow write` Result and Gist out.
3. `flow finish "<note>"`. It refuses while a subtask is open or Result is empty. It rolls your Result up, then starts the next subtask, rolls the parent up (by itself, or in a roll-up chat), or reports the job complete. This chat is kept.
4. Reply in at most 4 lines: what was done, the note path, what flow.py printed (next session, any MANUAL STEP word for word, the KEPT line). Nothing after.

## 5. Roll-up chat

Opened with "This is a fresh roll-up chat": the claim output has Children's results. Do the small joining work the Task needs; if something bigger is missing, that is a new subtask (step 3). Then finish (step 4). A root's Result is the summary of the whole job.

## 6. Token limit (a hook tells you)

The Stop hook fires at the limit (150K by default) unless the note has open subtasks.
1. `flow write "<note>" Handoff "<where it stands, what is done, the exact next step, files, open questions>"` (added below earlier ones).
2. `flow relay "<note>"`. A fresh session takes over; this one is retired.
3. Reply in one line with what flow.py printed.

A chat with no note: `flow new`, fill Task, Work and Handoff, then relay. A big chat whose cache went cold is offered a handoff by the prompt hook; the user decides (sending `handoff` relays with no model call).

## Rules

- One session works at a time; never run subtasks in parallel unless the user asks for it.
- A parent never finishes while a subtask is open.
- Never delete, archive or retire a session any other way.
- When flow.py prints a MANUAL STEP (desktop app, desktop-only folder, `print` opener), show it to the user word for word as the last lines of your reply.
- Ask the user before deleting data, secrets or accounts, paid services, merging to the main branch, deploying.
