---
name: objective-sessions
description: Turn an objective into a main task, sub tasks and every hidden unit task inside them (the "added tasks", e.g. an omelette needs get ingredients, chop, mix, cook), write the plan to a mother plan file, then run each unit task in its own background Claude Code session, grouped and named under the mother session, in parallel or one after another as each task allows, at the lowest token cost (Opus 5.5 builds; Sonnet plans and checks). Includes project-prep for new projects, and is used by project-prep's build mode. Use when the user gives an objective to break down and run as task sessions, says "make sessions for this", "run this as grouped sessions", or /objective-sessions; in any words.
---

# Objective sessions

Turns **one objective** into a grouped set of task sessions:

```
Objective
└─ Main task                      → the mother session (this one); owns PLAN.md
   ├─ Sub task 1  (parallel)
   │  ├─ Unit 1.1                 → its own background session
   │  └─ Unit 1.2                 → its own background session
   └─ Sub task 2  (sequence, after 1)
      ├─ Unit 2.1  (hidden/added) → its own background session
      └─ Unit 2.2                 → its own background session
```

All the unit sessions are siblings at the same level under the mother. Their names show the group and where each one sits in the tree. Each session gets its context from the mother's plan files, never from the chat.

Templates for the plan, the unit cards, the results and the commands are in `references/templates.md`. Read that file before step 2.

## Models (token rules)
- **Planning:** Sonnet. If this session isn't running on Sonnet, hand the breakdown to one Agent subagent with `model: "sonnet"`.
- **Unit sessions that implement:** `--model claude-opus-5-5` at standard speed (no fast mode) and default effort.
- **Checks:** one Agent subagent with `model: "sonnet"` per sub task.
- Never use Fable, fast mode or `max` effort unless the user asks for them.

## Run mode: sessions or subagents
- **sessions** (the default): each unit is its own background session (`claude --bg`). The user can see them all in `claude agents` or agent view, and can type into any of them with `claude attach "[<group>] <id>"`.
- **subagents:** each unit is an Agent subagent inside the mother session. The user sees each one in the session's tasks pane (in the Desktop app), and can open its output or stop it there. The user steers it by typing to the mother.
- **Always use subagents** in any folder the user's CLAUDE.md "Skill setup" section marks as **subagents-only** (for example work that must stay in one app or on one account), and whenever the mother runs in the Claude Desktop app (`CLAUDE_CODE_ENTRYPOINT` starts with `claude-desktop`). Background sessions don't appear in the Desktop app. Tell the user this in one line, and never work around a guard or hook that enforces it.
- **Fallback:** if `claude --bg` doesn't exist in the installed CLI, or fails for any reason other than folder trust, switch to subagents and say so.
- Use subagents too when the user chooses the cheapest option, or the Lean build budget.

## 0. Is this a new project?
If the objective is to create or build a new app or project, and there are no `specs/` yet, first run the **`project-prep`** skill's steps 1 to 4 (plan only, **not** its build mode). Then use its `.claude/sessions/PLAN.md`: each phase becomes a sub task and each task becomes a unit. Add the hidden units in step 1 below.

If `project-prep`'s build mode called this skill, the plan already exists, so skip this step.

## 1. Break the objective down (Sonnet)
1. **Main task:** restate the objective as one task with a clear "done when".
2. **Sub tasks:** the main steps, usually 2 to 6.
3. **Hidden unit tasks:** for each sub task, walk the checklist below and add every step it really needs that nobody said out loud.
   - **gather:** inputs, data, access, tools
   - **prepare:** set-up, scaffolding, clean-up of inputs
   - **do:** the core action
   - **combine:** wire the parts together, integrate
   - **check:** test or verify
   - **hand off:** docs, results, clean-up

   Omelette example: *get ingredients → chop vegetables → beat eggs → mix → cook → plate*.
4. **Unit size (the main way to save tokens):** a unit is the smallest step that produces its **own checkable output** and is worth a session. A micro-step with no output of its own (like "take out a bowl") is not dropped: it goes in the card of the unit that needs it, as a step. Every hidden step is included either way, as a unit or as a step inside one. Aim for 3 to 12 units per objective. If there are more than 15, merge units, or split the work into two objectives.
5. **Order:** for each unit, list the units it needs first (`after:`). For each sub task, choose `parallel` or `sequence`:
   - Units run in **parallel** only when none needs another's output and they don't edit the same files.
   - Otherwise they run in **sequence**.
6. **Risk:** mark each unit low, medium or high (high means money, secrets, deleting data, auth, production).
7. **Your input:** for each unit, write down what it will need from the user.
   - **Early questions:** anything you can predict now, such as a choice, a name, a style, an account or a preference. These are asked in step 3, before anything starts.
   - **Needs you:** set `Needs you: yes, before step <n>: <question>` when a decision can only be made mid-run (for example, after seeing a draft). The unit pauses there and asks.
   - Everything else, the unit decides alone according to its card.

## 2. Write the mother plan (one source of truth)
- **Group name:** a short slug plus the date, e.g. `omelette-1128`.
- **Folder:** `<project root>/.claude/objectives/<group>/`, or `./.claude/objectives/<group>/` outside a project.
- **Files:**
  - `PLAN.md`: the tree, the order and each unit's status. Only the mother edits it.
  - `units/<id>-<slug>.md`: one card per unit, at most 40 lines. It holds everything the session needs: the goal, the inputs (with paths to earlier results), the steps (including the micro-steps), the files it may touch, "done when", the risk, and the result path.
  - **Result files:** each unit writes `.claude/unit-results/<id>.md` **relative to its own working folder**. A session in a worktree can only write inside that worktree, so for a worktree unit the mother reads `<root>/.claude/worktrees/<group>-<id>/.claude/unit-results/<id>.md`, and for other units it reads `<root>/.claude/unit-results/<id>.md`. At most 10 lines, ending with `STATUS: PASS | FAIL | BLOCKED | NEEDS_INPUT`. Add `.claude/unit-results/`, `.claude/objectives/` and `.claude/worktrees/` to `.gitignore` before the first wave.
- **Session names:** `[<group>] <id> <slug>`, e.g. `[omelette-1128] 2.1 chop-vegetables`. Name the mother `[<group>] 0 main` when it is started with `claude -n`. If it was already running under another name, the group still shows in every child's name and in PLAN.md.

## 3. Confirm once
Show the user, in at most 15 lines:
- the tree
- which sub tasks run in parallel and which in sequence
- the number of sessions
- the model mix (for example, "8 Opus build sessions, 2 Sonnet checks")

Ask one go-ahead, because launching sessions spends tokens. Skip this when `project-prep`'s build mode called the skill and the user already said "build".

In the same step, ask **all the early questions** with AskUserQuestion: up to 4 per call, each labelled with its unit (`[<group>] 2.3: …`), with a recommended option first. Write each answer into the unit's card under `## Your answers`. Units then start with their answers already in place, which means fewer interruptions later.

## 4. Run the units
**Subagents mode:** launch each unit with the Agent tool instead of `claude --bg`:
- `description`: `[<group>] <id> <slug>`, which is how it appears in the tasks pane
- `subagent_type`: the project's `builder`, `designer` or `tester` if they exist
- `model`: `opus` for building, `sonnet` for checks
- `isolation: "worktree"` for code units in a git repo
- `run_in_background: true` for parallel units
- `prompt`: the same 4-line pointer to the card

Completion notices arrive by themselves, so skip the trust check and the `notify_when_idle` step. Everything else in this step applies.

**Sessions mode, pre-flight: folder trust.** Background sessions refuse to start in a folder that hasn't been trusted, and trust is not inherited from parent folders. Check it read-only (the trust record lives in `$CLAUDE_CONFIG_DIR/.claude.json` when that variable is set, and in `~/.claude.json` otherwise): `python3 -c "import json,os,sys; f=os.path.join(os.environ.get('CLAUDE_CONFIG_DIR') or os.path.expanduser('~'),'.claude.json'); print(json.load(open(f)).get('projects',{}).get(sys.argv[1],{}).get('hasTrustDialogAccepted',False))" "$PWD"`. If the check can't run, try launching one session anyway: an untrusted folder fails right away with "Workspace not trusted". If it prints `False`, stop and ask the user to trust the folder once: open a terminal, run `cd "<project root>" && claude`, accept the trust prompt, then exit. Never edit the trust setting yourself.

Work in waves. A wave is every unit whose `after:` units have passed. Run at most 3 sessions at a time, unless the user asks for more.
- **Launch** each unit with the command in `references/templates.md`:
  - `claude --bg -n "[<group>] <id> <slug>" --model claude-opus-5-5 --permission-mode auto`
  - In a git repo, if the unit edits code, add `-w <group>-<id>` so parallel units don't clash.
  - If the project has `.claude/agents/builder.md` (and so on), add `--agent builder`, or `designer`, so that agent's rulebook applies.
  - The prompt is at most 4 lines and points only to the unit's card.
- **Wait without polling:** find the child with `ListAgents`, then `SendMessage` to it with `notify_when_idle: true` and no message.
  - If `SendMessage` isn't available, use `Monitor` until the result file exists.
  - Never read a child's transcript, and never use `claude logs` for results: it returns raw terminal output with colour codes, often over 100 KB. Check the work through the result file and git (`git -C <worktree> log --oneline -3`, `git diff --stat`) instead.
- **Collect:** when a child goes idle, read only its result file. If the status word isn't one of the four allowed values (for example `DONE`), run the unit's "done when" check yourself and record PASS or FAIL from that.
  - **PASS:** update PLAN.md. If the unit ran in a worktree, merge its branch (`worktree-<group>-<id>`) into the group branch before any unit that depends on it starts. Keep the mother checkout on the group branch, and launch with `--settings '{"worktree":{"baseRef":"head"}}'` so new worktrees start from it rather than from `main`.
  - **FAIL:** relaunch once, with the failure line added to the card. If it fails again, mark it BLOCKED.
  - **NEEDS_INPUT:** the unit has paused with a question, and it waits without using tokens. Put it in the **inbox** and mark it `NEEDS_INPUT` in PLAN.md.
- **The inbox (one place for every question):**
  - Whenever at least one unit is waiting, ask the user every waiting question **together**, with AskUserQuestion. That's up to 4 per call; more takes another call. Label each question `[<group>] <id>: …`, and give the unit's options with its recommended one first.
  - Units that aren't waiting keep running in the meantime.
  - For each answer:
    1. Add it to the unit's card under `## Your answers` (`Q: … → A: …`).
    2. Resume the unit with `SendMessage` (one line: `Answer: <answer>. It is also in your card under Your answers. Continue from where you stopped.`). In sessions mode, send it to the session's name. In subagents mode, send it to the subagent's agent ID, which resumes it with its context intact.
    3. Subscribe again with `notify_when_idle` (sessions mode).
  - If the user answers "you decide", use the recommended option and write it down as an assumption.
- **When the user steps in directly:**
  - In sessions mode, the user can attach to a session and type into it at any time.
  - In subagents mode, the user types to the mother, and the mother passes the note on with `SendMessage`, or stops and relaunches the unit with an updated card.
  - Whatever the user typed overrides the card. The unit notes it in its result, and the mother copies it into the card so the plan stays the source of truth.
  - **Idle with no result file:** first check git. If the commit is there and the "done when" check passes when you run it, record PASS yourself. Otherwise the child is probably waiting on a prompt: show the user `claude attach "[<group>] <id>"`. Only if you need the reason, read about the last 15 lines of `claude logs` with the colour codes stripped (`sed 's/\x1b\[[0-9;]*[a-zA-Z]//g' | tail -15`).
- **Check each sub task:** after its units pass, run one Sonnet subagent that reads the unit cards and results and runs their "done when" commands. Skip this for low-risk sub tasks whose results already include passing evidence.

## 5. Finish
- Mark the main task done in PLAN.md when every unit has passed and the main "done when" holds.
- Report to the user in at most 12 lines: what was done, what is blocked, the group branch or results folder, and the session names to attach to.
- Background sessions stay listed in `claude agents`. Remove them only if the user asks (`claude rm`).
- For a connected piece of work, write the closeout with the `session-closeout` skill.

## Stop points (always ask the user)
- secrets, accounts, paid services, or deleting data
- merging to the main branch, or deploying
- a high-risk unit (it runs only after the user's OK)
- a unit BLOCKED twice
- a plan with more than 15 units, before launching

## Rules for every unit session (these go in every card)
- Read only your card and the files it names. Don't explore.
- Do only your unit. List anything else you notice as a suggestion in your result.
- Check your "done when" yourself, with evidence.
- If you're in a git worktree, commit on its branch and name the branch in your result.
- Write your result file in the given format, then stop.
- If you're blocked, write `STATUS: BLOCKED` and the reason, then stop. Don't guess.
- When you reach a "Needs you" point, or hit a decision your card and its answers don't settle:
  1. Write your result file with `STATUS: NEEDS_INPUT`, then `Question:` and `Options:` (recommended first), plus what you've done so far.
  2. End your turn and wait. Don't guess, and don't carry on past that point.
  3. When the answer arrives, continue from where you stopped. Overwrite the result file when you finish.
- A message the user types to you directly overrides your card. Follow it, and note it in your result.

## Edge cases
- **Same group name:** if `.claude/objectives/<group>/` already exists, add `-2`, `-3` and so on.
- **The mother session ends or crashes:** a new session resumes the group. It reads `PLAN.md`, then each unit's result file and git state, marks what is done, re-subscribes to running sessions (`ListAgents`), and carries on from the next wave. PLAN.md is always the source of truth.
- **No answer from the user:** waiting units stay paused and use no tokens. Questions still open stay in PLAN.md's Inbox for the next session to ask.
- **Merge conflict between units:** stop merging, and relaunch the later unit with a card step to rebase onto the group branch and resolve the conflict. If it touches someone else's files, ask the user.
- **Permission prompts in a background session:** the unit goes idle with no result file. Show the user the attach command.
- **Model IDs age:** use the latest Opus for building and the latest Sonnet for planning and checks.
- **Each unit has a fixed start-up cost:** a subagent or background session starts at about 40,000 tokens (its system prompt and tools, mostly cached), even for a 2-step unit. Resuming after NEEDS_INPUT is cheap, about 1,000 to 2,000 tokens. So do tiny steps inline in the mother, or merge them into a neighbouring unit, rather than giving each its own unit.

## Local setup
Read the "Skill setup" section of the user's CLAUDE.md, if there is one:
- **Subagents-only folders:** folders where background sessions must never be used. Default: none.
- **Projects folders:** used by `project-prep` when the objective is a new project.
