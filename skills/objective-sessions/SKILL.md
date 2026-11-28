---
name: objective-sessions
description: Turn an objective into a main task, sub tasks and every hidden unit task inside them (the "added tasks", e.g. an omelette needs get ingredients, chop, mix, cook), write the plan to a mother plan file, then run each sub task, with its related unit tasks done together as a checklist, in its own grouped background session (or subagent), in parallel or in order, at the lowest token cost (Opus builds; Sonnet plans and checks). Includes project-prep for new projects, and is used by project-prep's build mode. Use when the user gives an objective to break down and run as task sessions, says "make sessions for this", "run this as grouped sessions", or /objective-sessions; in any words.
---

# Objective sessions

Turns **one objective** into a small, grouped set of task sessions:

```
Objective
└─ Main task                         → the mother session (this one); owns PLAN.md
   ├─ Sub task 1  (parallel with 2)  → ONE session
   │    checklist: 1.1 · 1.2 · 1.3 (hidden)
   ├─ Sub task 2  (parallel with 1)  → ONE session
   │    checklist: 2.1 · 2.2
   └─ Sub task 3  (after 1 and 2)    → ONE session
        checklist: 3.1 (hidden) · 3.2
```

**Token rule: one session per sub task.** Every session starts at about 40,000 tokens (its system prompt and tools), so its related small unit tasks, hidden ones included, are done **together in one session**, as a checklist. A unit gets a session of its own only for the reasons in step 1.5. The sessions are siblings under the mother, their names show the group, and each one gets its context from the mother's plan files, never from the chat.

Templates for the plan, the cards, the results and the commands are in `references/templates.md`. Read that file before step 2.

## Models (token rules)
- **Planning:** Sonnet. If this session isn't running on Sonnet, hand the breakdown to one Agent subagent with `model: "sonnet"`.
- **Sessions that implement:** `--model claude-opus-5-5` at standard speed (no fast mode) and default effort.
- **Checks:** Sonnet, and only where they are needed (step 4).
- Never use Fable, fast mode or `max` effort unless the user asks for them.

## Run mode: sessions or subagents
- **sessions** (the default): each session is a background Claude Code session (`claude --bg`). The user sees them all in `claude agents` or agent view, and can type into any of them with `claude attach "[<group>] <n>"`.
- **subagents:** each session is an Agent subagent inside the mother. The user sees each one in the session's tasks pane (in the Desktop app), can open its output or stop it there, and steers it by typing to the mother.
- **Always use subagents** in any folder the user's CLAUDE.md "Skill setup" section marks as **subagents-only**, and whenever the mother runs in the Claude Desktop app (`CLAUDE_CODE_ENTRYPOINT` starts with `claude-desktop`). Background sessions don't appear in the Desktop app. Tell the user this in one line, and never work around a guard or hook that enforces it.
- **Fallback:** if `claude --bg` doesn't exist in the installed CLI, or fails for any reason other than folder trust, switch to subagents and say so.
- Use subagents too when the user chooses the cheapest option, or the Lean build budget.

## 0. Is this a new project?
If the objective is to create or build a new app or project, and there are no `specs/` yet, first run the **`project-prep`** skill's steps 1 to 4 (plan only, **not** its build mode). Then use its `.claude/sessions/PLAN.md`: each phase becomes the main task for one run, related tasks in the same area become one sub task, and each task becomes a unit on that sub task's checklist.

If `project-prep`'s build mode called this skill, the plan already exists, so skip this step.

## 1. Break the objective down (Sonnet)
1. **Main task:** restate the objective as one task with a clear "done when".
2. **Sub tasks:** the main steps, usually 2 to 6. A sub task groups work that belongs together: the same area, the same files, the same kind of work.
3. **Hidden unit tasks:** for each sub task, walk the checklist below and add every step it really needs that nobody said out loud.
   - **gather:** inputs, data, access, tools
   - **prepare:** set-up, scaffolding, clean-up of inputs
   - **do:** the core action
   - **combine:** wire the parts together, integrate
   - **check:** test or verify
   - **hand off:** docs, results, clean-up

   Omelette example: *get ingredients → chop vegetables → beat eggs → mix → cook → plate*. Every hidden step goes on its sub task's checklist. Nothing is dropped.
4. **Don't go deeper than needed.** A unit is one checklist line with its own "done when". Don't split units into sub-units: a step such as "take out a bowl" is a line inside a unit, not a unit.
5. **One session per sub task.** Give a unit its own session only when one of these is true:
   - **It's big and can run in parallel:** it needs no output from the rest of its sub task, touches its own files, and would take a long session by itself.
   - **It needs a different role or model:** for example an independent check by `tester` on Sonnet.
   - **It's high risk:** it has to wait for the user's OK while the rest goes ahead.
   - **It won't fit:** the whole sub task would be too much for one context.

   Also go the other way: **merge tiny sub tasks** that belong together into one session, and let the mother do a sub task of a few minutes inline, with no session. Aim for **2 to 6 sessions per objective**. If you need more than 8, the objective is probably two objectives.
6. **Order:** for each session, list the sessions it needs first (`after:`).
   - Sessions run in **parallel** only when none needs another's output and they don't edit the same files.
   - Otherwise they run in **sequence**.
   - Inside a session, the checklist runs in order.
7. **Risk:** mark each unit low, medium or high (high means money, secrets, deleting data, auth, production). A session takes the risk of its riskiest unit.
8. **Your input:** for each unit, write down what it will need from the user.
   - **Early questions:** anything predictable, such as a choice, a name, a style, an account or a preference. These are asked in step 3, before anything starts.
   - **Needs you:** set `Needs you: before <unit id>: <question>` when a decision can only be made mid-run (for example, after seeing a draft).
   - Everything else, the session decides alone according to its card.

## 2. Write the mother plan (one source of truth)
- **Group name:** a short slug plus the date, e.g. `omelette-1128`.
- **Folder:** `<project root>/.claude/objectives/<group>/`, or `./.claude/objectives/<group>/` outside a project.
- **Files:**
  - `PLAN.md`: the tree, the sessions, the order and every unit's status. Only the mother edits it.
  - `cards/<n>-<slug>.md`: **one card per session**, at most 60 lines. It holds everything the session needs: the goal, the inputs (with paths to earlier results), the **unit checklist** (each line has its id, its steps including micro-steps, and its own "done when"), the files it may touch, the risk, and the result path.
  - **Result files:** each session writes `.claude/objective-results/<n>.md` **relative to its own working folder**. A session in a worktree can only write inside that worktree, so for a worktree session the mother reads `<root>/.claude/worktrees/<group>-<n>/.claude/objective-results/<n>.md`, and otherwise `<root>/.claude/objective-results/<n>.md`. It holds one status line per unit, then an overall `STATUS: PASS | FAIL | BLOCKED | NEEDS_INPUT`, in at most 15 lines. Add `.claude/objective-results/`, `.claude/objectives/` and `.claude/worktrees/` to `.gitignore` before the first wave.
- **Session names:** `[<group>] <n> <slug> (<first unit id>–<last unit id>)`, e.g. `[omelette-1128] 2 cook (2.1–2.4)`. Name the mother `[<group>] 0 main` when it is started with `claude -n`.

## 3. Confirm once
Show the user, in at most 15 lines:
- the tree, with each session's units
- which sessions run in parallel and which in sequence
- the number of sessions and the model mix (for example, "3 Opus sessions covering 11 units, 1 Sonnet check")

Ask one go-ahead, because launching sessions spends tokens. Skip this when `project-prep`'s build mode called the skill and the user already said "build".

In the same step, ask **all the early questions** with AskUserQuestion: up to 4 per call, each labelled with its unit (`[<group>] 2.3: …`), with a recommended option first. Write each answer into the card under `## Your answers`.

## 4. Run the sessions
**Subagents mode:** launch each session with the Agent tool instead of `claude --bg`:
- `description`: the session name
- `subagent_type`: the project's `builder`, `designer` or `tester` if they exist
- `model`: `opus` for building, `sonnet` for checks
- `isolation: "worktree"` for code sessions in a git repo
- `run_in_background: true` for parallel sessions
- `prompt`: the same short pointer to the card

Completion notices arrive by themselves, so skip the trust check and the `notify_when_idle` step. Everything else in this step applies.

**Sessions mode, pre-flight: folder trust.** Background sessions refuse to start in a folder that hasn't been trusted, and trust is not inherited from parent folders. Check it read-only (the trust record lives in `$CLAUDE_CONFIG_DIR/.claude.json` when that variable is set, and in `~/.claude.json` otherwise): `python3 -c "import json,os,sys; f=os.path.join(os.environ.get('CLAUDE_CONFIG_DIR') or os.path.expanduser('~'),'.claude.json'); print(json.load(open(f)).get('projects',{}).get(sys.argv[1],{}).get('hasTrustDialogAccepted',False))" "$PWD"`. If the check can't run, launch one session anyway: an untrusted folder fails right away with "Workspace not trusted". If it prints `False`, stop and ask the user to trust the folder once: open a terminal, run `cd "<project root>" && claude`, accept the trust prompt, then exit. Never edit the trust setting yourself.

Work in waves. A wave is every session whose `after:` sessions have passed. Run at most 3 sessions at a time, unless the user asks for more.
- **Launch** each session with the command in `references/templates.md`:
  - `claude --bg -n "<session name>" --model claude-opus-5-5 --permission-mode auto`
  - In a git repo, if it edits code, add `-w <group>-<n>` so parallel sessions don't clash.
  - If the project has `.claude/agents/builder.md` (and so on), add `--agent builder`, or `designer`, so that agent's rulebook applies.
  - The prompt is at most 4 lines and points only to the card.
- **Wait without polling:** find the child with `ListAgents`, then `SendMessage` to it with `notify_when_idle: true` and no message.
  - If `SendMessage` isn't available, use `Monitor` until the result file exists.
  - Never read a child's transcript, and never use `claude logs` for results: it returns raw terminal output, often over 100 KB. Check the work through the result file and git (`git -C <worktree> log --oneline -3`, `git diff --stat`) instead.
- **Collect:** when a child goes idle, read only its result file. If a status word isn't one of the four allowed values (for example `DONE`), run that unit's "done when" check yourself and record PASS or FAIL from that.
  - **PASS:** update every unit's status in PLAN.md. If the session ran in a worktree, merge its branch (`worktree-<group>-<n>`) into the group branch before any session that depends on it starts. Keep the mother checkout on the group branch, and launch with `--settings '{"worktree":{"baseRef":"head"}}'` so new worktrees start from it rather than from `main`.
  - **FAIL:** resume the same session once with the failure lines (`SendMessage`). That's cheaper than a new session, because it still has its context. If it fails again, mark the failing units BLOCKED.
  - **NEEDS_INPUT:** the session has paused with a question, and it waits without using tokens. Put the question in the **inbox**, and mark that unit `NEEDS_INPUT` in PLAN.md.
- **The inbox (one place for every question):**
  - Whenever at least one session is waiting, ask the user every waiting question **together** with AskUserQuestion: up to 4 per call, each labelled `[<group>] <unit id>: …`, with the recommended option first.
  - Sessions that aren't waiting keep running.
  - For each answer:
    1. Add it to the card under `## Your answers` (`Q: … → A: …`).
    2. Resume the session with `SendMessage` (one line: `Answer: <answer>. It is also in your card under Your answers. Continue from where you stopped.`). In sessions mode, send it to the session name. In subagents mode, send it to the agent ID; the subagent resumes with its context intact.
    3. Subscribe again with `notify_when_idle` (sessions mode).
  - If the user answers "you decide", use the recommended option and note it as an assumption.
- **When the user steps in directly:** in sessions mode they can attach and type at any time. In subagents mode they type to the mother, which passes the note on with `SendMessage`. What the user says overrides the card. The session notes it in its result, and the mother copies it into the card.
- **Idle with no result file:** first check git. If the commit is there and the "done when" checks pass when you run them, record PASS yourself. Otherwise the child is probably waiting on a prompt: show the user `claude attach "<session name>"`. Only if you need the reason, read about 15 lines of `claude logs`, stripped of colour codes (`sed 's/\x1b\[[0-9;]*[a-zA-Z]//g' | tail -15`).
- **Checks:** a session already checks each unit's "done when" with evidence. Add a separate Sonnet check (a subagent, or a `tester` session) only for **medium- or high-risk** sessions, or when the result has no evidence. One check can cover several sessions at once.

## 5. Finish
- Mark the main task done in PLAN.md when every unit has passed and the main "done when" holds.
- Report to the user in at most 12 lines: what was done, what is blocked, the group branch or results folder, the session names, and how many sessions it took.
- Background sessions stay listed in `claude agents`. Remove them only if the user asks (`claude rm`).
- For a connected piece of work, write the closeout with the `session-closeout` skill.

## Stop points (always ask the user)
- secrets, accounts, paid services, or deleting data
- merging to the main branch, or deploying
- a high-risk unit (it waits for the user's OK)
- a unit BLOCKED twice
- a plan with more than 8 sessions, before launching

## Rules for every session (these go in every card)
- Read only your card and the files it names. Don't explore.
- Work through your checklist in order, and do only what it lists. List anything else you notice as a suggestion in your result.
- Check each unit's "done when" yourself, with evidence.
- If you're in a git worktree, commit on its branch (one commit per unit is fine) and name the branch in your result.
- Write your result file in the given format, then stop.
- If you're blocked on a unit, finish the units that don't depend on it, mark it `BLOCKED` with the reason, then stop. Don't guess.
- At a "Needs you" point, or a decision your card and its answers don't settle:
  1. First finish every unit that doesn't depend on the answer.
  2. Then write the result file with `STATUS: NEEDS_INPUT`, `Question:` and `Options:` (recommended first), and what you've done so far.
  3. End your turn and wait. When the answer arrives, continue from where you stopped, and overwrite the result file when you finish.
- A message the user types to you directly overrides your card. Follow it, and note it in your result.

## Edge cases
- **Same group name:** if `.claude/objectives/<group>/` already exists, add `-2`, `-3` and so on.
- **The mother session ends or crashes:** a new session resumes the group. It reads `PLAN.md`, the result files and git state, marks what is done, re-subscribes to running sessions (`ListAgents`), and carries on from the next wave.
- **No answer from the user:** waiting sessions stay paused and use no tokens. Open questions stay in PLAN.md's Inbox for the next session to ask.
- **Merge conflict between sessions:** stop merging. Resume the later session with a note to rebase onto the group branch and resolve the conflict. If it touches someone else's files, ask the user.
- **Permission prompts in a background session:** it goes idle with no result file. Show the user the attach command.
- **A session gets too long:** if a session reports it's running out of context, split its remaining units into a new session with a card that points to the work done so far.
- **Model IDs age:** use the latest Opus for building and the latest Sonnet for planning and checks.
- **Token costs measured:** starting a session or subagent costs about 40,000 tokens, mostly cached. Resuming one after a question costs about 1,000 to 2,000 tokens. That's why related units share a session, and why a failed session is resumed rather than relaunched.

## Local setup
Read the "Skill setup" section of the user's CLAUDE.md, if there is one:
- **Subagents-only folders:** folders where background sessions must never be used. Default: none.
- **Projects folders:** used by `project-prep` when the objective is a new project.
