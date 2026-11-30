# Spec templates

Fill these in from the user's answers. Keep them short and concrete. Write `TBD: <question>` for anything unknown, and `Assumption:` for anything you chose on the user's behalf.

## specs/00-overview.md
```markdown
# <Project> — Overview
Status: draft · Updated: <date>

## Problem and users
<who has what problem, today's manual workflow>

## Goal and success criteria
- One run is done when: <…>
- Targets: accuracy <…>, latency <…>, cost per run <…>

## Agent fit check
- Complex decisions: yes/no — <why>
- Hard-to-maintain rules: yes/no — <why>
- Unstructured data: yes/no — <why>
- Complexity ladder (pick the lowest rung that works): deterministic code → single LLM call + retrieval/examples → workflow → autonomous agent
- Verdict: <rung> — because <why lower rungs fall short>

## Scope
In: <…>  Out: <…>

## Stack
<language, framework, hosting, model provider, SDK>

## Assumptions and open questions
- Assumption: <…>
- TBD: <…>
```

## specs/01-agents.md
One section per agent:
```markdown
## Agent: <name>
- Job: <one sentence>
- Model: <capable model for prototype>; candidate smaller model: <…> once evals pass
- Talks to user: yes/no
- Tools: <names from 02-tools.md>
- Exit conditions: <final-output tool / structured output schema / max N turns / error>
- Context in: <run context object the agent and its tools can read: user id, account, settings>
- Memory: <none / per-conversation session / long-term store, and what is kept>
- Hands off to / called as tool by: <agents>

### Instructions (routine)
1. <step> → action: <tool or exact output>
2. …
Edge cases:
- If <missing info> → <ask the user with this wording / escalate>
- If <…> → <…>

### Output contract
<typed output schema (e.g. Pydantic / JSON Schema / Zod) or format of the final output>
```

## specs/02-tools.md
| Tool | Type (data/action/orchestration) | Purpose | Inputs | Output | System | Risk (L/M/H) | Approval? |
|---|---|---|---|---|---|---|---|

After the table, add one block per tool. Treat it as the agent-computer interface, as carefully as a prompt:
- Description, exactly what the model sees, written like a docstring for a new developer
- An example call, the edge cases, the input format rules, and how it differs from the most similar tool
- Parameter types, made hard to misuse: absolute paths, enums and IDs, not free text
- An output format the model reads easily (plain text or markdown rather than heavily escaped JSON, where that applies)
- The errors it can return, whether it is idempotent, and the sample inputs used to test it

## specs/03-orchestration.md
```markdown
# Orchestration
Pattern: prompt chaining | routing | parallelization (sectioning/voting) | orchestrator-workers | evaluator-optimizer | single agent | manager | decentralised handoffs
Why this one: <…> · Why not simpler: <…>
Framework: <direct API / Claude Agent SDK / other> — the team must understand the prompts and calls underneath

```mermaid
flowchart LR
  User --> Agent
  Agent -->|tool call| ToolA
```

## Run loop
- Ground truth each step: <tool results, test output, API responses the agent checks its progress against>
- Checkpoints: <where the agent pauses for human feedback, or when it is blocked>
- Transparency: <how the agent shows its plan and steps to the user or in logs>
<what triggers a run, the state carried between turns, the exit conditions, max turns>

## Contracts
<for each agent-as-tool or handoff: input, output, who holds control after it>

## Split triggers (when to add agents later)
- More than <N> branches in the instructions, overlapping tools, or repeated wrong-tool picks in evals
```

## specs/04-guardrails.md
```markdown
# Guardrails and human intervention
| Layer | Guardrail | Checks | On trip |
|---|---|---|---|
| Input | relevance / safety / rules-based | <…> | refuse with <wording> / stop |
| Tool | risk rating gate | H-risk tools | pause for approval |
| Output | PII filter / moderation / output validation | <…> | redact / regenerate / block |

Access control: <auth, permissions, secrets handling>

## Human intervention triggers
- Failure threshold: <N retries / misunderstood intent N times> → <escalate how>
- High-risk actions: <list> → require approval from <who>
- Escalation path: <hand off to a human / return control to the user, with this message>
```

## specs/05-evals-and-rollout.md
```markdown
# Evals and rollout
## Eval cases
| # | Input | Expected result | Checks | Tags (happy/edge/adversarial) |
|---|---|---|---|---|

Baseline: <run with the capable model first and record the results>
Tracing: <trace every run: model calls, tool calls, handoffs, guardrail trips; where traces are viewed>
Judging: <exact checks / LLM-as-judge rubric for open-ended outputs>
Targets: <from overview>

## Rollout
1. Internal: <who>, <what to watch>
2. Small real-user group: <…>
3. Wider: <criteria to move on>
Each real failure becomes a new eval case, and a guardrail if needed.
```

## .claude/sessions/PLAN.md
```markdown
# Build plan
## Phase 1 — Evals + single agent
Task format: `- [ ] <Goal> · specs: <files> · verify by: <command/test> · risk: <L/M/H>`
- [ ] Eval harness with cases from specs/05
- [ ] Agent <name> with tools <…>
Done when: <baseline recorded, X of Y evals pass>
## Phase 2 — Remaining tools and guardrails
## Phase 3 — Human intervention and approvals
## Phase 4 — Optimise models, cost and latency; split agents only if split triggers fire
## Phase 5 — Rollout
```

## specs/06-build-workflow.md
```markdown
# Build workflow (for coding agents)
Docs live in this repo. Update the matching spec in the same PR as any behaviour change.

## Task format
Every task in PLAN.md has: Goal · Specs used · Steps (optional) · Verify by · Risk tier

## Before opening a PR
- Run: `<install>`, `<lint>`, `<typecheck>`, `<test>`, `<evals>` (specs/05)
- All must pass locally. Fix failures, don't skip them.

## PR and CI loop
- Work in a branch named `<type>/<short-topic>`. Open a PR that links its task and specs.
- Watch CI and fix it until it is green. Answer review comments with changes.
- Merge: <human only | auto for low-risk tier>

## Change risk tiers
| Tier | Areas | Review |
|---|---|---|
| High | auth, payments, data deletion, prompts and guardrails, H-risk tools | AI specialist review + human review required |
| Medium | <…> | AI specialist review + human review on request |
| Low | docs, tests, copy, styling | AI review; <auto-approve yes/no> |

## Specialist reviews
<security / correctness / guardrails and evals / performance / UI> — e.g. `/code-review`, `/security-review`

## Definition of done
Verify-by passes · evals don't regress · spec updated · PR merged · session-flow note updated

## Rollout watch
<who watches: an agent or a human> · success signals <…> · failure signals <…> · feature flag <…> · rollback <…>

## Escalate to a human when
- the goal is ambiguous or conflicts with a spec
- a high-risk area must change
- CI still fails after <N> attempts
- a secret or credential is needed
```

## specs/07-runtime.md
```markdown
# Runtime and deployment
Runtime: Claude Managed Agents | Messages API + tool runner/manual loop | Claude Agent SDK
Why: <…> · Constraints checked: ZDR/HIPAA needed? <y/n> · Cloud platform: <Claude API / Bedrock / Vertex / Foundry>
Models: main <claude-opus-5-5> · workers <claude-sonnet-5-5 / claude-haiku-5-5 only where evals hold>

## Managed Agents mapping (if chosen)
| Spec | Managed Agents feature | Setting |
|---|---|---|
| 01-agents (each agent) | Agent config, versioned — `agents/<name>/agent.md` synced with `ant apply`; sessions pin a version | model, system, tools, MCP servers, skills |
| 02-tools risk L/M/H | Permission policies | L → always_allow · M → auto · H → always_ask |
| 02-tools secrets | Vault credentials (`environment_variable`, `mcp_oauth`, `static_bearer`) | <which> |
| 02-tools sandbox | Environment `environments/<name>.yaml` | cloud / self_hosted · networking limited + allowed_hosts <…> |
| 03-orchestration multi-agent | `multiagent`: subagent roster and/or workflows | <lead + workers / off> |
| 01-agents memory | Memory stores | <what persists across sessions> |
| 05-evals one-deliverable runs | Outcomes: `user.define_outcome` + rubric (5–10 gradeable criteria) | <rubric> |
| 04-guardrails cost limits | Session budget (hard $ cap) | <$ per session> |
| Triggers | Scheduled deployment (cron) / webhook / app call | <…> |
| Tracing | Console session viewer; OpenTelemetry if a backend exists | <…> |

Session flow: create the agent once (setup step, ID stored), then one session per run. Never create the agent on the request path.
Client must: stream events, reconnect without losing pending tool confirmations, answer approval requests.
Build note: the coding agent loads the `claude-api` skill (`/claude-api managed-agents-onboard`) for exact API usage, and runs `/claude-api managed-agents-secure` before production.

## Self-hosted runtime (if chosen)
Loop: <tool runner / manual loop / Agent SDK> · where it runs <…> · how secrets are held <…> · how approvals pause the loop <…>
```
