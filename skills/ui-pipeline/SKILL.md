---
name: ui-pipeline
description: Build or redesign an app interface through one ordered, token-lean pipeline that turns a rough request into a clear brief, then uses ui-ux-pro-max, frontend-design, impeccable, baseline-ui, web-design-guidelines and webapp-testing in order. Use only when the user asks to build a new app or website, redesign or overhaul an existing app's UI, or says /ui-pipeline. Not for small UI edits.
---

# UI pipeline

One ordered run from brief to tested interface. Every rule here exists to get the same result for fewer tokens.

## Token rules (apply at every stage)

- **One source of truth.** The design system lives in `DESIGN.md` in the project root. Later stages read that file, never re-derive it, and never re-read a skill's full catalogue once the system exists.
- **Reuse a brand system.** Brand systems live in `<design systems folder>/<brand>/DESIGN.md`. If the app belongs to one, start from it instead of generating a new one.
- **Build once.** For a new app, apply the design system while building. Never build a plain version and redesign it afterwards.
- **Load only what the stage needs.** Use a skill's search or one sub-command, not its whole reference. ui-ux-pro-max: query only this product type and the stack in use.
- **Cheaper model for checking.** Stage 4 runs in one subagent with `model: sonnet`. Design and building stay on the main model.
- **Touch only what changed.** After the first full pass, later stages review and fix only the pages or components changed since the last stage.
- **Bounded fixing.** At most 2 fix-and-recheck rounds per stage. If something still fails, log it under Open in the progress file and move on.
- **Script before screenshots.** Use `scripts/ui_check.py` for layout checks; look at screenshots only where it reports a problem, plus one confirming set at the end.
- **Quiet hooks while building.** Impeccable's automatic hooks are paused during stage 2 and back on before stage 3 (see below).
- **Short outputs.** Issue lists are one line each (`page: issue (severity)`). No long reports in the chat.
- **Resume, don't redo.** Keep progress in `.claude/ui-pipeline/progress.md`. A new session reads it and starts at the next unfinished stage.

## 0. Brief check

Turn the request into the brief in [template.md](template.md): app, audience, feel, pages and features, stack, data, brand. Fill in what the request and the project already say (read `package.json` and any `DESIGN.md` first, and list the design systems folder). Ask the user only for what is missing, in one message, then show the brief in about 10 lines and wait for a yes.

Also ask, in the same message, which **depth** to run (default **Standard**):

| Depth | Stages | Use for |
|---|---|---|
| Quick | 1, 2, 6 | Prototypes and internal tools |
| Standard | 1 to 6, with 4 limited to high-severity issues | Most apps |
| Full | 1 to 6, every severity | Launches and client work |

**Existing app:** skip building in stage 2; redesign in place and keep every feature, page and piece of sample data exactly as it is.

## Stages

1. **Design system (ui-ux-pro-max).**
   - **Brand system exists:** copy it to the project's `DESIGN.md` and add only what this product needs (chart colours, product-specific anti-patterns). Skip generating a new one.
   - **Otherwise:** write `DESIGN.md`: UI style, 4 to 6 named colours with hex codes, heading and body fonts, a highly readable font for numbers and small text, spacing scale, button and card styles, chart colours, and anti-patterns to avoid for this type of product.
   - If a `DESIGN.md` already exists, update it instead of starting over.
   - **New brand:** offer, in one line, to save it as `<design systems folder>/<brand>/DESIGN.md` for future apps. Save it only on a yes.
2. **Plan and build (frontend-design).** First pause impeccable's hooks for this project: run `/impeccable hooks off` and write `Impeccable hooks: paused` in the progress file. Write a short design plan inside `DESIGN.md` (layout concept, page structure), check it against the brief, and replace anything that reads as a generic default. Build every page with the system applied, using realistic sample data and responsive layouts. For an existing app, apply the plan to every page instead.
3. **Critique and polish (impeccable).** Turn the hooks back on first (`/impeccable hooks on`, then update the progress file). Run `/impeccable critique` once across the app and keep the scored summary short. Fix the top problems with the matching sub-command only (for example `typeset`, `layout`), then `/impeccable polish` once.
4. **Rules and guidelines (baseline-ui and web-design-guidelines, one Sonnet subagent).** Start one subagent with `model: sonnet`. Give it the `DESIGN.md` path, the page and component list (only changed ones after the first pass), the depth, and these instructions: use baseline-ui and web-design-guidelines as one review, return one combined list grouped by page with high, medium or low severity and duplicates merged, fix in order of severity as far as the depth allows without changing the visual style, recheck only what was fixed, and return the list of what changed in at most 15 lines. Confirm no high-severity issues remain.
5. **Browser check (webapp-testing + `ui_check.py`).** Start the app locally (webapp-testing's `scripts/with_server.py` can start and stop the server). Run:
   `<playwright python> <this skill's folder>/scripts/ui_check.py <base-url> <path> [<path> ...] --shots .claude/ui-pipeline/shots`
   It checks every page at 390px and 1440px for sideways scrolling, elements off screen, text overflowing its box, overlapping controls, controls that can't be clicked or don't respond, and JavaScript errors. It prints one line per problem and screenshots only the failing pages. Look only at those screenshots, fix, and rerun for the failing pages.
6. **Confirm and report.** Run `ui_check.py` once more with `--all-shots` for the final set, then write the result to the progress file. Give the user a short end note: what was built, the depth used, the `DESIGN.md` path, where the screenshots are, and anything still open.

Stop rules: never declare completion at a mockup or partial prototype, and never finish while a stage in the chosen depth is unfinished, unless it is logged under Open. **Never end a run with impeccable's hooks still paused:** if the run stops early, turn them back on first. On resume, if the progress file says `paused`, turn them on unless the next stage is 2.

## Progress file

`.claude/ui-pipeline/progress.md`, updated at the end of every stage:

```markdown
# UI pipeline: <app>
Depth: <Quick | Standard | Full> · Brand: <name or none> · Brief confirmed: <date>
Impeccable hooks: <on | paused>
- [x] 1 Design system: DESIGN.md
- [ ] 2 Plan and build
...
## Open
- <issue that survived 2 rounds, and where>
```

## Setup notes

- Playwright and Chromium live in the Playwright venv (see Local setup). Always use that Python for `ui_check.py` and for webapp-testing scripts. If it is missing, tell the user how to create it: `python3 -m venv <venv> && <venv>/bin/pip install playwright && <venv>/bin/playwright install chromium`.
- If the local server can't be reached (for example from a sandboxed session), say so and ask the user to run the check from their terminal rather than skipping stage 5.

## Local setup
Read the "Skill setup" section of the user's CLAUDE.md, if there is one. Otherwise use these defaults:
- **Design systems folder:** `~/.claude/design-systems` (one `<brand>/DESIGN.md` per brand)
- **Playwright Python:** `~/.claude/venvs/playwright/bin/python`
- `ui_check.py` is in this skill's own `scripts/` folder.

If one of the skills this pipeline uses (ui-ux-pro-max, frontend-design, impeccable, baseline-ui, web-design-guidelines, webapp-testing) isn't installed, skip that stage, say so in one line, and log it under Open.
