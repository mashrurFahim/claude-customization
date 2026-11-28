# project-prep

**Plan a project so Claude agents can build it without guessing, then build it with a small agent team.**

## What it is
A Claude Code skill that turns "help me create a project" into a ready project folder, a written spec-based plan, and a build team of subagents. Later, "build Phase 1" runs that team phase by phase.

## Who it's for
- Anyone starting a new app, tool or AI agent with Claude Code.
- Anyone with an existing project that needs tidying before agents work on it.
- Teams who want every later session or agent to work from the same written plan.

## What it does
1. **Finds or creates the project.** A new project gets a folder, `git init` and a `.gitignore`. An existing one is read first: README, CLAUDE.md, git state, committed secrets and clutter.
2. **Asks the key questions** in up to 4 short rounds, each with a recommended option:
   - what and why
   - how it works (workflow, systems, stack, where the agent runs, orchestration)
   - safety (risky actions, guardrails, human hand-offs, test cases)
   - how agents build it (PR flow, risk tiers, build budget, run style, early questions)

   Anything the files already answer is skipped.
3. **Writes the specs.**
   - `specs/00-overview.md`: the goal, the success criteria, and an "agent or plain code?" check
   - `01-agents`, `02-tools`, `03-orchestration`, `04-guardrails`: each agent's instructions, the tools with their risk ratings, how the agents work together, and when a human steps in
   - `05-evals-and-rollout`: the test cases and the rollout plan
   - `06-build-workflow`: how coding agents work in the repo
   - `07-runtime`: where the agent runs, for example Claude Managed Agents
4. **Writes the shared ground:** `CLAUDE.md`, `.claude/sessions/BOARD.md`, `.claude/sessions/PLAN.md` (every task has a goal, a "verify by" check and a risk tier) and `.claude/BUILD.md`.
5. **Creates the build team** in `.claude/agents/`: `architect`, `builder`, `tester`, and `designer` for UI projects. Each rulebook lists what the agent can decide alone, what it must ask about, its minimum work, its hard limits and its token budget.
6. **Build mode** ("build Phase N", "build everything"): the main session is the tech lead. Each task goes builder → designer → tester → reviews, all scaled by risk. Low- and medium-risk tasks merge into the phase branch; high-risk ones wait for your OK. It opens one PR per phase, and you merge.

```mermaid
flowchart TD
    A([help me create a project]) --> B{New or existing?}
    B -- new --> C[Create folder, git, .gitignore]
    B -- existing --> D[Look first: README, CLAUDE.md, git, secrets]
    C --> E[Ask up to 4 short rounds<br/>what & why · how it works · safety · how agents build it]
    D --> E
    E --> F[Write specs 00–07<br/>overview · agents · tools · orchestration<br/>guardrails · evals · build workflow · runtime]
    F --> G[Write CLAUDE.md · BOARD.md · PLAN.md<br/>build team · BUILD.md]
    G --> H([build Phase 1])
    H --> I{Run style}
    I -- sessions --> J[objective-sessions<br/>one background session per task]
    I -- subagents --> K[architect → builder → designer → tester<br/>inside one session]
    J --> L[Tests, reviews by risk, merge to phase branch]
    K --> L
    L --> M[PR for the phase · you merge]
```

## Benefits
- **No guessing:** every later session builds from the same specs, not from memory of a chat.
- **Simplest design first:** it checks whether you need an agent at all, then picks the simplest pattern that works (based on Anthropic's and OpenAI's agent guides).
- **Safe by default:**
  - risky tools need approval
  - layered guardrails
  - clear points where a human steps in
  - agents never merge to main or deploy
- **Token-aware:**
  - small tasks run inline or batched
  - cheaper models check the work
  - tests and reviews scale with each task's risk
  - a budget guard pauses runaway phases
  - Lean, Balanced and Thorough budgets
- **You stay in control:** all questions reach you in one place, and the work stops at secrets, costs, risky merges and unclear specs.

## How to use
- "help me create a project", "prepare this project for Claude", "tidy up this project"
- "build Phase 1", "continue building", "build everything", "build Phase 2 on lean with subagents"

## Configuration
Optional **Skill setup** section in `~/.claude/CLAUDE.md`, covering projects folders, subagents-only folders, the Playwright Python and the design systems folder. See the [README](../README.md#configuration-optional).

## Dependencies
- `session-closeout`: the board format
- `objective-sessions`: the sessions run style
- `ui-pipeline`: UI projects
- `claude-api`: Claude API and Managed Agents code
- built-in `code-review` and `security-review`

A missing dependency is skipped and reported.

## Edge cases and limits
- **Agent files load when a session starts.** If the team was just created, build in a new session, or let the lead paste each agent's rulebook into a general-purpose subagent.
- **Background sessions need a trusted folder.** Trust is not inherited from parent folders. The skill asks you to trust a new folder once.
- **Subagents-only folders and the Claude Desktop app always use subagents,** because background sessions don't show in the Desktop app.
- **Model IDs age:** use the latest Opus to build and the latest Sonnet to check.
- **Non-software objectives** don't need specs. Use `objective-sessions` directly.

## Tested
Planning was run on a sample project, with the interview answered using the recommended defaults. Phase 1 was then built through `objective-sessions`: 6 of 6 tests passed and all eval cases held. The interview itself hasn't yet been run with real answers from a person.
