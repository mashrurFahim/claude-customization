# Summary: OpenAI, "A practical guide to building AI agents"

Source: https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/ (read 2026-11-28). Use these ideas when writing specs. The guide's terms are kept as they appear.

## What an agent is and when to build one
- An agent is a system that independently accomplishes tasks on your behalf. A workflow is the sequence of steps that meets the user's goal.
- Simple chatbots, single-turn LLM calls and classifiers are **not** agents, because they don't control how a workflow runs.
- An agent (a) uses an LLM to manage how the workflow runs and to make decisions: it recognises when the task is complete, corrects itself, and on failure halts and hands control back to the user. It also (b) uses tools to gather context and take actions, choosing them as it goes, within defined guardrails.
- Build an agent when the workflow involves: **complex decision-making**, **rules that are hard to maintain**, or **heavy reliance on unstructured data**. Otherwise, a deterministic solution may suffice.

## Foundations: model, tools, instructions
**Model selection**
1. Set up evals to establish a performance baseline.
2. Meet the accuracy target with the best available models.
3. Then cut cost and latency by moving tasks to smaller models where the evals still pass.

Prototype with the most capable model. Small models suit retrieval and intent classification; hard judgement calls need the capable models.

**Tools.** Every tool gets a standard definition (name, description, parameters), is documented and tested, and can be reused by many agents. There are three types:
- Data: retrieve context, such as querying a database or CRM, reading PDFs, or searching the web.
- Action: change systems, such as sending email, updating records, or handing off to a human.
- Orchestration: other agents used as tools.

For systems with no API, a computer-use model can operate the UI. When there are many tools, split the work across agents.

**Instructions**
- Turn existing documents (SOPs, scripts, policies) into routines.
- Break tasks into small, clear steps.
- Map each step to a specific action or output, with exact user-facing wording where needed.
- Capture edge cases as conditional branches, such as missing information.
- A capable model can draft instructions from source documents.

## Orchestration
- Grow the system step by step rather than building a fully autonomous agent at once. Each agent runs a loop until an exit condition: a final-output tool is called, the model replies with no tool calls, a structured output is produced, an error occurs, or a maximum number of turns is reached.
- **Single agent first.** Add tools one at a time, and use prompt templates with policy variables instead of many separate prompts. Get the most out of one agent before adding more.
- **Split into multiple agents when:** the logic has many if-then-else branches, the tools overlap (overlap matters more than count: some agents handle more than 15 distinct tools while others fail with fewer than 10 overlapping ones), or the agent keeps picking the wrong tool or ignoring instructions. Try clearer names, parameters and descriptions first.
- **Manager pattern (agents as tools):** a central agent calls specialist agents through tool calls and combines their results. One agent stays in control and talks to the user.
- **Decentralised pattern (handoffs):** peer agents pass control one way to each other, optionally handing back. Suits triage, or a specialist taking over completely.
- The guide prefers code-first orchestration over declarative graphs, which become cumbersome as workflows grow.

## Guardrails (layered: one is never enough)
Combine them with authentication, authorisation, access controls and normal software security.

The types:
1. Relevance classifier
2. Safety classifier (jailbreaks and prompt injection)
3. PII filter
4. Moderation
5. Tool safeguards: rate each tool low, medium or high by read versus write access, reversibility, required permissions and financial impact. High-risk tools pause for checks or escalate.
6. Rules-based protections: blocklists, input length limits, regex
7. Output validation, for brand integrity

The order to add them:
1. Data privacy and content safety first.
2. Then guardrails for the edge cases and failures you actually see.
3. Then tune for both security and user experience.

Guardrails can run alongside the agent and raise a tripwire that stops the run.

## Human intervention
- **Failure thresholds:** limits on retries or actions, such as failing to understand the intent after N tries.
- **High-risk actions:** irreversible, sensitive or high-stakes actions (cancelling orders, large refunds, payments) need human approval until the agent has proven reliable.
- **Escalate gracefully:** hand off to a human, or give control back to the user.
- This matters most early on, when it surfaces failures and edge cases that become new evals.

## Rollout
Set the evals and baseline before optimising. Add guardrails as real failures appear. Start small, validate with real users, and grow capabilities over time.

---

# Summary: The Pragmatic Engineer, "How OpenAI builds software with a software factory" (OpenAI's Codex practices)

Source: https://newsletter.pragmaticengineer.com/p/openai-software-factory (Sep 2026; read 2026-11-28, free part only, which stops at section 4). The article names no file names or folder layouts. Use these as practices for **how coding agents build the repo**:

- **Docs live in the repo,** so agents can read everything they need. Specs and docs are updated alongside the code.
- **Humans set the outcome, not the implementation.** An agent gets a goal and keeps working until it is met and verified. Long-running agents can spawn sub-agents.
- **Verification loop:** the agent builds, runs the tests, fixes failures, then opens a PR. CI runs a fuller set of linters and tests, and the agent watches the PR until it is green, fixing CI failures and answering review comments.
- **Specialist reviewers:** several review agents, each a "domain specialist" (for example security or infrastructure), instead of one generic reviewer.
- **Risk-tiered review:** classify each change by risk. High-risk changes get more AI review and mandatory human review. Low-risk areas may be approved automatically.
- **Rollout watch:** after a human approves, an agent "handholds" the change into production. For feature-flagged changes it picks the success and failure signals and monitors them.
- **Incident and performance agents gather context and suggest fixes,** but don't execute them until a human says so.
- **Role skills and plugins** adapt the agent to each team's work.
- **Human roles:** set direction and taste, set the risk policy, approve production deploys, review high-risk changes, and judge quality (with domain experts).

---

# Agents SDK building blocks (general knowledge, not from an article)

The user also shared a Medium article on building agentic systems with the OpenAI Agents SDK (medium.com/@shubhodaya.hampiholi/building-agentic-ai-systems-with-the-openai-agents-sdk-287fd53708f3). It returned HTTP 403 on 2026-11-28 and couldn't be read. The list below is the SDK's well-known building blocks, recorded so the specs cover them. The Claude Agent SDK has close equivalents.

- **Agent:** a name, instructions, a model, tools, handoffs, guardrails, and an output type (a typed, structured final output).
- **Runner / agent loop:** runs the agent until a final output is produced, with a max-turns limit.
- **Tools:** function tools, hosted tools (web search, file search, computer use), and agents used as tools.
- **Handoffs:** pass control to another agent, optionally with a filter on what input it receives.
- **Guardrails:** input and output guardrails that trip and stop the run.
- **Context and sessions:** a run context object shared with tools, and session memory that keeps conversation history between runs.
- **Tracing:** every model call, tool call, handoff and guardrail trip is recorded, for debugging and evals.
- **Common patterns:** deterministic chaining (fixed steps), triage and handoff, agents as tools, running agents in parallel, and LLM-as-judge loops where one agent critiques and another revises.

---

# Summary: Anthropic, "Building effective agents"

Source: https://www.anthropic.com/research/building-effective-agents (Dec 2024; read 2026-11-28). The page itself notes that tooling has moved on since; the principles still hold.

- **Workflows vs agents:** both are agentic systems. In a workflow, code fixes the path the LLM and tools take. In an agent, the LLM decides its own steps and which tools to use.
- **Simplest first:** agentic systems trade latency and cost for performance, and often a single LLM call with retrieval and in-context examples is enough. Use workflows when the task is well defined, and agents when you need flexible decisions made by the model. Start with the LLM API directly. If you use a framework, understand the code underneath it.
- **The building block** is the augmented LLM: a model with retrieval, tools and memory (MCP is one way to provide these).
- **Workflow patterns, and when to use each:**
  - *Prompt chaining:* fixed steps with checks between them. Use when the task splits cleanly into fixed subtasks.
  - *Routing:* classify the input, then send it to a specialised follow-up or model. Use when categories really differ and classification is reliable.
  - *Parallelization:* sectioning (independent subtasks, such as a guardrail running alongside the main answer) or voting (the same task several times, for confidence).
  - *Orchestrator-workers:* a central LLM decides the subtasks at run time, hands them to workers and combines their results. Use when the subtasks can't be predicted.
  - *Evaluator-optimizer:* generate, evaluate, give feedback, repeat. Use when there are clear criteria and feedback measurably improves the result.
- **Autonomous agents:** for open-ended problems with an unpredictable number of steps, in trusted environments. At every step the agent gets ground truth from its environment (tool results, code output). It pauses at checkpoints, or when blocked, for human feedback. It has stopping conditions, such as a maximum number of iterations. They cost more and errors compound, so test them in sandboxes with guardrails.
- **Three core principles:** keep it simple; make it transparent by showing the planning steps; and design the agent-computer interface (ACI) carefully, with thorough tool documentation and testing.
- **Tool and ACI practices:**
  - Give tool definitions as much prompt-engineering care as the main prompt.
  - Choose formats the model writes easily, and leave it room to think.
  - Avoid formats that need line counting or string escaping.
  - Include example usage, edge cases, input formats and boundaries with other tools.
  - Rename parameters so they are obvious.
  - Test with many example inputs, then iterate.
  - Make tools "poka-yoke", meaning hard to misuse. Requiring absolute paths, for example, fixed mistakes the coding agent made with relative paths. The team spent more time on tools than on the main prompt.
- **Good fits:** customer support (conversation plus tools, programmatic actions, measurable resolutions) and coding agents (verifiable through tests, iterating on test feedback, though human review is still needed).

---

# Summary: Claude Managed Agents (from the `claude-api` skill, cached 2026-11)

For exact API details, always load the `claude-api` skill. This summary is for planning only.

- **What it is:** a beta Anthropic surface for server-hosted agents. Anthropic runs the agent loop, and each session gets a container where the agent's tools run (bash, files, code). You send messages and tool results in, and get a stream of events back.
- **The flow:** create an **Agent** once (a persisted, versioned config holding the model, system prompt, tools, MCP servers and skills), then start a **Session** for every run. A session pins to an agent version, so you can iterate, roll back or A/B test. Keep the configs as version-controlled files (`agents/<name>/agent.md`, `environment.yaml`, `vault.yaml`, `deployment-<name>.yaml`) synced with `ant apply`.
- **Environments:** `cloud` (Anthropic-hosted) or `self_hosted` (tools run in your own infrastructure), with a network allowlist.
- **Vaults:** credentials such as MCP OAuth tokens, bearer tokens, and environment-variable secrets. They are substituted at egress, so the sandbox only ever sees a placeholder.
- **Permission policies:** each tool is set to `always_allow`, `always_ask` or `auto`. Under `auto`, the server evaluates the call: it runs it, denies it as high-risk, or pauses when unsure. This maps directly onto the guide's tool risk ratings and human-intervention triggers.
- **Outcomes:** for a session that produces one deliverable, define the outcome plus a rubric, and a separate grader iterates the agent until it passes. Chat and Q&A agents use plain messages instead.
- **Multiagent:** a subagent roster (a lead plus cheaper workers) and dynamic workflows for fan-out work. Simple agents get none.
- **Memory stores** persist memory across sessions. **Scheduled deployments** fire sessions on a cron schedule. **Session budgets** are hard dollar caps. **Webhooks** report state changes. The **Console session viewer** shows the transcript, tool stats and cost without any setup.
- **Pitfalls:** create the agent once and never on the request path; check every task action maps to a configured tool, credential and data mount before the first run; reconnect the event stream without losing pending approvals; never archive resources unless the user asks (archiving is permanent).
- **When not to use it:** you must host the loop yourself, you need ZDR or HIPAA, you run on Bedrock, Vertex or Foundry, or the system is a code-driven workflow. Then use the Messages API with tool use (the tool runner or a manual loop). The Claude Agent SDK is a separate product: the Claude Code harness for coding and filesystem agents on your own infrastructure.
- **Anthropic's "should I build an agent?" tests:** complexity, value, viability, and cost of error. If any answer is no, stay at a single call or a workflow.
