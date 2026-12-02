# session-flow-buttons

> **Replaced by the [session-flow plugin](../../plugins/session-flow).** It has this band (portable, with no `pbcopy`, `uuidgen` or iTerm2-only launcher), the session-flow skill and its Stop hook in one install:
> ```
> /plugin install session-flow@claude-customization
> ```
> Then uninstall this one (`/plugin uninstall session-flow-buttons@claude-customization`) so the band is not shown twice. This plugin stays in the marketplace for existing installs and gets no more changes.

A Claude Code mod for the [session-flow](../../docs/session-flow.md) skill.

When `flow.py` can't do a step by itself (in the desktop app, or when iTerm2 can't open a tab), it saves the step in `~/.claude/session-flow/pending/<session id>.json`. This mod shows each saved step as a band above the prompt:

- **Start next session:** in the desktop app, opens a new chat in the right folder with its first message filled in (press Return to send it). In the terminal, opens it in a new iTerm2 tab.
- **Wake parent:** sent to the parent chat right away through `$.session.send`, with no button needed. The button and **Copy message** appear only if that fails.
- **Delete reminder:** a finished chat says its result is saved in its note and it can be deleted. Mods can't delete a desktop chat, so **Done** only closes the reminder.

## Install
```
/plugin marketplace add mashrurFahim/claude-customization
/plugin install session-flow-buttons@claude-customization
```
macOS only for now (`open`, `pbcopy`, iTerm2).
