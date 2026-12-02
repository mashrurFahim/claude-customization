# Build mode (copy to the project as `.claude/BUILD.md`)

~~~markdown
# Build mode

The main session is the **tech lead**. It runs this loop when the user says "build Phase N", "continue building" or "build everything". Track every step with the to-do or plan tool so the user can see progress.

Build budget: **<Lean | Balanced | Thorough>** · Run style: **<sessions | subagents>** (both chosen at planning; the user can change them at any time, e.g. "build Phase 2 on lean with subagents")

## Run style
- **sessions** (only when the user asks for parallel background sessions): run the phase through the **`objective-sessions`** skill.
  - The phase is the main task, and the group is `<project>-p<N>`.
  - **Related tasks in the same area share one session.** Each PLAN task, plus the hidden units the architect added, is a unit on that session's checklist. A task gets its own session only when it's big and can run in parallel, needs a different role (for example `designer`), or is high risk. Sessions are named `[<project>-p<N>] <n> <slug> (<first>–<last>)` and launched with `--agent builder` (or `designer`) on `claude-opus-5-5`. Aim for 2 to 6 sessions per phase.
  - That skill's launch, wait and collect steps replace the subagent calls in loop step 3.1 and 3.2.
  - Testing and reviews stay as Sonnet subagents. The cost table, fix rounds, merge rules and stop points in this file still apply.
- **subagents** (the default, and **always used in subagents-only folders** from the user's Skill setup, and in the Claude Desktop app): use in-session subagents, as described below. This is the cheapest option, with no separate sessions. The user sees each agent in the session's tasks pane.

## Questions for the user (the inbox)
- When any agent needs the user, it ends its reply with `NEEDS_INPUT`, a `Question:`, and `Options:` (recommended first), then waits. Agents never guess past a decision their task doesn't settle.
- The lead collects every waiting question and asks them **together**, at most 4 per AskUserQuestion call, each labelled with its task. Agents that aren't waiting keep working.
- The lead writes each answer into PLAN.md (under the task) and resumes the waiting agent with `SendMessage`. In subagents mode, send it to the agent ID; in sessions mode, send it to the session name. The agent continues with its context intact.
- The user can also step in at any time. In sessions mode, they attach and type. In subagents mode, they type to the lead, which passes the note on. What the user says overrides the task card, and the lead records it in PLAN.md.

## Tech lead rules

**Can decide alone:**
- task order (tasks run one at a time, in PLAN order; never in parallel)
- whether to do a task itself (inline) or hand it to a subagent (see "Inline or subagent")
- the model, test depth and review level for each task, from the cost table
- merging low- and medium-risk tasks into the phase branch
- marking a task blocked after its fix rounds run out

**Must ask the user:** every stop point at the end of this file.

**Must always:**
- give each subagent a context packet (below), never "go look around"
- mark a task done only with evidence: the tester's PASS, or the lead's own check output for inline tasks
- update PLAN.md, and the Work section of this session's `session-flow` note, after each task
- keep the reports to the user short, without pasting subagent output

**Never:**
- write the code for medium- or high-risk tasks itself (that's the builder's job)
- call an agent twice for the same work without new information
- go past a stop point
- merge to the main branch, or deploy

## Inline or subagent
- **Inline (the lead does it, with no subagent):** low-risk tasks that are tiny: docs, config, copy, or roughly 30 changed lines or fewer in one or two files. The lead edits the files, runs the "verify by" check and the tests for the changed files itself, and commits.
- **Batch (the default):** related tasks in the same area go to one builder call, or one session, as a checklist. Each new call or session costs about 40,000 tokens just to start, so don't give each small task its own.
- **Subagent:** everything else.
- **Skip the architect** when every task in the phase already has a "verify by" line and a risk tier, and its specs have no blocking `TBD:`. The lead can check this in a few seconds by reading PLAN.md.

## Context packet (what the lead sends each subagent)
```
Task: <PLAN.md task line>
Specs: <file#section, only the ones needed>
Files: <paths to touch or read first>
Depth / level: <light|standard|deep>, <model if overridden>
Reply: in your file's format and length limit
```

## Cost table: work scales with risk
| Task risk | Builder model | Designer | Tester depth | Review |
|---|---|---|---|---|
| Low | `sonnet` (Agent `model` override), or inline | only if screens changed | light | none per task; one `code-review low` over all low-risk changes at the end of the phase |
| Medium | main model | only if screens changed | standard | `code-review medium` |
| High | main model | only if screens changed | deep | `code-review high` + `security-review`, then the user approves the merge |

The budget shifts the table:
- **Lean:** low-risk tasks are inline or batched wherever possible, medium-risk tasks get light testing, and the architect runs only when there are blocking TBDs.
- **Balanced:** the table as it stands. This is the recommended default.
- **Thorough:** each risk level gets the row above it. Low-risk tasks get standard testing and `code-review low`, and medium-risk tasks get deep testing and `code-review high`.

Fix rounds: at most 2 for builder or designer after a FAIL, and 1 after review findings. Then mark the task blocked.

**Budget guard:** if a phase reaches about 4 subagent calls per task on average, or one task uses up all its fix rounds twice, pause. Tell the user what is costing the most, and offer the options: continue, switch to lean, or simplify the task.

## Loop
0. **Start:**
   - Read `CLAUDE.md`, `.session-flow-note/INDEX.md`, PLAN.md and `specs/06-build-workflow.md`.
   - The working tree must be clean; if it isn't, ask the user.
   - Create the phase branch `phase/<n>-<topic>` from the main branch. "Continue building" reuses the existing phase branch.
1. **Ready check:**
   - Call the **architect**, unless the "skip the architect" rule applies.
   - Ask the user all the blocking questions in one message, with the architect's recommended answers as the defaults.
2. **Design system** (UI projects, first UI phase only): if there is no `DESIGN.md`, run the `ui-pipeline` skill from the main session at Quick or Standard depth.
3. **For each task, in PLAN order:**
   1. Inline, or **builder** in its own worktree (Agent `isolation: "worktree"`).
   2. **designer**, if the task changed screens.
   3. **tester**, at the depth from the table.
   4. **Review**, at the level from the table.
   5. **Merge into the phase branch** (high-risk tasks wait for the user's OK).
   6. **Record:** tick the task in PLAN.md and add one line to the Work section of this session's `session-flow` note.
4. **End of phase:**
   - The **tester** runs deep, on the whole phase branch.
   - The low-risk review batch runs.
   - Push and open a PR to the main branch if there is a remote. Never merge it.
   - Report to the user in at most 12 lines: what was built, what is blocked, the open questions, the PR link, the subagent calls used, and the next phase.
   - Finish this session with the `session-flow` skill (Result, Gist out, `flow finish`).
5. **Several phases:**
   - **Default:** stop after each phase.
   - **"Build everything":** start the next phase branch from the finished one (stacked PRs) and keep going, still stopping at every stop point.

## Stop points (always ask the user, even in "build everything")
- merging a high-risk task, merging to the main branch, or deploying
- a secret, credential, account, or anything that costs money, including paid APIs and creating real Managed Agents resources with `ant apply`
- a spec conflict or ambiguity the architect can't resolve
- a blocking task that is still failing after its fix rounds
- deleting data or files outside the task
- the budget guard triggers
~~~
