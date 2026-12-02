---
name: project-prep
description: Create a new project, or prepare an existing one, so Claude agents can build it smoothly. Creates the project folder, asks a few key questions in short rounds, and writes a spec-based agent architecture plan (agents, tools, orchestration, guardrails, human intervention, evals, runtime), CLAUDE.md, a session board, a build plan and a build team of subagents (architect, builder, designer, tester). Then runs build mode: the main session acts as tech lead and builds the plan phase by phase with that team, stopping only at risky points. Use when the user says help me create, start, set up, plan or prepare a project, or tidy one up; or says build Phase N, start building, continue building or build everything in a project prepared this way; in any words, or /project-prep. Not for small one-off edits.
---

# Project prep

Gets a project ready so any later Claude session or agent can build it from the specs alone, without rereading chats. Steps: **find or create → ask → write specs and team → report → build mode.**

There are four sources, all summarised in `references/agent-guide.md`. Read that file before writing the specs. The spec templates are in `references/spec-templates.md`.
- **The product's behaviour** follows OpenAI's *A practical guide to building AI agents* (openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/).
- **Picking the simplest design, and tool design,** follow Anthropic's *Building effective agents* (anthropic.com/research/building-effective-agents). Use the simplest option that works: a single model call with retrieval, then a fixed workflow (prompt chaining, routing, parallelization, orchestrator-workers or evaluator-optimizer), and only then an autonomous agent. Tools get as much care as prompts (the agent-computer interface).
- **Where the agent runs** follows Anthropic's agent surfaces. **Claude Managed Agents** is the default for agents: Anthropic hosts the agent loop and a sandbox for each session. The alternatives are the Messages API with tool use (you host it; best for code-driven workflows) and the Claude Agent SDK (the Claude Code harness on your own infrastructure). For details and up-to-date facts, load the `claude-api` skill.
- **How agents build the repo** follows the "software factory" practices in The Pragmatic Engineer's article on OpenAI (newsletter.pragmaticengineer.com/p/openai-software-factory). These include: docs in the repo, a goal plus verification for every task, tests and CI that agents run and fix themselves, review based on change risk, and an agent that watches each rollout.

## 1. Find or create the project

Decide the mode first:
- **New project:** the user wants to create or start one, or the folder doesn't exist or is empty.
- **Existing project:** the folder already has code or docs. Skip creating anything. Look first (step 1b), then ask only what the files don't answer.

### 1a. New: create the folder
- **Where projects go:** read the "Skill setup" section of the user's CLAUDE.md (see "Local setup" at the end of this file). If it lists projects folders, for example one for work and one for personal projects, use the one the user picks. Otherwise create the project in the current directory, unless the user names a place.
- Get the name, and the projects folder if there is more than one, from the user's message or from round 1 below. The folder name is the project name in lowercase words joined by hyphens.
- If `<projects folder>/<name>` already exists and isn't empty, don't overwrite it. Switch to existing-project mode, or ask for another name.
- Create the folder and `specs/` and `.claude/sessions/` inside it. Run `git init` unless the user said no. Add a `.gitignore` suited to the stack, including `.env*`.
- Work in that folder from now on.
- **Subagents-only folders:** projects inside a folder that the Skill setup marks as subagents-only (for example a work folder that must stay in one app or account), and any project run from the Claude Desktop app, always use the **subagents** run style. Skip the trust step for them, say why in one line, and never work around a guard that enforces it.
- If the build will use the **sessions** run style, ask the user, in one line, to trust the new folder once, because background sessions won't start in an untrusted folder: open a terminal, run `cd "<folder>" && claude`, accept the trust prompt, then exit. Ask this at the end of planning, together with the build-mode offer, so it doesn't interrupt the interview.

### 1b. Existing: look before asking
Read these if present: `CLAUDE.md`, `.session-flow-note/INDEX.md`, `README*`, manifests, `.gitignore`, and any `specs/`. Note:
- the stack and its run, build and test commands
- the folder layout and git state
- secrets that are committed or not ignored
- clutter

For a large codebase, use an Explore agent and keep only its findings.

## 2. Ask the key questions

Use the AskUserQuestion tool, up to 4 questions per call, in at most 4 rounds:
- For each question, offer 2 to 4 concrete options built from what you know, with your recommended one first, marked "(Recommended)".
- Skip anything the user already said or the files already answer, and note the assumption you made instead.
- "You decide" means: pick the recommended option and record it in the spec as an assumption.

**Round 1: what and why**
1. Project name, and which projects folder it goes in, if the Skill setup lists more than one (new projects only).
2. What should it do, for whom, and through what interface? (one line, plus the main user. Interface options: web app, mobile app, chat or embedded widget, API or background job only. Any interface with screens means the project gets the designer and the `ui-pipeline` skill.)
3. Which workflow does it automate, and what does "done" look like for one run? (success criteria)
4. **Agent fit check:** check Anthropic's four tests: complexity (many steps, hard to spell out in advance), value (worth the extra cost and latency), viability (Claude is good at this kind of task), and cost of error (mistakes can be caught and recovered, through tests, review or rollback). Also ask whether the workflow needs judgement, rules that are hard to maintain, or messy unstructured data? If none apply, recommend a plain deterministic app or script instead. Then go up the complexity ladder only as far as needed: a single model call with retrieval and examples, then a fixed workflow, then an autonomous agent. Recommend the lowest rung that meets the goal, and ask the user to confirm.

**Round 2: how it works**
1. The steps of the workflow, and any existing documents to turn into instructions (SOPs, scripts, policies). Ask for file paths or links.
2. The systems and data it must read (data tools) and change (action tools).
3. Stack and runtime: language, framework, the model provider, and **where the agent loop runs**. The options:
   - **Claude Managed Agents.** Recommended for any agent. Anthropic runs the loop and a sandbox per session, with versioned agent configs, credential vaults, per-tool approval settings, rubric-graded outcomes, multi-agent teams, memory, schedules and spend limits. It is in beta, bills session runtime on top of tokens, and keeps session history until it is deleted.
   - **Messages API with tool use (tool runner or a manual loop).** Recommended for code-driven workflows, or when you must host the loop yourself. Also required when you need Zero Data Retention or HIPAA, or run on Bedrock, Vertex or Foundry.
   - **Claude Agent SDK.** The Claude Code harness on your own infrastructure, for coding and filesystem agents.
   
   Default model: `claude-opus-5-5`. Use cheaper workers such as `claude-sonnet-5-5` or `claude-haiku-5-5` only where the evals show they hold up.
4. Orchestration. Recommend the simplest pattern that fits. The options:
   - **Fixed workflows:** prompt chaining (fixed steps with checks in between), routing (classify the input, then send it to a specialist), parallelization (split it into sections, or run it several times and vote), or evaluator-optimizer (draft, critique, revise).
   - **Dynamic designs:** orchestrator-workers (subtasks decided at run time), a single autonomous agent, a manager with agents as tools, or decentralised handoffs.
   
   Default to a single agent or a workflow unless the steps can't be predicted, or the tools overlap.

**Round 3: safety and quality**
1. Which actions are high-risk (irreversible, money, sending messages, deleting data), and which need human approval?
2. Which guardrails matter most? (multiSelect: relevance, safety/prompt injection, PII filter, moderation, tool risk ratings, rules-based limits, output validation)
3. When should it stop and hand control to a human? (retry or failure limits, high-risk actions)
4. How will we know it works? (a handful of real example inputs with their expected results, which become the first evals, plus accuracy, cost and latency targets)

**Round 4: how agents build it** (short; offer sensible defaults)
1. Git and PR flow. Recommended: agents work in a branch, run the tests, open a PR, and fix CI until it passes. A human merges.
2. Change risk tiers. Which areas are high-risk and always need human review (auth, payments, data deletion, prompts and guardrails)? Which low-risk areas can go through with only AI review?
3. Build budget (the trade-off between token cost and thoroughness):
   - **Balanced** (Recommended): checks and reviews scale with each task's risk.
   - **Lean:** small tasks are done inline or batched, with lighter testing.
   - **Thorough:** every risk level gets one level more testing and review.
   
   Also ask for the run style:
   - **subagents** (Recommended, the default, and **always used in subagents-only folders and in the Desktop app**): tasks run one at a time as subagents inside the main session, and the user sees them in the session's tasks pane.
   - **sessions** (only when the user asks for parallel background sessions): tasks run through the `objective-sessions` skill.
   
   Also collect the **early questions** for Phase 1's tasks (choices, names, styles, accounts) in the last round, so building starts with them answered.
   
   Write both choices into `.claude/BUILD.md`. Code review and security review are already built into build mode by risk, so add extra specialist reviews only if the user asks for them.
4. After release: should an agent watch the rollout (signals for success and failure, feature flags), or does a human?

For an existing project, add the housekeeping fixes you found as one multiSelect question in the last round, and let the user pick which to apply.

## 3. Write the specs

Show a short summary of what you will write and ask for one confirmation. Then write each file from `references/spec-templates.md`:
- `specs/00-overview.md`: the problem, users, goal, success criteria, agent fit check, assumptions, and what's out of scope.
- `specs/01-agents.md`: one section per agent covering its job, model choice and fallback, instructions written as routines (numbered steps, clear actions, edge cases), its tools, and its exit conditions.
- `specs/02-tools.md`: the tool catalog. Each tool gets its type (data, action or orchestration), inputs and outputs, the system it uses, a risk rating (low, medium or high), and whether it needs approval. Write each tool as a careful agent-computer interface: a clear name and description with an example call, edge cases, input formats, and how it differs from similar tools. Choose inputs that are hard to get wrong, such as absolute paths, enums and IDs rather than free text. Also say how it will be tested with sample inputs.
- `specs/03-orchestration.md`: the chosen pattern and why the simpler options weren't enough, a Mermaid diagram, the run loop and its exit conditions, handoff or agent-as-tool contracts, and the triggers for splitting into more agents later.
- `specs/04-guardrails.md`: the layered guardrails (input, tool and output), the human-intervention triggers, and how each one escalates.
- `specs/05-evals-and-rollout.md`: eval cases taken from the examples, the baseline and targets, and a rollout that starts small, validates with real users, and grows.
- `specs/07-runtime.md`: the chosen runtime and why, and how each spec maps onto it. On Managed Agents that covers: the agent config as version-controlled files synced with `ant apply`, the environment (cloud or self-hosted, network allowlist), vault credentials, tool approval settings taken from the risk ratings in 02-tools, outcomes and rubrics taken from 05-evals, multi-agent setup, memory stores, schedules, session budgets, and webhooks or the Console session viewer for observability. When building it, the coding agent loads the `claude-api` skill (`/claude-api managed-agents-onboard`) instead of guessing the API.
- `specs/06-build-workflow.md`: how agents build the repo. It covers:
  - the task format (goal, context, steps, and "verify by")
  - the commands an agent must run before a PR
  - the PR and CI loop
  - the change risk tiers and who reviews each tier
  - the specialist reviews
  - the definition of done
  - the rollout watch
  - the escalation rules for the coding agent
- **The build team** from `references/team-templates.md`: `.claude/agents/architect.md`, `builder.md` and `tester.md`, plus `designer.md` if the app has screens.
- `.claude/BUILD.md`: the build-mode loop, copied from `references/build-mode.md`.
- `CLAUDE.md`: a short project brief. It includes the "Build team" section from `references/team-templates.md`, and it:
  - points to `specs/` and says to read `06-build-workflow.md` before coding
  - lists the commands, the "how to work here" rules and the never-do rules
  - says that docs live in the repo and the specs are the source of truth, so update a spec in the same PR as any behaviour change
- The prep session's own `session-flow` note (`.session-flow-note/<job>/NOTE.md`) records this prep; there is no separate board.
- `.claude/sessions/PLAN.md`: ordered build phases. Each task is written as a goal an agent can pursue alone: the goal, the spec sections it relies on, a "verify by" line (a test or command), and its risk tier. Phase 1 is evals plus a single agent with its first tools. Later phases add tools, guardrails, more agents only if needed, then rollout.

Rules:
- Specs describe behaviour and contracts. Don't write the app code.
- Write every spec so another agent can act on it without asking. When something is unknown, write `TBD:` with the question.
- Never print secret values.
- Never delete or move the user's files unless they picked that fix.

## 4. Report

End with:
- the project path and each file written
- the architecture in one line (for example, "single agent, 4 tools, 2 need approval")
- the assumptions made and the open `TBD:` items
- the build team created (the agent names)
- "Next:" followed by phase 1 from `PLAN.md`. Then offer, in one line, to start build mode now ("Say 'build Phase 1', or 'build everything', and the team starts"). Start only on a yes.

## 5. Build mode

Run this when the user says build Phase N, start building, continue building or build everything, in a project prepared by this skill:
1. Read the project's `.claude/BUILD.md` and follow it exactly. The main session is the tech lead and calls the `architect`, `builder`, `designer` and `tester` subagents by name.
2. If the project has no `.claude/BUILD.md` or `.claude/agents/` yet (for example, it was prepared before the team existed), create them first from `references/build-mode.md` and `references/team-templates.md`. Tell the user what you created.
3. Never skip the stop points in BUILD.md, even when the user said "build everything".
4. When the run style is **sessions**, load the **`objective-sessions`** skill and run the phase through it. The plan already exists, so it skips its own project-prep step. That avoids a loop: `project-prep` plans and `objective-sessions` runs, and neither calls the other's mode back.

## Edge cases
- **Agent files load when a session starts.** Project agents written to `.claude/agents/` during this session aren't callable by name until a new session starts. To build right away in subagents mode, either start build mode in a new session, or launch `general-purpose` subagents and paste the agent file's text at the top of each prompt. The sessions run style isn't affected, because each background session starts fresh with `--agent`.
- **Model IDs age.** `claude-opus-5-5`, `sonnet` and so on are the current defaults. When newer models exist, use the latest Opus for building and the latest Sonnet for checks; the `claude-api` skill lists the current IDs.
- **Non-software objectives** (a document, a research task) don't need specs or a build team. Use `session-flow` directly (or `objective-sessions` if the user asks for parallel sessions).
- **Other skills used:** `session-flow` (notes and order of sessions), `ui-pipeline` (UI projects), `objective-sessions` (sessions run style), `claude-api` (Claude API and Managed Agents code), and Claude Code's built-in `code-review` and `security-review`. If one is missing, skip that part and say so.

## Local setup
Read the "Skill setup" section of the user's CLAUDE.md, if there is one:
- **Projects folders:** where new projects go, for example one for work and one for personal projects. Default: the current directory.
- **Subagents-only folders:** folders where background sessions must never be used. Default: none.
- **Playwright Python** and the **design systems folder** for UI projects. Defaults: `~/.claude/venvs/playwright/bin/python` and `~/.claude/design-systems`.
