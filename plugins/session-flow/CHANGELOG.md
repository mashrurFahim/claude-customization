# Changelog

Details, decisions and measurements for each version: [docs/all-in-one-design.md](docs/all-in-one-design.md).

## 1.18.0 (2026-12-05)
- Pane looks less cramped. The tab bar draws the active tab as a filled pill, the others 2 columns apart, Hide as a small ✕, and a thin rule under the bar.
- Task tab: the job sits in a rounded header card (name, status, chat name, progress). Its subtasks get a blank connector row between them and show the short task code and name (`A1.2  Write docs`); this chat's own row is bold, with its to-do list set in under it.
- Chat details: a blank row under its header and between its folding sections.

## 1.17.0 (2026-12-05)
- Task codes use dots, not bars: `feat[A1.2.1]` instead of `feat[A1|2|1]`, in chat names, notes, flow.py output, the band and the pane. Codes are worked out from the note folders, so older notes show with dots too.
- Subtasks nest at most 3 levels below a job (1, 1.1, 1.1.1): `flow add` on a third-level note refuses (do that work in its chat as to-do items), and `flow tree` / the pane draw no deeper.
- Split less: SKILL.md now says to split only when a part would not fit in one session within the token limit, never into granular steps, and not when unsure.

## 1.16.0 (2026-12-05)
- Pane: a new **Task** tab, shown first, with only the job this chat belongs to (a subtask chat shows the job it is under): the job's name and status, its subtasks, and this chat's to-do list right under this chat's row, foldable, done steps struck through and the current one bold.
- The **This chat** tab is gone: its to-do list moved into Task, and its other sections (helpers, connectors, files, skills, cost) sit below the job as **Chat details**, folded until pressed. `/flow chat` opens Task.
- The old Jobs tab is now **All jobs** (`/flow jobs`), unchanged. The `modules.inventory` switch is labelled Chat details.

## 1.15.0 (2026-12-04)
- Model router judges size by the work, not the Task's length: a long Task is a well specified one. `Design: <path>` and "the design doc" no longer make a step a design job; 4+ numbered parts or hard-work words make it L.
- A specified building Task of size M (files named, "done when") is suggested Sonnet · medium.
- Token measurement: B1 replayed under 1.15 rules costs 54.5% less than 1.4.0 counting the root from B1's own start (45.6% counting the root's earlier, unrelated jobs too); see the design doc, section 15.

## 1.14.0 (2026-12-04)
- One colour palette (`hooks/core/palette.ts`) for the band, pane, picker and the desktop progress bar (the bar's purple and Replay's terminal colours now match the rest).
- The pane's tab bar fits a narrow pane: tighter spacing, then short labels (Jobs, Chat, Replay, Set).
- Standalone check: installed alone in a clean setup it brings only its own folder; `flow doctor` is clean and a dry job runs end to end without any benAI mod.
- Token measurement: B1's transcripts replayed under 1.14 rules cost 21.0% less than 1.4.0 (24.6% counting the root from B1's own start); the 50% goal is not met yet (see the design doc, section 14).
- New `docs/measure/model_b1_under_1_13.py` (adds the model router to the 1.5 model).

## 1.13.0
- Settings tab in the pane (module switches, token limit, model router, opener); `modules.flow` and `modules.inventory` switches; `flow doctor` warns about benAI mods session-flow covers.

## 1.12.0
- Reflect offer (off by default): a correction becomes a rule saved to CLAUDE.md or a folder, drafted on Haiku.

## 1.11.0
- Replay tab and band offer: the last turn's file edits, one diff at a time (ported from replay-theater, Apache-2.0, see NOTICE).

## 1.10.0
- Pane tabs: Jobs and This chat (to-do, helpers, connectors, context files, skills, cost).

## 1.9.0
- Shape offer (off by default): a long prompt becomes a 4-part brief on Haiku.

## 1.8.0
- Context meter with cache timer, Hand off button, `/handoff`, manual `/keepwarm`.

## 1.7.0
- Module layout (`hooks/core`, `band`, `modules`) and the progress bar with the deferred `plan` tool (no nudges).

## 1.6.0
- Model router: a suggested model and effort per job and subtask; pick another in the band or pane.

## 1.5.0
- Token cuts: parents roll up without waking, 150K limit, cold-chat handoff, lean SKILL.md plus reference.md, `flow claim` and `flow write`.

## 1.4.0
- Task codes in chat names and the full Git type set.
