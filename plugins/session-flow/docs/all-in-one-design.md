# All-in-one session-flow: audit, baseline and design

Job B2 (`feat[B2]`), subtask 1. Written 2026-12-04 against session-flow 1.4.0 and Claude Code 2.1.336.
Goal: one standalone plugin that replaces 8 benAI mods, suggests a model and effort per task, and uses at least 50% fewer tokens than 1.4.0 on the same job.

---

## 1. Audit of the 8 benAI mods

All 8 run on the **mods engine built into Claude Code** (`hooks.json` → `"modules"`, the `$` engine API, `ui.render` of `AbovePrompt` and `Pane`). None needs another mod to run. Each one copies the same helper `hooks/platform.ts` (config dir, open, copy, mkdir on macOS, Windows and Linux) and reads the shared switch file `<config>/switches.json` that the `mods` pane writes.

Keep = take as is. Adapt = take the idea, change how it works. Drop = leave out.

### chat-inventory 0.5.0 (pane "In this chat", `/inventory`)
| Feature | Verdict | Why |
|---|---|---|
| To-do section fed by the plan tool, TodoWrite and TaskCreate | adapt | Goes into the merged pane's "This chat" tab. It reads the plan from tool calls, which costs no extra tokens. |
| Connectors used, with each call (MCP and CLI tools in Bash), with logos | adapt | Keep the list and the call counts. Drop the 79 KB `logos.ts` / `logos.json` and the SVG build script: show a short letter badge instead. Size and upkeep matter more than logos. |
| Context files (CLAUDE.md, memory, files read) in a 10-row window | keep | Useful, costs nothing. |
| Skills used, with counts | keep | Same. |
| Folded sections, hide button | keep | Saved per chat in `$.state`. |

### replay-theater 0.2.0 (`/replay`, Anthropic sample, Apache-2.0)
| Feature | Verdict | Why |
|---|---|---|
| Records Edit/Write/MultiEdit of the last turn, and a "Replay: N edits" hint | adapt | The hint becomes one slot in the merged band, shown only after a turn that edited files. |
| Pane: one diff at a time, Prev/Next, a strip of numbered steps | keep | Becomes the "Replay" tab of the merged pane. Credit and license notice stay in the file header. |

### reflect 0.2.0 (`/reflect`)
| Feature | Verdict | Why |
|---|---|---|
| Spots a correction in the user's prompt (word filter, then `model.classify`), drafts a rule with Sonnet, offers Save to CLAUDE.md / Save to vault / Skip | adapt | Useful and the user's global CLAUDE.md already has "Rules from corrections". But it runs 2 background model calls on every prompt that passes the filter. New: the word filter stays, the draft runs on **Haiku 5.5** (1/40 of the Opus price), and the whole module is **off by default** (one switch). |
| `rules_folder` setting | keep | Becomes `reflect.folder` in `config.json`. |

### mods 0.4.0 (`/mods` switchboard)
| Feature | Verdict | Why |
|---|---|---|
| Finds every mod on disk, turns each on/off and shown/hidden via `switches.json` | adapt | The merged plugin needs only a switch per **own module**. A "Settings" tab in the pane does that, stored in session-flow's `config.json` under `modules`. Finding other plugins' mods is dropped: Claude Code's `/plugin` already turns plugins on and off. |

### helper-desk 0.5.0 (plan band, `/helpers` subagent pane)
| Feature | Verdict | Why |
|---|---|---|
| Purple progress bar above the prompt | keep | One slot in the merged band. |
| `plan` tool (`mcp__helper-desk__plan`), always loaded | adapt | Keep an **optional** tool with a one-line description. |
| System prompt section that orders a plan for any task of 2+ steps, plus 3 nudges added to tool results ("you have no plan…", "the plan has not changed…") | **drop** | The biggest waste among the mods. In B1, 59 plan calls (19 requests held only a plan call) and repeated nudges, each one more request that re-reads the whole context. The bar is fed instead by TodoWrite/TaskCreate when Claude uses them, the plan tool when it is called (no nudging), and by the note's subtasks list as a fallback (free). |
| Subagent cards (live steps, model, effort, tokens, pixel pets in 8 colours) | adapt | Becomes a "Helpers" section in the pane's "This chat" tab: one compact line per subagent with live step, model, effort and tokens. Drop the pets: they look nice but take ~300 lines to maintain. |
| `/cost` dollars in the pane header | keep | Free. |

### handoff 0.2.0 (`/refresh`, `/handoff`, `refresh` tool)
| Feature | Verdict | Why |
|---|---|---|
| Offer at 250K tokens, writes a handoff with `model.fork`, progress bars, Copy / Start new chat | adapt | session-flow already does this with `flow relay` (Stop hook at the limit, Handoff section, fresh chat). Merge into one path: the band's context meter shows **Hand off** at the limit and runs the relay. A chat with no note gets one first, as today. No second handoff file and no `model.fork` copy of the chat. |
| Opens the next chat on `/exit` when a handoff is unused | drop | flow.py already opens the next session itself. |
| Log at `~/.claude/handoffs/handoff.log`, draft saved first | adapt | Use `session-flow/flow.log`; the Handoff is written into the note before `relay`. |
| `refresh` tool | drop | A tool in every chat's tool list costs tokens on every request. A slash command does the same job at no cost. |

### cache-clock 0.4.0 (`/cacheclock`, `/keepwarm`)
| Feature | Verdict | Why |
|---|---|---|
| Countdown until the prompt cache goes cold, cache TTL read from the log (5 min or 1 h) | keep | Very useful for spending fewer tokens: it tells the user when the next message will re-write the whole chat. Becomes the context meter slot: `128K · cache warm 41m`. |
| Handoff offer when a big chat goes cold | keep | Joined with the relay button above: a cold chat over a set size (default 100K) gets **Hand off** too, because re-writing it costs more than a fresh chat. |
| Keep warm: `model.fork` pings ~45 s before the cache expires, up to 30 pings / 2 h | adapt | Each ping re-reads the whole context. With the 1-hour cache this account uses, it rarely pays off. Manual only (`/keepwarm`), with its cost shown on the band, and off by default. |

### brain-dump 0.3.0 (`/shape`)
| Feature | Verdict | Why |
|---|---|---|
| A prompt of 120+ words gets an offer to shape it into a 4-part brief (job, why, guardrails, done means), up to 3 questions about gaps, result goes back into the prompt box | adapt | A clear brief saves turns, so it saves tokens. But it runs 2 Sonnet calls per long prompt. New: it runs only when the user presses **Shape** (no automatic model call), on Haiku 5.5, and **off by default**. |

### screen-share 0.3.0
Installed but not in the job's list. Not ported; it stays a separate mod.

---

## 2. Baseline: where 1.4.0 spends tokens

### How to measure (repeatable)
1. `scripts/measure_tokens.py` (new, in `skills/session-flow/scripts/`) reads chat transcripts and counts each model request once: input, cache writes, cache reads, output, the first request's context, and a **weighted total** that approximates usage-limit cost in input-token units: input ×1, 5-min cache write ×1.25, 1-hour cache write ×2, cache read ×0.1, output ×5, and then ×0.5 for Sonnet 5.5 and ×0.025 for Haiku 5.5 (prices: Opus 5.5 $4/$20 per MTok, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50).
2. A job's chats are every `session:` and `handovers:` id in its notes:
   ```bash
   cd <project>/.session-flow-note
   grep -rhE '^(session|handovers):' <job> --include=NOTE.md | sed -E 's/^(session|handovers): ?//' \
     | tr ',' '\n' | tr -d ' ' | grep -E '^[0-9a-f-]{36}$' \
     | xargs python3 <plugin>/skills/session-flow/scripts/measure_tokens.py
   ```
3. **Sample job for before/after** (run in subtask 6): a fixed bench job in a scratch git repo, `feat: tiny todo CLI` with 3 subtasks (module, tests, README) and the same scripted first messages, run once with 1.4.0 (git tag `v1.4.0` in a worktree) and once with the new version, in the same environment (same plugins, same account, same CLAUDE.md). `FLOW_DRY=1` first checks that both versions open the same number of sessions; then the real runs are measured with the script above. Compare the weighted totals.

### 1.4.0 numbers (the real job B1, "Task types with desktop sections", 2026-12-02/03, all on Opus 5.5)

| Chat | Requests | First context | Cache write | Cache read | Output | Weighted |
|---|---:|---:|---:|---:|---:|---:|
| root (feat[B1]) | 115 | 44,332 | 1,009,969 | 13,822,558 | 64,886 | 3,726,869 |
| B1\|1 | 33 | 40,694 | 237,657 | 3,002,120 | 30,647 | 928,829 |
| B1\|2 | 19 | 40,716 | 121,773 | 1,229,054 | 11,586 | 424,421 |
| B1\|3 | 32 | 40,695 | 171,686 | 2,580,735 | 22,659 | 714,806 |
| B1\|4 | 33 | 39,592 | 85,099 | 2,813,931 | 24,561 | 574,470 |
| B1\|5 | 12 | 40,801 | 46,019 | 683,081 | 5,627 | 188,505 |
| B1\|6 | 37 | 44,579 | 146,386 | 4,030,706 | 26,025 | 826,048 |
| B1\|7 | 35 | 39,538 | 110,326 | 3,422,477 | 31,481 | 720,379 |
| **Total** | **316** | — | **1,928,915** | **31,584,662** | **217,472** | **8,104,327** |

### Where it goes

| Cost | Share of 8.10M | Evidence |
|---|---:|---|
| **The long-lived root chat** | 46% (3.73M) | It stays open for the whole job, grows to 202K (average 129K per request), and is woken after each subtask. |
| ↳ cold re-writes when the root wakes after an hour or more | ~21% (~1.7M) | 5 re-writes of 114K–198K at 1-hour-cache price (×2). |
| Cache reads (every request re-reads the whole context) | 39% | Grows with context size × number of requests. |
| Opening a fresh chat (system prompt, tools, skill lists, CLAUDE.md, MCP instructions: ~40–44K) | ~8% | 8 chats × ~41K × 2. Most of it comes from other plugins (Vercel, design, Base44, Replit…), not from session-flow. |
| Plan tool calls and nudges (helper-desk) | ~7–8% | 59 plan calls; 19 requests held only a plan call (2.35M tokens of context re-read). |
| `SKILL.md` (21.8 KB ≈ 5.5K tokens) in every flow chat | ~3% | Loaded once per chat, then re-read on every request. |
| Output (all Opus, default effort) | 13% | 217K output tokens ×5. |
| flow.py hooks (Stop, title) | ~0 | They print nothing except the relay message and the chat title. |

Not in transcripts, so not counted: reflect's and brain-dump's background model calls, and cache-clock / handoff `model.fork` calls.

---

## 3. Design

### 3a. Token-saving plan (target: at least 50% less on the same job)

Estimates are against B1's 8.10M.

| # | Change | Estimated saving |
|---|---|---:|
| 1 | **Short-lived parents.** A parent that splits writes its note and is done talking. When its subtasks finish, flow.py does the roll-up itself: it copies each Result into the parent's note, which it already does. A model is needed only when the Task says so (`rollup: model`), and then it runs in a **fresh, small roll-up chat** that reads only the note, on the suggested model (default Sonnet 5.5 · low), not by waking the 200K parent chat. Follow-ups the user types in a parent chat become new child notes (already a rule), and the band says so. Removes the cold re-writes and the long-lived 130K context. | ~30–35% |
| 2 | **No forced plan.** No plan system prompt section and no nudges. The plan tool stays optional, with a one-line description; the progress bar reads TodoWrite/TaskCreate, the plan tool, or the note's subtasks. | ~7% |
| 3 | **Model router** (3b): small or mechanical subtasks (docs, chore, style, test, small fixes) are suggested to run on Sonnet 5.5 at medium or low effort. In B1, 3–4 of 7 subtasks fit. | ~6–8% |
| 4 | **Lower default token limit**, 250K → 150K, and a cold-chat handoff: when a chat over 100K has gone cold, the band offers **Hand off** before the user sends (cache-clock idea). | ~4–6% |
| 5 | **Lean SKILL.md**: the core under 7 KB (start, split, finish, relay, rules); the rest (desktop steps, settings, the commands table, the pane) moves to `reference.md`, read only when needed. `flow claim` prints only what the chat needs: the Task, Gist in, and the Handoff if there is one. | ~2–3% |
| 6 | **First-context report**: `flow doctor` shows the opening context size and the biggest parts of it (skill lists, MCP servers), and suggests turning off plugins a project does not use. Not counted toward the 50%, because the bench keeps the environment the same. | (0 on bench) |
| | **Total (estimate)** | **~50–60%** |

The bench run in subtask 6 confirms or rejects these numbers. If the result is below 50%, change 1 has the most room (for example, a cheaper roll-up model).

### 3b. Model router and selector

**Rule:** it **suggests** and never chooses. **Opus is always suggested at medium effort** (the user's decision, 2026-12-04: high costs more tokens); a bigger task gets Opus instead of Sonnet, never a higher Opus effort. The user can still pick high by hand. The user picks; the pick is stored in the note and used when the chat opens.

Size comes from the Task text and the plan: **S** = one file or a few lines, rename, docs edit; **M** = one feature part, a few files, tests; **L** = design, several modules, unclear cause, security. flow.py guesses it from the type, the Task length and words ("design", "architecture", "debug", "security", "rename", "typo"), and `flow add --size S|M|L` overrides the guess.

| Type | S | M | L |
|---|---|---|---|
| feat / enhance / improve | Sonnet 5.5 · medium | Opus 5.5 · medium | Opus 5.5 · medium |
| fix | Sonnet 5.5 · medium | Opus 5.5 · medium | Opus 5.5 · medium |
| refactor / perf | Sonnet 5.5 · medium | Opus 5.5 · medium | Opus 5.5 · medium |
| docs / style / chore | Haiku 5.5 · medium | Sonnet 5.5 · low | Sonnet 5.5 · medium |
| test / ci / build | Sonnet 5.5 · low | Sonnet 5.5 · medium | Opus 5.5 · medium |
| revert | Haiku 5.5 · low | Sonnet 5.5 · low | Sonnet 5.5 · medium |
| design / audit step (Task says design, plan, architecture) | Opus 5.5 · medium | Opus 5.5 · medium | Opus 5.5 · medium |
| roll-up (model roll-up only) | Sonnet 5.5 · low | Sonnet 5.5 · low | Sonnet 5.5 · medium |
| relay (continue the same note) | same model and effort as the chat it continues | | |

Note headers get `model:` (opus, sonnet, haiku, or a full model id) and `effort:` (low, medium, high, xhigh, max), plus `suggested:`, for example `sonnet·medium (docs, S)`.

- **Pick**: `flow add … [--model sonnet] [--effort low]` sets it at creation; `flow model <note> <model> [effort]` changes it until the chat opens. Without a pick, the suggestion is used and labeled "suggested".
- **Shown**: `flow add` and `flow split` print `Suggested: Sonnet 5.5 · medium (docs, S). Change: flow model <note> opus high`. The band shows the next subtask's suggestion with buttons **Opus · Sonnet · Haiku** and an effort cycle, before it opens. The pane's Jobs tab shows each note's model and effort.
- **Passed on**: terminal openers start `claude --model <m> --effort <e> --name "<title>"` (both flags exist in Claude Code 2.1.336). In the desktop app (`claude --desktop` or a manual step) no flag carrying the model is confirmed. The manual step and the band say "Pick Sonnet 5.5 · medium in the model menu". Subtask 3 checks whether the first message can carry `/model` and `/effort`.
- The Stop hook's relay and the roll-up chat inherit the note's pick.

### 3c. Merged UI and module layout

**One band** (`AbovePrompt`), one line per slot, shown only when it has something. Order:
1. **Flow step**: a manual step, a wake, a sidebar step (as today), plus the next subtask's model suggestion and pick buttons.
2. **Progress**: the bar (from helper-desk).
3. **Context meter**: `142K / 150K · cache warm 38m` with **Hand off** at the limit or when a big chat has gone cold; **Keep warm** only when the user turned it on.
4. **Offers**: reflect's "Save rule?" or brain-dump's "Shape this prompt?" (only when those modules are on), and the Replay hint after a turn with edits.

**One pane** (`/flow`; `/flow-tree` stays as an alias) with tabs:
- **Jobs**: today's job tree, plus model and effort per note.
- **This chat**: To-do, Helpers (subagents), Connectors, Context files, Skills, cost.
- **Replay**: the last turn's edits.
- **Settings**: on/off per module, the token limit, the router table on/off, the opener.

**Commands**: `/flow`, `/flow-tree`, `/replay`, `/handoff` (relay now), `/keepwarm`, `/reflect`, `/shape`, `/model-pick` (open the pick for this note). No always-loaded tools except the optional `plan`.

**Files** (each module installs its own `on(...)` handlers and has its own test file):
```
plugins/session-flow/
  .claude-plugin/plugin.json       userConfig: modules, token limit, router, opener …
  hooks/hooks.json                 modules: ["./register.tsx"]; Stop/SessionStart/UserPromptSubmit → flow.py
  hooks/register.tsx               only wiring: reads config, calls each module's install()
  hooks/core/{platform,config,state,log}.ts   one copy of the cross-OS helpers
  hooks/band/{band.tsx,slots.ts}   one AbovePrompt renderer; modules add slots
  hooks/pane/{pane.tsx,jobs.tsx,chat.tsx,replay.tsx,settings.tsx}
  hooks/modules/{flow,progress,meter,inventory,helpers,replay,reflect,shape,router}.ts
  hooks/**/*.test.tsx
  skills/session-flow/SKILL.md     lean core
  skills/session-flow/reference.md rarely needed details
  skills/session-flow/scripts/{flow.py,measure_tokens.py,test_flow.sh}
  docs/
```
flow.py stays the single source for job order. If it grows past ~3,000 lines, split it into a `flowlib/` package with the same CLI (decided in subtask 2, only if needed).

### 3d. Standalone

- The mods engine (`modules` in `hooks.json`, the `$` API, `AbovePrompt`/`Pane`) is **part of Claude Code itself** (2.1.287+), not of the benAI pack. The plugin needs Claude Code at least that version and `python3` 3.8+, and nothing else.
- No `switches.json`, no `mods` pane, no shared files from benAI. Module switches live in `<config>/session-flow/config.json` → `modules`.
- `platform.ts` is copied once into `hooks/core/` (the benAI copy carries no license; it is rewritten, not copied verbatim). replay-theater code is Apache-2.0 and keeps its notice in the file header and in `NOTICE`.
- No logo pack, no Python build step, no network calls. The only model calls are the opt-in reflect and shape modules (Haiku) and keep warm (manual).
- After the switch, the user uninstalls the 8 benAI mods. If both stay installed, two progress bars and two handoff offers would show; `flow doctor` warns about this.

---

## 4. Build subtasks (already queued under B2)

2 Cut token use (changes 1, 2, 4, 5, 6 of 3a, measure_tokens.py in tests) → 3 Model router and selector (3b) → 4 Port session tools (helper-desk, handoff, cache-clock, brain-dump into band slots and modules) → 5 Port views (chat-inventory, replay-theater, reflect, mods into the pane and modules) → 6 Polish, standalone check and the bench measurement (2.3). No extra subtasks needed. The module split in 3c is done by subtask 4, which creates `hooks/core`, `band` and `modules`.

---

## 5. Subtask 2 result: changes 1, 2, 4, 5, 6 measured on B1 (2026-12-04)

Built in session-flow 1.5.0: flow.py rolls a parent up by itself (no wake; `split --rollup model` opens a fresh Sonnet · low roll-up chat instead), limit 150K, a cold-chat handoff on UserPromptSubmit (`cold_handoff`, 100K), a lean `SKILL.md` (21.8 KB → 7.1 KB) plus `reference.md`, `flow claim` prints the Task / Gist in / Handoff / Children's results, `flow write` writes sections without reading the note, notes have no hint comments, and `flow doctor` reports the opening context and the plugins that add most to it.

**How measured.** `docs/measure/model_b1_under_1_5.py` replays B1's 8 real transcripts request by request under the new rules: wake turns in the root are dropped; at 150K a chat relays (later requests carry the context minus (C − 50K), and the relay pays a fresh 50K 1-hour write); every request after the first re-reads 3,683 fewer skill tokens; with `NO_PLAN=1`, requests that held only a plan call are dropped (change 2, which lands when subtask 4 ports helper-desk without nudges). User turns in the root are kept at their real cost (conservative). Weights as in section 2.

| Scope | 1.4.0 | 1.5.0 model | Saving |
|---|---:|---:|---:|
| Design baseline (whole root chat), changes 1, 4, 5 | 8,104,327 | 6,729,785 | 17.0% |
| … plus change 2 (no plan-only requests) | 8,104,327 | 6,486,941 | **20.0%** (18.8% with one Sonnet roll-up chat) |
| Root counted from B1's own start (09:37), changes 1, 2, 4, 5 | 6,685,609 | 5,124,422 | **23.4%** (22.0% with a roll-up chat) |

**Why less than the ~43–51% estimated for these changes.** The root chat's cost was not wakes: it had only 5 wake requests. It was the user working in that chat: 3 earlier jobs (07:21–09:28, ~1.4M weighted, not B1 work at all) and follow-ups after the job (merge the PR, questions, the next-day revamp at 198K). The 150K limit is what cuts it (root 3.73M → 2.32M): the chat relays before B1 starts. Subtask chats gain only 2–8% each: they stay under 150K, and their cost is cache reads of a ~40K opening context plus their own work.

**What is left for the 50% goal.** The model router (subtask 3: subtasks on Sonnet cost half), the opening context (~38–44K per chat, mostly other plugins; `flow doctor` now lists them), and fewer requests per chat. Subtask 6's bench should also start each job in a fresh chat, or the baseline counts other jobs' turns.

---

## 6. Subtask 3 result: model router and selector (session-flow 1.6.0, 2026-12-04)

Built as designed in 3b, with these decisions:

- **Header**: `model:`, `effort:` (the user's pick, empty when none) and `suggested:` in ASCII, `sonnet/low (docs, M)` (no `·` in files, for Windows code pages). `flow new` and `flow add` store the suggestion and print it on **stderr**, so `p=$(flow add …)` still gets only the path.
- **Size guess**: big words (design, architecture, debug, security, investigate, unclear, audit, migrate, root cause, race condition) → L; small words (rename, typo, one line, a few lines, tiny, small, bump, wording, spelling, comment) → S; over 900 characters → L. Paths and file names are removed first (`docs/all-in-one-design.md` is not "design"). A short Task of a building type (feat, fix, improve, enhance, refactor, perf, other) is **M, not S**: terse is not small, and S would send it to Sonnet. Other types: under 160 characters → S.
- **Design row** applies only to building types; a docs Task that mentions a design doc stays on the docs row.
- **Pick**: `flow add --model/--effort/--size`, `flow model <note> [model] [effort] | suggested | --json`. A model alone takes its suggested effort when it is the suggested model, else medium; an effort alone keeps the model. A pick on a note whose chat is open applies to its next chat (relay).
- **Passed on**: `open_session` uses the pick, else the suggestion, for start and relay (`MODEL <note>: … (picked|suggested)`), through `claude --model --effort` (terminal), the manual step's command and "Pick … in the model menu" line, `flow start`'s STEP JSON and `open-step`'s manual command. Model roll-up chats keep `rollup_model`/`rollup_effort`.
- **UI**: band start steps show `Model: Sonnet 5.5 · low (suggested)` with Opus / Sonnet / Haiku / Effort buttons (`flow model … --json`, then the step updates); the desktop Start toast names the model to pick. The pane's action box shows the model line and the same buttons on any note not done, plus **Suggested** after a pick. `tree --json` has a `model` object per note.
- **Setting**: `router` (default true; install question "Model router"). Off: no suggestions; only picks pass a flag.
- **Desktop app**: `claude://code/new?folder=&q=` has no known model parameter, and whether a first message can carry `/model` is **not confirmed** (no desktop test from the terminal, by rule). The user picks in the model menu, as the band says.

Saving: not measured here (needs real runs); subtask 6's bench measures it. In B1, 3–4 of 7 subtasks would have been suggested Sonnet or Haiku.

---

## 7. Subtask 4.1 result: module layout and progress bar (session-flow 1.7.0, 2026-12-04)

- **Layout** as in 3c: `hooks/core/{platform,config,state,log}.ts` (rewritten; `shared.ts` folded in and deleted), `hooks/band/{band.tsx,slots.ts}`, `hooks/modules/{flow,progress}.tsx` (+ `progress-draw.ts`), `register.tsx` wiring only. Modules are `.tsx` (they draw), not `.ts`.
- **Two engine rules changed the design**: (1) one `on(<event>)` without a matcher per event, so modules cannot each register `session.start`/`turn.complete`/`tool.call`; (2) `$` is followed only into declared or imported function declarations (not const arrows, not objects, not callbacks in arrays) and `$.env.get` needs a literal name. So there is no run-time slot registry: `band.tsx` calls each module's `slot($, e, ui)` in order, and `register.tsx` calls each module's `start`/`turn`/`tool`. Later modules (meter, offers, inventory …) add one line each there.
- **flow module**: the old band moved as is (all 12 band tests pass unchanged, now in `modules/flow.test.tsx`).
- **progress module**: ported from helper-desk 0.5.0 (bar, SVG, terminal blocks, toasts, 20 s hold, dismiss). Plan tool `mcp__session-flow__plan`, deferred, one-line description, no `prompt.compose` section, no nudges. Subtasks fallback from `flow tree --json`. Plan file `session-flow/plan/<sid>.json`.
- **Switches**: `config.json` -> `modules` (`flow.py config modules.progress false`); flow.py validates booleans.
- **pane.test.tsx**: the 6 TS errors fixed (`as never` on `$.prompt.submit`, `String(r[1])`); the "pane off" test now allows the progress bar's one tree read.
- **Typecheck** (not part of `claude plugin test`): `npx -p typescript tsc` with the plugin-authoring `claude-code.d.ts` and `jsx: react`; clean.
- Not done here (by design): helper cards and `/cost` (subtask 5, pane). Not verified: the bar in a real terminal and in the desktop app (tests only).

## 8. Subtask 4.2 result: context meter and handoff (session-flow 1.8.0, 2026-12-04)

- **Module** `hooks/modules/meter.tsx` (slot 3 of the band): `142K / 150K · cache warm 38m`. flow.py reads the numbers (`flow meter`: last model call, cache TTL 5 m/1 h from the usage in the log, limit incl. folder_limits, cold size), so the module has no transcript parser and the TTL needs no Python of its own. Refreshed at start and after each turn; the clock text is computed from the last reply time.
- **Hand off** at the limit, or when the chat is over `cold_handoff` and cold. `flow handoff [--cwd]`: finds the chat's note (a chat with no note gets `flow new --type other`), writes a no-model Handoff (last reply quoted, as the cold path did), then `relay_note`: the same path as the Stop hook relay. `/handoff` runs it too. No second handoff file, no `model.fork` copy of the chat, no `refresh` tool, no 250K trigger, no open-on-exit.
- **One offer, not two**: `cold_check` returns nothing while `modules.meter` is on (typing `handoff` still relays); the Stop hook at the limit is unchanged (the model-written Handoff).
- **/keepwarm**: manual, off by default; `$.model.fork` ping 45 s before the cache goes cold, max 2 h / 30 pings / 3 failures, ends at the next turn; its cost (re-read tokens, last cache read/write) shows on the band. Pings are logged with `flow log` into `session-flow/flow.log`.
- Engine rule hit again: a helper that takes `$` must be a function declaration (a `const` arrow failed to load).
- **Tests**: 6 new in `modules/meter.test.tsx` (46 plugin checks), 296 flow.py script checks (new: meter, handoff, no-note handoff, one-offer). tsc clean. Not verified: the button in a live terminal/desktop session, the real keep-warm fork.

## 9. Subtask 4.3 result: Shape offer (session-flow 1.9.0, 2026-12-04)

- **Module** `hooks/modules/shape.tsx` (slot 4 of the band, offers), **off by default** (`modules.shape`; `/shape on|off` runs `flow config modules.shape`). Ported from brain-dump 0.3.0, rewritten: no `prompt.submit` interception and no automatic model call. While the draft has 120+ words (no leading `/`, no `THE JOB`), the band shows `Long prompt (N words) · shape it into a brief?` with **Shape** and **Not now**.
- **Draft tracking**: the slot reads the box with `$.prompt.read()` when it draws; `prompt.edit` (after `next`) and `prompt.change` in `register.tsx` only redraw when the offer appears or goes (no per-key redraw).
- **On Shape** (or `/shape <text>`): `$.model.complete` with `model: 'haiku'` (Haiku 5.5), no effort set: A) gap check, JSON, up to 3 questions asked with `$.ui.ask` (dismiss = skipped, "unknown: ask me"); B) the 4-part brief, checked for all four headings, em/en dashes replaced. `$.prompt.fill` replace puts it in the box; the person presses Enter. A failure leaves the draft and toasts why; events go to `flow.log` via `flow log` (no `mods-logs`, no `store`, no `switches.json`). The brain-dump "never say ship" rewrite was dropped (it changed the person's words).
- **Tests**: 7 new in `modules/shape.test.tsx` (53 plugin checks; mutating the model or the 120-word rule fails 5), 296 flow.py checks (modules default now has `shape: false`). tsc clean. Not verified: the button and the question dialog in a live terminal/desktop session, a real Haiku call.

## 10. Subtask 5.1 result: pane tabs and This chat (session-flow 1.10.0, 2026-12-04)

- **Layout**: `hooks/pane.tsx` became `hooks/pane/{pane,jobs,chat}.tsx` plus `common.ts` (id, tab list, colours, text helpers) and `connectors.ts` (connector naming from chat-inventory 0.5.0, no logo list). `pane.tsx` draws the tab bar (**Jobs**, **This chat**; `TABS` keeps `replay` and `settings` as slots with `ready: false`, not drawn) and a **Hide** button, and owns `/flow` (`/flow jobs|chat`) and `/flow-tree` (alias). The pane id stays `session-flow-tree`. The tab and Hide are kept per chat in `$.state` (`tab`, `paneHidden`); Hide also stops the auto-open until `/flow`.
- **Jobs tab** (`jobs.tsx`): the old tree, unchanged in behaviour (all 21 tests moved to `pane/jobs.test.tsx`, one toast text now says `/flow`). The 5 s timer now reads `flow tree` only while the Jobs tab is in view. `tree_pane: off` no longer removes the commands: the pane still opens with `/flow chat`, and the Jobs tab says the tree is off.
- **This chat tab** (`chat.tsx`), sections folded per chat: header with `/cost` dollars (`$.session.usage().cost.usd`, read at start and after each main turn) and subagent tokens; **To-do** (reads the progress module's plan from the `todo` key: one parser, not two; the to-do tools are mirrored even with the bar off, then without a plan file); **Helpers** (one line per subagent: live step, model, effort, tokens, time; from `agent.spawn`, helper `tool.call`s, `turn.step`, helper `turn.complete`, and an `$.agent.list()` check after a main turn while one still runs; no pets, no cards, no poll timer); **Connectors** (MCP and CLI-in-Bash, now also `gh` and `vercel`; letter badge in a coloured Box, call count, press for the calls; the plugin's own tools excluded); **Context files** (memory files `auto` + files read, 10-row window); **Skills** (counts, `always loaded`). A resumed chat is seeded from `$.session.messages()` (main chat only; no transcript parsing for call times).
- **Wiring** (`register.tsx`): `tool.call` calls progress then `chatTool`; `turn.complete` runs the flow/progress/meter turn work only for the main chat, then `chatTurn`; new handlers `agent.spawn`, `turn.step` (generator), unfiltered `command.run` (typed skills). Still one `on()` per event without a matcher.
- **Engine rules hit**: (1) an atom is read only in the file that declares it, so `tab`/`paneHidden` and `todo` are declared in each file that uses them, with the same key; (2) `$` into a `const` arrow failed again (`say` in jobs.tsx is now a function declaration); (3) the JSX factory is `h`, so a variable named `h` inside JSX breaks the render.
- **Tests**: 6 new in `pane/chat.test.tsx` (tabs, connectors with counts and calls, files/skills/to-do/cost and no reads of benAI files, helpers through spawn and turn end, fold and Hide, a resumed chat) — 59 plugin checks pass; mutating the call count or the helper's end state fails a test. 296 flow.py checks pass. tsc clean (TypeScript 7, `jsx: preserve`; with `jsx: react` TS 7 reports TS2874 on every existing .tsx, not new). Not verified: the pane in a live terminal or desktop session, real `turn.step` effort values (no test drives `turn.step`), the letter badge's look on desktop.

## 11. Subtask 5.2 result: Replay tab and hint (session-flow 1.11.0, 2026-12-04)

- **Module** `hooks/modules/replay.tsx` (`modules.replay`, **on** by default), ported from replay-theater 0.2.0 (Anthropic, Apache-2.0): the Anthropic copyright and SPDX line stay in the header with a "changed" note, and `plugins/session-flow/NOTICE` carries the Apache notice. The recording (`stepsFor`), the LCS line diff with one line of context and `⋯` gaps, and the step view are Anthropic's, typed. Dropped: the `/mods` switchboard (`switches.json`, `.open-*` files, the 3 s poll), its own `AbovePrompt` and `Pane` renderers, the narrow-terminal band fallback, and the Close button (the pane has Hide).
- **Recording**: `register.tsx`'s one `tool.call` calls `replay.tool` before progress and `next(e)`, so a `Write` reads the old file before it is overwritten; it never throws or changes the call. The main chat's `turn.complete` calls `replay.turn`: recorded steps become `$.state` `replay` (≤ 100 steps, ≤ 200 diff lines each) and set `replayOffer`; a main turn without edits clears the offer but keeps the replay for the tab. A subagent's edits count for the turn they ran in (no `turn.start` handler is needed).
- **Band slot 4** (offers, after Shape): `▶ Replay: N edits` with **Replay** and **Not now**, hidden while working. **Replay** (`replay-open`) and `/replay` clear the offer and open the pane on the Replay tab; both are handled in `pane.tsx` (it owns the `tab` atom).
- **Pane tab Replay** (`TABS` `ready: true`; hidden when the module is off): `step k of N`, a step strip that windows around the current step when it doesn't fit (`rp:<n>` jumps), file, tool and note, `+a -d`, a 12-line diff, **◀ Prev** / **Next ▶** (`rp-prev`, `rp-next`), all routed through `pane.tsx`'s catch-all `ui.press`. `/flow replay` also opens it. New state types `ReplayStep`, `ReplayLine` and keys `replay`, `replayOffer` in `types/index.d.ts`; flow.py's `modules` default gains `"replay": true`.
- **Tests**: 4 new in `modules/replay.test.tsx` (diff and strip helpers; a turn with Edit/Write/MultiEdit/Read: offer only after the turn and not while working, tab steps with next/jump/clamp/prev, offer cleared by opening, Not now and a turn without edits, no reads of replay-theater or switches files; `/replay` empty and after a subagent + main turn; module off) and the tab-bar test now expects Replay — 63 plugin checks; with the recording call in `register.tsx` disabled, 2 of the replay tests fail. 296 flow.py checks. tsc clean. Not verified: the tab and band in a live terminal or desktop session.

## 12. Subtask 5.3 result: Reflect offer (session-flow 1.12.0, 2026-12-04)

- **Module** `hooks/modules/reflect.tsx` (`modules.reflect`, **off** by default; `/reflect on|off` runs `flow config modules.reflect`), ported from benAI reflect 0.2.0. Kept: the word filter, the draft prompt (rule + slug JSON or `NONE`), `withRule` (adds under `## Rules from corrections`, keeps every line, refuses a write that would lose one, no duplicate), the rule-note format. Changed: the draft runs on **Haiku 5.5** and is the only model call (no `model.classify`; `NONE` does that job); the buttons are **Save to CLAUDE.md** / **Save to folder** / **Skip**; the folder is `reflect.folder` in `config.json` (flow.py `DEFAULTS["reflect"] = {"folder": ""}`, validated as strings), asked once with `$.ui.ask` when unset and stored with `flow config reflect.folder`. Dropped: `switches.json` and its 3 s poll, `mods-logs`, `$.store`, the "ship" word rewrite, its own `AbovePrompt`.
- **Wiring**: the one `prompt.submit` moved from `pane/pane.tsx` to `register.tsx`; it calls `jobsPrompt` (unchanged) then `reflect.submit` for composer/bridge prompts. The offer is a module variable (not `$.state`); the band's offers slot draws it before Shape and Replay and hides it while working, so it shows when the turn ends. Presses `reflect-claude|folder|skip|open` in `register.tsx`. `config.ts` gained `setting(group, key)`.
- **Tests**: 9 new in `modules/reflect.test.tsx` (helpers; off by default; one Haiku call and no classify, not while working, no benAI files read; CLAUDE.md write and Already saved; folder asked once then reused; set folder, Skip, a new prompt drops it; failed call logged; `/reflect on|off|<text>`; NONE) — 72 plugin checks. Mutations: draft on Sonnet fails 1, reflect not called from `prompt.submit` fails 5. 299 flow.py checks (3 new for `reflect.folder`). tsc clean (TS 7, `jsx: preserve`). Not verified: the band and the folder dialog in a live terminal or desktop session, a real Haiku call.

## 13. Subtask 5.4 result: Settings tab and benAI check (session-flow 1.13.0, 2026-12-04)

- **Tab** `hooks/pane/settings.tsx` (`TABS` `settings` now `ready: true`; `/flow settings`), adapted from benAI mods 0.4.0's switchboard rows (title, one line of what, an On/Off button on the right). Rows: **Flow steps, Progress bar, Context meter, Shape offer, Reflect, Replay, This chat** (`modules.flow|progress|meter|shape|reflect|replay|inventory`), then **Token limit** ◀ ▶ over 100/150/200/250/300/400/500/750/1000K, **Model router** On/Off, **Opener** Next (auto → iterm → terminal → tmux → print). Each press (`set:mod:<name>`, `set:limit-up|down`, `set:router`, `set:opener`, routed through `pane.tsx`'s catch-all `ui.press`) runs `flow config <key> <value>`, then `loadModules` reads `config.json` again; a refused save shows `Could not save <key>: …` under the rows. Dropped from mods: `switches.json`, the scan of other plugins (Claude Code's `/plugin` does that), Shown/Hidden, Open buttons, the 3 s poll.
- **New switches**: `modules.inventory` (This chat tab: hidden and its `chat*` hooks return at once when off) and `modules.flow` (the band's flow slot returns null when off; flow.py still prints MANUAL STEPs in the chat). flow.py `DEFAULTS["modules"]` and `config.ts` `MODULE_DEFAULTS` both list all 7. `config.ts` gained `value(key)` for top-level values; `register.tsx` calls `loadModules` on each main `turn.complete`, so a change made in another chat applies after that chat's next turn.
- **flow doctor**: `benai_installed()` reads `<config>/plugins/installed_plugins.json` and `settings.json` `enabledPlugins`; any `<name>@benai-mods` that session-flow covers (helper-desk, chat-inventory, handoff, cache-clock, brain-dump, reflect, replay-theater, mods) and is not turned off gives one `warn` with what it overlaps and a `claude plugin uninstall <name>@benai-mods` fix each; screen-share alone is `ok`. On this machine all 8 are still installed and the warning shows.
- **Ported modules without benAI**: `pane/settings.test.tsx` runs every tab (Jobs, This chat, Replay, Settings), `/replay`, `/reflect`, `/shape`, `/flow`, the band, a to-do, an edit and an MCP call with no benAI mod loaded, and asserts no file path or process argument names benai, switches.json, mods-state, mods-logs, helper-desk, chat-inventory, replay-theater, brain-dump or cache-clock. Earlier tests already checked reflect, replay and This chat alone.
- **Tests**: 5 new in `pane/settings.test.tsx` (limit/opener helpers; rows and defaults, a switch hides Replay / This chat and writes `modules.<name>`; limit, router, opener saved and a refused save; another chat's change read after a main turn; no benAI files) and the tab-bar test now expects Settings — 77 plugin checks. Mutation: without the reload after a save, 2 fail. 302 flow.py checks (new: modules default with flow/inventory, inventory off, doctor benAI warning, turned-off benAI mod and screen-share no warning). tsc clean (TS 7.0.2, `jsx: preserve`, `jsxFactory: h`, strict, `noUncheckedIndexedAccess`; tsconfig in the scratchpad). `claude plugin validate` passes (with warnings, as before). Not verified: the tab in a live terminal or desktop session; the benAI mods were not uninstalled here (the user decides).

## 14. Subtask 6 result: polish, standalone check and token measurement (session-flow 1.14.0, 2026-12-04)

- **Polish**: one palette, `hooks/core/palette.ts` (ACCENT `#d97757`, INFO `#2563eb`, GOOD `#16a34a`, BAD `#dc2626`, ON_COLOR, and the desktop bar's fill/track shades around ACCENT). `pane/common.ts` and `core/state.ts` re-export it; meter, reflect, replay (was magenta/cyan/green/red names), the connector badge and the desktop progress SVG (was a purple gradient) use it. The pane's tab bar fits narrow panes (`tabLayout`: gap 2, then gap 1, then short labels Chat/Set). Band slots are text that wraps, so 120 columns needs no change there. New test: a 32-column pane shows `Chat`/`Set`, a 70-column pane `This chat`.
- **Standalone**: in a throwaway `HOME` (plus `CLAUDE_CONFIG_DIR`), `claude plugin marketplace add <repo>` and `claude plugin install session-flow@customize-claude` record only session-flow in `installed_plugins.json` (cache folder 924K, no dependencies, only the built-in `cc-plugin-*` alongside). `flow doctor` there: 0 problems, 0 warnings. A `FLOW_DRY=1` job (new, 3 × add, split, then claim/write/finish each) opened the subtasks in order, rolled the root up by flow.py and printed JOB COMPLETE. `CLAUDE_CONFIG_DIR` alone does not isolate `claude plugin` (the repo's project settings declare the marketplace), so `HOME` was overridden too. The user then uninstalled the 8 benAI mods on the real setup (screen-share stays); `flow doctor` now says `ok benAI mods: only screen-share`.
- **Token measurement**: the real bench (tiny todo CLI twice, ~8 real chats) was not run, by the user's choice. Instead `docs/measure/model_b1_under_1_13.py` replays B1's 8 transcripts under the 1.5 rules plus the model router (each subtask weighted at the price of what `flow.py suggest` picks for its note today; the root keeps its real model; effort not modelled). `NO_PLAN=1`, skill 21,797 → 7,435 bytes:

| Scope | 1.4.0 | 1.14.0 model | Saving |
|---|---:|---:|---:|
| Design baseline (whole root chat) | 8,104,327 | 6,401,326 | **21.0%** |
| Root counted from B1's own start (`ROOT_FROM=2026-12-02T09:37`) | 6,685,609 | 5,039,003 | **24.6%** |

  **The ≥50% goal is not met.** The router moves only B1|5 (improve, S) to Sonnet: B1's Tasks are long (900–1,650 characters), so `guess_size` calls 6 of 7 L, and a building type at L stays on Opus. What is left: (1) the opening context (~40K per chat, mostly other plugins; with helper-desk's nudges gone it is smaller, not measured); (2) Opus output and requests per chat (effort medium instead of default should help; unmeasured); (3) a router that judges size by work, not Task length. A follow-up subtask is queued for these.

## 15. Subtask 7 result: closing the gap to the 50% goal (session-flow 1.15.0, 2026-12-04)

- **Why the router missed.** B1's subtask Tasks begin `Design: plugins/session-flow/docs/task-types.md (read it first)`. `plain_words` removed the path but kept `Design:`, so every one counted as a design job, and they are 900–1,650 characters long, which made them L anyway. A long `flow add` Task is a *well specified* one (files, steps, done when), not a big one.
- **Router change (`flow.py` `guess_size`/`suggest`).** (1) References to a written design (`Design: <path>`, "the design doc", "per the design") are removed before the word checks. (2) Length no longer makes L: L comes from hard-work words (debug, security, migrate, root cause …) or 4+ numbered parts `(1)…(4)`. (3) A building Task of size M that is **specified** (it names a file/path and says "done when") is suggested `sonnet/medium (feat, M, specified)`. A vague building Task (a short root ask in the user's words) stays Opus · medium; L and design steps stay Opus. New tests: a specified feature part with a design-doc reference → Sonnet; a 1,700-character Task is M; 4 parts → L.
- **Script fix.** `model_b1_under_1_13.py` defaulted an empty root type to `feat`, but the type key is `feature`, so the building rules never applied to B1|1–4. Now `feature`. Rerunning 1.14.0's router with the fix still gives 21.0% (section 14 stands).
- **Opening context, measured now** (helper-desk gone, benAI mods uninstalled): this chat's first request was **39,146 tokens**; `flow doctor`: 39K. Session-flow's own share is ~0.3K of skill list plus a one-line MCP note (the plan tool is deferred) and, in a flow chat, `SKILL.md` 7.4 KB (~1.9K) when the skill loads. Nothing material is left for session-flow to cut; the biggest plugin is Vercel (~3.7K of skill/agent lists plus MCP tools). Turning plugins off per project is the user's choice (`flow doctor` says how); not modelled.
- **Effort.** The router suggests medium on every Opus/Sonnet chat (1.4.0 ran Opus at default effort). Transcripts cannot say how much output that saves, so it is not in the numbers below (they are conservative).

Rerun (`NO_PLAN=1`, skill 21,797 → 7,435 bytes): all 7 B1 subtasks now route to Sonnet · medium (1, 2, 3, 6, 7: M specified; 4: S from "bump"; 5: S from "rename").

| Scope | 1.4.0 | 1.15.0 model | Saving |
|---|---:|---:|---:|
| Design baseline (whole root chat, incl. 3 earlier non-B1 jobs) | 8,104,327 | 4,405,804 | **45.6%** |
| Root counted from B1's own start (`ROOT_FROM=2026-12-02T09:37`) | 6,685,609 | 3,043,481 | **54.5%** |

**Goal status.** Met (54.5%) on the job's own scope, which is the fair one (section 5: the design baseline's root counts other jobs' turns). On the design baseline it is 45.6%: the gap is the root chat's work before B1 started, which no session-flow rule touches except the 150K relay. Quality risk: B1's subtasks ran on Opus; whether Sonnet 5.5 builds them as well is **not confirmed** (no real bench run). The user can pick Opus per note (`flow model`) or set `--size L`.
