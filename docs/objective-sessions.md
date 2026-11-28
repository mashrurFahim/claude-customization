# objective-sessions

**Turn one objective into a tree of small tasks, and run each one in its own grouped session.**

## What it is
A Claude Code skill that breaks an objective into a **main task**, **sub tasks**, and the **hidden unit tasks** inside them: the steps nobody says out loud. Making an omelette quietly needs getting the ingredients, chopping, beating the eggs, mixing, cooking and plating. Each unit then runs in its **own Claude Code session** (or subagent). The sessions are grouped and named under one mother session, and run in parallel or in order, as each task allows.

## Who it's for
- Anyone with a multi-step objective that's too big for one chat: features, migrations, research, content.
- People who want to **see and steer** each piece of work separately.
- `project-prep`'s build mode, which uses it to run each phase.

## What it does
1. **Breaks the objective down** (on Sonnet).
   - Every sub task is checked for hidden steps: gather, prepare, do, combine, check, hand off.
   - A unit is the smallest step with its own checkable output. Smaller steps go inside a unit's card, so nothing is dropped.
2. **Plans the order.** Units run in parallel only when they don't depend on each other and don't share files; otherwise in sequence. Each unit gets a risk level, and the plan notes what it will need from you.
3. **Writes the mother plan:** `.claude/objectives/<group>/PLAN.md` plus one short card per unit. That card is the unit's whole context.
4. **Asks the early questions,** everything predictable, in one batch before starting.
5. **Runs the units in waves,** at most 3 at a time.
   - Each one is a background session named `[<group>] <id> <slug>`, on Opus at standard speed. In git repos each gets its own worktree, and it uses the project's agent rulebook when one exists.
   - In subagents mode, each unit is a subagent shown in the session's tasks pane.
   - The mother waits for finish notices instead of polling.
6. **One inbox for your input.**
   - A unit that needs you writes `NEEDS_INPUT` with its question and options, then waits, using no tokens while it waits.
   - All waiting questions are asked together, and the answers go into each card.
   - Each unit resumes from where it stopped.
7. **Collects and merges** results, checks each sub task on Sonnet, and reports back.

```mermaid
flowchart TD
    O([Objective]) --> M[Main task · mother session<br/>owns PLAN.md]
    M --> S1[Sub task 1 · parallel]
    M --> S2[Sub task 2 · in sequence, after 1]
    S1 --> U11["[group] 1.1 · own session"]
    S1 --> U12["[group] 1.2 · own session"]
    S2 --> U21["[group] 2.1 hidden unit · own session"]
    S2 --> U22["[group] 2.2 · own session"]
    U11 & U12 & U21 & U22 -. "read only their card" .-> C[(PLAN.md + unit cards)]
    U12 -- "NEEDS_INPUT" --> IN{{Inbox: all questions<br/>asked together}}
    U21 -- "NEEDS_INPUT" --> IN
    IN -- "your answers" --> U12
    IN -- "your answers" --> U21
```

## Benefits
- **Nothing hidden gets missed:** every compound task is unpacked into its real steps.
- **Each unit gets a clean, small context:** its card only, so it's cheaper and stays on track.
- **Parallel where it's safe,** sequential where it isn't.
- **You can see and steer everything:**
  - `claude agents` or agent view lists every session by group
  - `claude attach "[group] 1.2"` lets you type into one
  - in subagents mode, you see each unit in the tasks pane and steer through the mother
- **Your questions are batched,** with no surprise pop-ups and no guessing.
- **Low token cost:**
  - Sonnet plans and checks, and Opus only builds
  - tiny steps run inline
  - no polling and no transcript reading

## How to use
- "Break this objective down and run it as sessions: …"
- "Run this as grouped sessions", or `/objective-sessions`
- To look in: `claude agents`, `claude attach "[<group>] <id>"`. To stop one: `claude stop "<name>"`.

## Configuration
Optional **Skill setup** in `~/.claude/CLAUDE.md`: subagents-only folders, and projects folders (used when it hands a new project to `project-prep`).

## Edge cases and limits
- **Folder trust:** background sessions refuse an untrusted folder, and trust isn't inherited from parent folders. The skill checks first and asks you to trust the folder once.
- **Worktrees:** a session in a worktree can write only inside it, so results are written there. New worktrees start from the group branch (`worktree.baseRef: head`).
- **Desktop app:** background sessions don't show there, so it uses subagents. You can't type into a subagent directly; you type to the mother.
- **The mother ends or crashes:** a new session resumes from `PLAN.md` and the result files.
- **No answer from you:** units stay paused, and open questions stay in PLAN.md's inbox.
- **Merge conflicts:** the later unit is relaunched to rebase and resolve them.
- **Permission prompts:** a unit that goes idle with no result is probably waiting on one. Attach to it to answer.
- **`claude logs`** prints raw terminal output (100 KB or more), so the skill never uses it for results.
- **Start-up cost per unit:** about 40,000 tokens for each subagent or session, even a tiny one (mostly cached). Resuming after a question costs about 1,000 to 2,000 tokens. Tiny steps are better done inline.

## Tested
**Sessions mode** was tested on two sample objectives:
- 3 unit sessions, 2 of them in parallel, with worktrees and merges. 6 of 6 tests passed.
- 2 parallel units that each asked you a question mid-run. The early question, the shared inbox, and resuming all worked.

**Subagents mode** was tested outside a company folder: 2 parallel subagents, one of which paused with NEEDS_INPUT. After the answer it was resumed by its agent ID with its context intact, and both units passed. The automatic switch inside a subagents-only folder in the Desktop app still needs to be checked there.
