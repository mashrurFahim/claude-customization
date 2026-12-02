# ui-pipeline

**Build or redesign an app's interface in one ordered, low-token run, from brief to browser-checked pages.**

## What it is
A Claude Code skill that runs six design skills in a fixed order: `ui-ux-pro-max`, `frontend-design`, `impeccable`, `baseline-ui`, `web-design-guidelines` and `webapp-testing`. It works from one design system file, `DESIGN.md`, so the result is consistent and nothing gets redesigned twice.

## Who it's for
Anyone building a new app or website, or overhauling an existing UI, who wants a distinctive result rather than a template look. It's not for small UI edits.

## What it does
1. **Brief check:** fills in the app, audience, feel, pages, stack, data and brand from your request and the project, asks only for what's missing, and asks you to pick the **depth** (Quick, Standard or Full).
2. **Design system:** writes `DESIGN.md` (style, colours, fonts, spacing, components, anti-patterns), or reuses a saved brand system.
3. **Plan and build:** builds every page with the system applied once, using realistic sample data and responsive layouts.
4. **Critique and polish** with `impeccable`.
5. **Rules review** on Sonnet: `baseline-ui` and `web-design-guidelines` as one combined list, fixed in order of severity.
6. **Browser check:** `scripts/ui_check.py` checks every page at phone and desktop widths for sideways scrolling, overflow, overlaps, dead controls and JavaScript errors, and takes screenshots of failing pages only.
7. **Confirm and report.** Progress is saved in `.claude/ui-pipeline/progress.md`, so a new session can resume.

```mermaid
flowchart LR
    B([Brief check<br/>app · audience · feel · pages · depth]) --> S1[1 Design system<br/>DESIGN.md]
    S1 --> S2[2 Plan and build<br/>system applied once]
    S2 --> S3[3 Critique and polish<br/>impeccable]
    S3 --> S4[4 Rules review<br/>baseline-ui + web guidelines · Sonnet]
    S4 --> S5[5 Browser check<br/>ui_check.py at 390px and 1440px]
    S5 --> S6([6 Confirm and report])
```

## Benefits
- **One design system, applied once:** no "build plain, then restyle" waste.
- **Token rules at every stage:**
  - load only what a stage needs
  - a cheaper model for checking
  - only touch what changed since the last stage
  - at most 2 fix rounds per stage
  - a script check before screenshots
- **A real browser check** at phone and desktop sizes before it calls the work done.
- **Resumable:** the progress file means no stage is redone.

## How to use
"Build me a habit-tracker web app", "redesign this app's UI", or `/ui-pipeline`.

## Configuration
Optional **Skill setup** in `~/.claude/CLAUDE.md`:
- **Design systems folder** (default `~/.claude/design-systems`)
- **Playwright Python** (default `~/.claude/venvs/playwright/bin/python`)

## Dependencies
- the skills or plugins `ui-ux-pro-max`, `frontend-design`, `impeccable`, `baseline-ui`, `web-design-guidelines` and `webapp-testing`
- Python with Playwright and Chromium (setup commands in the [README](../../README.md#requirements))

A missing stage skill is skipped and logged.

## Edge cases and limits
- **Impeccable's hooks are paused while building** and must be turned back on. The skill never ends a run with them paused.
- **The local server must be reachable** for the browser check. If it isn't, for example in a sandbox, it asks you to run the check yourself.
- **Existing apps** keep every feature, page and piece of sample data. Only the design changes.

## Tested
In use. Not re-tested since the setup paths were made generic.
