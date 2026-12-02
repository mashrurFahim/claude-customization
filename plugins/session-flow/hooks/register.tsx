import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { FlowStep } from '../types'
import { copy as copyText, flow as runFlow, flowContext, lastLines, openUrl } from './shared'
import type { FlowCtx } from './shared'
import { registerPane, startPane } from './pane'

// The session-flow band. flow.py leaves a step it could not do by itself in
// <config dir>/session-flow/pending/<this session id>.json: start the next session,
// wake the parent, or delete this finished chat. The band turns each into a button.
// - A sidebar step (desktop app only): a plugin can't make sidebar sections or nest chats,
//   so flow.py leaves the one manual step ("Make a sidebar section ... and move this chat
//   into it", or "nest this chat under ...") and the band shows it with Copy name and Done.
//   The band never writes the desktop app's own storage.
// - A wake is tried at once through $.session.send; the button is there if that fails.
// - In a terminal, Start and Wake run `flow.py open-step <id>`, so the openers (iTerm2,
//   Terminal.app, tmux, print) live in flow.py alone.
// - In the desktop app, Start opens claude://code/new?folder=&q= (a new chat, first
//   message filled in).
// - Copy uses the engine's clipboard ($.ui.copy), which works on any platform.
// At session start the plugin's install answers (userConfig) go into config.json
// through `flow.py apply-userconfig`, which keeps hand edits.

const steps = atom({ plugin: 'session-flow', key: 'steps' } as const, [] as FlowStep[])

const ACCENT = '#d97757'
const POLL_MS = 2000

let ctx: FlowCtx = { sid: '', claudeDir: '', flowPy: '', python: '' }
let lastRaw = ''
let surface = 'terminal'
const tried = new Set<string>()

const pendingFile = () => `${ctx.claudeDir}/session-flow/pending/${ctx.sid}.json`

async function applyOptions($: EngineInterface, options: PluginOptions) {
  const r = await flow($, ['apply-userconfig', JSON.stringify(options)])
  const set = r.stdout.split('\n').filter(l => l.startsWith('SET ')).length
  if (r.exitCode !== 0) $.ui.log(`session-flow: settings not applied: ${r.stderr.trim()}`)
  else if (set) $.ui.log(`session-flow: ${set} setting(s) written to config.json`)
}

async function load($: EngineInterface) {
  if (!ctx.sid) return
  const f = pendingFile()
  if (!(await $.fs.exists(f).catch(() => false))) {
    if (lastRaw) {
      lastRaw = ''
      await update($, steps, () => [])
    }
    return
  }
  const raw = String(await $.fs.read(f))
  if (raw === lastRaw) return
  lastRaw = raw
  let list: FlowStep[] = []
  try {
    list = ((JSON.parse(raw) as { steps?: FlowStep[] }).steps ?? []).filter(s => s && s.id && s.kind)
  } catch {
    return
  }
  await update($, steps, () => list)
  for (const s of list) {
    if (s.kind === 'wake' && !s.done && !tried.has(s.id)) {
      tried.add(s.id)
      void wake($, s, true).catch(() => undefined)
    }
  }
}

// Read the file again before writing, so a step flow.py just added is never lost.
async function patch($: EngineInterface, id: string, change: Partial<FlowStep>) {
  lastRaw = ''
  await load($).catch(() => undefined)
  const list = (await read($, steps)).map(s => (s.id === id ? { ...s, ...change } : s))
  await update($, steps, () => list)
  const text = JSON.stringify({ steps: list }, null, 1)
  lastRaw = text
  await $.fs.write(pendingFile(), text)
}

const flow = ($: EngineInterface, args: string[]) => runFlow($, ctx, args)
const copy = ($: EngineInterface, text: string) => copyText($, text, surface)

async function start($: EngineInterface, s: FlowStep) {
  if (!s.prompt || !s.folder) return
  if (surface !== 'terminal') {
    const url = `claude://code/new?folder=${encodeURIComponent(s.folder)}&q=${encodeURIComponent(s.prompt)}`
    if (await openUrl($, url)) {
      await patch($, s.id, { done: true, status: 'opened' })
      $.ui.toast(`New chat for ${s.title} is open with its first message filled in. Press Return there.`)
      return
    }
    const copied = await copy($, s.prompt)
    await patch($, s.id, {
      status: `The new chat did not open.${copied ? ' Its first message is copied: start a chat in the folder and paste it.' : ''}`,
    })
    return
  }
  const r = await flow($, ['open-step', s.id, '--session', ctx.sid])
  if (r.exitCode === 0) {
    lastRaw = ''
    await load($).catch(() => undefined)
    $.ui.toast(lastLines(r.stdout, 1) || `Started ${s.title}.`)
    return
  }
  const copied = await copy($, s.prompt)
  const why = r.exitCode === 3 ? lastLines(r.stdout) : lastLines(r.stderr) || 'Could not open a tab.'
  await patch($, s.id, { status: `${why}${copied ? ' (First message copied.)' : ''}` })
}

async function wake($: EngineInterface, s: FlowStep, auto: boolean) {
  if (!s.session || !s.prompt) {
    await patch($, s.id, { status: 'No parent session is recorded: open the parent chat and paste the message.' })
    return
  }
  const r = await $.session
    .send({ to: { sessionId: s.session }, text: s.prompt })
    .catch(err => ({ isDelivered: false as const, reason: String(err) }))
  if (r.isDelivered) {
    await patch($, s.id, { done: true, status: 'woken' })
    $.ui.toast(`Woke ${s.title}: it rolls up its subtasks now.`)
    return
  }
  // In a terminal, a pressed Wake also tries flow.py (type into its tab, or resume it).
  if (!auto && surface === 'terminal') {
    const f = await flow($, ['open-step', s.id, '--session', ctx.sid])
    if (f.exitCode === 0) {
      lastRaw = ''
      await load($).catch(() => undefined)
      $.ui.toast(lastLines(f.stdout, 1) || `Woke ${s.title}.`)
      return
    }
  }
  const copied = await copy($, s.prompt)
  await patch($, s.id, {
    status: `${auto ? 'Could not wake it by itself' : 'Still could not reach it'} (${r.reason}).${copied ? ' The message is copied: open that chat and paste it.' : ''}`,
  })
}

export const register: Register = (on, options) => {
  // The job tree pane (/flow-tree) lives in pane.tsx; a plugin has one hooks module.
  registerPane(on)

  on('session.start', async ($, e, next) => {
    ctx = await flowContext($)
    lastRaw = ''
    void applyOptions($, options).catch(() => undefined)
    await startPane($, options).catch(err => $.ui.log(`session-flow: job tree pane: ${String(err)}`))
    await load($).catch(() => undefined)
    $.clock.every(POLL_MS, () => {
      void load($).catch(() => undefined)
    })
    return next(e)
  })

  // flow.py writes the file during a turn: look right after it, not only on the timer.
  on('turn.complete', async ($, e, next) => {
    await load($).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    surface = e.surface
    const open = (await read($, steps)).filter(s => !s.done && (s.kind !== 'sidebar' || e.surface !== 'terminal'))
    if (e.props.hasSurvey || open.length === 0) return next(e)
    const rest = await next(e)
    const { Box, Text, Button } = $.ui.resolve(e)

    const rows = open.map(s => {
      const text =
        s.kind === 'start'
          ? `Next step ready: ${s.title}`
          : s.kind === 'wake'
            ? `All subtasks done. Wake the parent: ${s.title}`
            : s.kind === 'sidebar'
              ? `Sidebar: ${s.text ?? ''}`
              : 'This step is finished and its result is saved in its note. You can delete this chat now.'
      return (
        <Box key={s.id} flexDirection="column">
          <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
            <Text wrap="truncate-end">
              <Text color={ACCENT}>●</Text>
              <Text> {text}</Text>
            </Text>
            <Box flexDirection="row" gap={1}>
              {s.kind === 'start' ? (
                <Button key={`${s.id}-go`} label="Start next session" variant="primary" onPress={() => start($, s)} />
              ) : null}
              {s.kind === 'wake' ? (
                <Button key={`${s.id}-go`} label="Wake parent" variant="primary" onPress={() => wake($, s, false)} />
              ) : null}
              {s.kind === 'sidebar' && s.name ? (
                <Button
                  key={`${s.id}-name`}
                  label="Copy name"
                  onPress={async () => {
                    $.ui.toast((await copy($, s.name ?? '')) ? `Copied "${s.name}".` : 'Copy failed.')
                  }}
                />
              ) : null}
              {s.kind !== 'delete' && s.kind !== 'sidebar' && s.prompt ? (
                <Button
                  key={`${s.id}-copy`}
                  label="Copy message"
                  onPress={async () => {
                    $.ui.toast((await copy($, s.prompt ?? '')) ? 'Copied.' : 'Copy failed.')
                  }}
                />
              ) : null}
              <Button
                key={`${s.id}-close`}
                label={s.kind === 'delete' || s.kind === 'sidebar' ? 'Done' : 'Dismiss'}
                role="dismiss"
                onPress={() => patch($, s.id, { done: true })}
              />
            </Box>
          </Box>
          {s.status ? <Text dimColor>  {s.status}</Text> : null}
        </Box>
      )
    })

    return (
      <Box flexDirection="column">
        {rest}
        <Text bold color={ACCENT}>
          session-flow
        </Text>
        {rows}
      </Box>
    )
  })
}
