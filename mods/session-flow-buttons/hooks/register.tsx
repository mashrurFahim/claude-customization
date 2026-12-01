import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FlowStep } from '../types'

// The session-flow skill's flow.py leaves a step it could not do by itself in
// <config>/session-flow/pending/<this session id>.json: start the next session,
// wake the parent, or delete this finished chat. This band turns each into a button.
// A wake is tried at once through $.session.send; the button is there if it fails.

const steps = atom({ plugin: 'session-flow-buttons', key: 'steps' } as const, [] as FlowStep[])

const ACCENT = '#d97757'
const POLL_MS = 2000

let sid = ''
let claudeDir = ''
let lastRaw = ''
let surface = 'terminal'
const tried = new Set<string>()

const pendingFile = () => `${claudeDir}/session-flow/pending/${sid}.json`
const launcher = (home: string) => `${home}/.claude-shared/hooks/iterm-claude.sh`

async function home($: EngineInterface) {
  return ((await $.env.get('HOME').catch(() => undefined)) ?? '').replace(/\/+$/, '')
}

async function load($: EngineInterface) {
  if (!sid) return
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

async function save($: EngineInterface, list: FlowStep[]) {
  await update($, steps, () => list)
  const text = JSON.stringify({ steps: list }, null, 1)
  lastRaw = text
  await $.fs.write(pendingFile(), text)
}

async function patch($: EngineInterface, id: string, change: Partial<FlowStep>) {
  const list = (await read($, steps)).map(s => (s.id === id ? { ...s, ...change } : s))
  await save($, list)
}

async function copy($: EngineInterface, text: string) {
  const r = await $.process.run(['pbcopy'], { stdin: text, timeoutMs: 5000 }).catch(() => ({ exitCode: 1 }))
  return r.exitCode === 0
}

async function start($: EngineInterface, s: FlowStep) {
  if (!s.prompt || !s.folder) return
  if (surface !== 'terminal') {
    const url = `claude://code/new?folder=${encodeURIComponent(s.folder)}&q=${encodeURIComponent(s.prompt)}`
    const r = await $.process.run(['open', url], { timeoutMs: 10_000 }).catch(err => ({ exitCode: 1, stderr: String(err) }))
    if (r.exitCode === 0) {
      await patch($, s.id, { done: true, status: 'opened' })
      $.ui.toast(`New chat for ${s.title} is open with its first message filled in. Press Return there.`)
    } else {
      const copied = await copy($, s.prompt)
      await patch($, s.id, { status: `The new chat did not open.${copied ? ' Its first message is copied: start a chat in the folder and paste it.' : ''}` })
    }
    return
  }
  const h = await home($)
  if (h && (await $.fs.exists(launcher(h)).catch(() => false))) {
    const id = (await $.process.run(['uuidgen'], { timeoutMs: 5000 })).stdout.trim().toLowerCase()
    const pf = `${claudeDir}/session-flow/prompts/${id}.md`
    await $.fs.write(pf, `${s.prompt}\n`)
    const r = await $.process
      .run([launcher(h), 'open', s.folder, pf, id, sid, `[flow] ${s.title}`.slice(0, 60)], {
        env: { CLAUDE_CONFIG_DIR: claudeDir },
        timeoutMs: 30_000,
      })
      .catch(err => ({ exitCode: 1, stdout: '', stderr: String(err) }))
    if (r.exitCode === 0) {
      await patch($, s.id, { done: true, status: 'opened' })
      $.ui.toast(`Started ${s.title} in a new iTerm tab.`)
      return
    }
  }
  const copied = await copy($, s.prompt)
  await patch($, s.id, { status: copied ? 'Copied the first message: start a chat in the folder and paste it.' : 'Could not start or copy it.' })
}

async function wake($: EngineInterface, s: FlowStep, auto: boolean) {
  if (!s.session || !s.prompt) {
    await patch($, s.id, { status: 'No parent session is recorded: open the parent chat and paste the message.' })
    return
  }
  const r = await $.session.send({ to: { sessionId: s.session }, text: s.prompt }).catch(err => ({ isDelivered: false as const, reason: String(err) }))
  if (r.isDelivered) {
    await patch($, s.id, { done: true, status: 'woken' })
    $.ui.toast(`Woke ${s.title}: it rolls up its subtasks now.`)
    return
  }
  const copied = await copy($, s.prompt)
  await patch($, s.id, {
    status: `${auto ? 'Could not wake it by itself' : 'Still could not reach it'} (${r.reason}).${copied ? ' The message is copied: open that chat and paste it.' : ''}`,
  })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    sid = await $.session.id()
    const set = ((await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) ?? '').trim()
    claudeDir = (set || `${await home($)}/.claude`).replace(/\/+$/, '')
    lastRaw = ''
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
    const open = (await read($, steps)).filter(s => !s.done)
    if (e.props.hasSurvey || open.length === 0) return next(e)
    surface = e.surface
    const rest = await next(e)
    const { Box, Text, Button } = $.ui.resolve(e)

    const rows = open.map(s => {
      const text =
        s.kind === 'start'
          ? `Next step ready: ${s.title}`
          : s.kind === 'wake'
            ? `All subtasks done. Wake the parent: ${s.title}`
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
              {s.kind !== 'delete' && s.prompt ? (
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
                label={s.kind === 'delete' ? 'Done' : 'Dismiss'}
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
