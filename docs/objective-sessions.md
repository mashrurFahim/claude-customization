# objective-sessions

**Turn one objective into a tree of tasks, and run each group of related tasks in its own grouped session, at the lowest token cost.**

## What it is
A Claude Code skill that breaks an objective into a **main task**, **sub tasks**, and the **hidden unit tasks** inside them: the steps nobody says out loud. Making an omelette quietly needs getting the ingredients, chopping, beating the eggs, mixing, cooking and plating. Each **sub task** then runs in **one Claude Code session** (or subagent), which works through its related unit tasks as a checklist. A session costs about 40,000 tokens just to start, so small related units share one. The sessions are grouped and named under one mother session, and run in parallel or in order, as each task allows.

## Who it's for
- Anyone with a multi-step objective that's too big for one chat: features, migrations, research, content.
- People who want to **see and steer** each piece of work separately.
- `project-prep`'s build mode, which uses it to run each phase.

## What it does
1. **Breaks the objective down** (on Sonnet).
   - Every sub task is checked for hidden steps: gather, prepare, do, combine, check, hand off.
   - A unit is one checklist line with its own "done when". Steps smaller than that are written inside the unit, so nothing is dropped, and nothing is split finer than it needs to be.
2. **Groups and orders the work: one session per sub task.** A unit gets its own session only if it's big and can run in parallel, needs a different role or model, is high risk, or won't fit in one context. Tiny sub tasks are merged, or done inline by the mother. The aim is 2 to 6 sessions per objective. Sessions run in parallel only when they don't depend on each other and don't share files; otherwise in sequence.
3. **Writes the mother plan:** `.claude/objectives/<group>/PLAN.md` plus **one card per session**, with its unit checklist. That card is the session's whole context.
4. **Asks the early questions,** everything predictable, in one batch before starting.
5. **Runs the units in waves,** at most 3 at a time.
   - Each one is a background session named `[<group>] <n> <slug> (<units>)`, on Opus at standard speed. In git repos each gets its own worktree, and it uses the project's agent rulebook when one exists.
   - In subagents mode, each session is a subagent shown in the tasks pane.
   - The mother waits for finish notices instead of polling.
6. **One inbox for your input.**
   - A session that needs you first finishes every unit that doesn't depend on the answer. Then it writes `NEEDS_INPUT` with its question and options, and waits, using no tokens while it waits.
   - All waiting questions are asked together, and the answers go into each card.
   - Each session resumes from where it stopped, which costs about 1,000 to 2,000 tokens.
7. **Collects and merges** results. A separate Sonnet check runs only for medium- or high-risk sessions. A failed session is resumed with the failure, rather than relaunched.

```mermaid
flowchart TD
    O([Objective]) --> M[Main task · mother session<br/>owns PLAN.md]
    M --> S1["[group] 1 prep (1.1–1.3) · ONE session<br/>checklist: 1.1 · 1.2 · 1.3 hidden"]
    M --> S2["[group] 2 cook (2.1–2.4) · ONE session<br/>checklist: 2.1 · 2.2 hidden · 2.3 · 2.4"]
    M --> S3["3 plate (3.1) · tiny → done inline by the mother"]
    S1 -- "parallel with" --- S2
    S1 & S2 -. "read only their card" .-> C[(PLAN.md + one card per session)]
    S2 -- "NEEDS_INPUT at 2.3<br/>after finishing 2.1–2.2" --> IN{{Inbox: all questions<br/>asked together}}
    IN -- "your answer" --> S2
```

## Benefits
- **Nothing hidden gets missed:** every compound task is unpacked into its real steps.
- **Fewer, well-filled sessions:** related small tasks share one session, so you don't pay the start-up cost of about 40,000 tokens for each tiny step.
- **Each session gets a clean, small context:** its card only, so it's cheaper and stays on track.
- **Parallel where it's safe,** sequential where it isn't.
- **You can see and steer everything:**
  - `claude agents` or agent view lists every session by group
  - `claude attach "[group] 1.2"` lets you type into one
  - in subagents mode, you see each unit in the tasks pane and steer through the mother
- **Your questions are batched,** with no surprise pop-ups and no guessing.
- **Low token cost:**
  - one session per sub task, and tiny sub tasks done inline
  - Sonnet plans and checks (and only where the risk calls for it), and Opus only builds
  - failed sessions are resumed, not relaunched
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

These tests used the earlier one-session-per-unit layout. **The current one-session-per-sub-task grouping hasn't been run live yet.** Its mechanics (launch, wait, inbox, resume) are the same ones that were tested.

**Subagents mode** was tested outside a company folder: 2 parallel subagents, one of which paused with NEEDS_INPUT. After the answer it was resumed by its agent ID with its context intact, and both units passed. The automatic switch inside a subagents-only folder in the Desktop app still needs to be checked there.
