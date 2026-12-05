import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { nextOpener, stepLimit } from './settings'

// The pane's Settings tab (pane/settings.tsx): On/Off per own module, the token limit, the
// router and the opener, all saved through `flow.py config`. No benAI mod is installed here,
// and no file of one (switches.json, mods-state, helper-desk, chat-inventory, replay-theater,
// reflect) is read by any tab or command.

const SID = '99999999-8888-7777-6666-555555555555'
const CONFIG = '/home/u/.claude/session-flow/config.json'
const BENAI = /benai|switches\.json|mods-state|mods-logs|mods\/|helper-desk|chat-inventory|replay-theater|plugins\/reflect|brain-dump|cache-clock/

const PANE = () =>
  ({
    plugin: 'session-flow',
    component: 'Pane',
    requestId: 'session-flow-tree',
    surface: 'terminal',
    props: { title: 'Session flow', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
  }) as never

const ran = (exitCode: number, stdout = '', stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

type Rig = { files: Record<string, string>; touched: string[]; argv: string[][]; failConfig: boolean }

function engine(on: Parameters<TestBody>[1], files: Record<string, string> = {}): Rig {
  const rig: Rig = { files, touched: [], argv: [], failConfig: false }
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => {
    rig.touched.push(e.path)
    return { value: e.path in rig.files }
  })
  on('fs.read', (_, e) => {
    rig.touched.push(e.path)
    return { value: rig.files[e.path] ?? '' }
  })
  on('fs.write', (_, e) => {
    rig.files[e.path] = e.text
    return { value: undefined } as never
  })
  on('process.hookEnv', () => ({ value: {} }))
  mock.clock(on, { now: 1_000_000 })
  on('process.run', (_, e) => {
    rig.argv.push([...e.argv])
    if (e.argv[1] === '--version') return ran(0, 'Python 3.12.0')
    if (e.argv.includes('tree')) return ran(0, JSON.stringify({ generatedAt: 'x', projects: [] }))
    const i = e.argv.indexOf('config')
    if (i >= 0) {
      if (rig.failConfig) return ran(2, '', 'flow: bad value for opener')
      const cfg = (rig.files[CONFIG] ? JSON.parse(rig.files[CONFIG]) : {}) as Record<string, unknown>
      const [top, sub] = String(e.argv[i + 1]).split('.') as [string, string | undefined]
      const raw = String(e.argv[i + 2])
      const val = raw === 'true' ? true : raw === 'false' ? false : /^\d+$/.test(raw) ? Number(raw) : raw
      if (sub) cfg[top] = { ...((cfg[top] as object) ?? {}), [sub]: val }
      else cfg[top] = val
      rig.files[CONFIG] = JSON.stringify(cfg)
    }
    return ran(0)
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'flow' } }))
  on('command.list', () => ({ value: [] }) as never)
  on('tool.register', () => ({ value: { tool: 'plan' } }))
  on('session.usage', () => ({ value: { cost: { usd: 0 }, context: { breakdown: {} } } }) as never)
  on('session.messages', () => ({ value: [] }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', () => ({ text: '' }) as never)
  on('command.run', () => ({ text: '' }) as never)
  return rig
}

const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')

async function onSettings($: Parameters<TestBody>[0]) {
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'flow', args: 'settings' } as never)
}

/** Press a key in a fresh mount, then mount again and return the new text. */
async function press($: Parameters<TestBody>[0], key: string) {
  const ui = await $.ui.mount(PANE())
  await ui.press({ key })
  await ui.unmount()
  const again = await $.ui.mount(PANE())
  const all = await texts(again)
  return { all, ui: again }
}

test('limit steps and the opener cycle', () => {
  expect(stepLimit(150, 1)).toBe(200)
  expect(stepLimit(150, -1)).toBe(100)
  expect(stepLimit(175, 1)).toBe(200)
  expect(stepLimit(175, -1)).toBe(150)
  expect(stepLimit(1000, 1)).toBe(1000)
  expect(stepLimit(100, -1)).toBe(100)
  expect(nextOpener('auto')).toBe('iterm')
  expect(nextOpener('print')).toBe('auto')
  expect(nextOpener('launcher')).toBe('auto')
})

test('the Settings tab lists every own module with its default, and a switch hides its tab', async ($, on) => {
  const rig = engine(on)
  await onSettings($)
  let ui = await $.ui.mount(PANE())
  expect(await ui.find({ key: 'tab-settings' })).toBeDefined()
  const all = await texts(ui)
  for (const t of ['Flow steps', 'Progress bar', 'Context meter', 'Shape offer', 'Reflect', 'Replay', 'Chat details', 'Token limit: 150K', 'Model router', 'Opener: auto'])
    expect(all).toContain(t)
  // Defaults: shape and reflect off, the rest on (7 modules + router).
  expect((await ui.findAll({ type: 'Text' })).filter(t => t.text === 'On').length).toBe(6)
  expect((await ui.findAll({ type: 'Text' })).filter(t => t.text === 'Off').length).toBe(2)
  expect(await ui.find({ key: 'tab-replay' })).toBeDefined()
  expect(await ui.find({ key: 'tab-task' })).toBeDefined()
  await ui.unmount()

  let r = await press($, 'set:mod:replay')
  expect(rig.argv.some(a => a.includes('config') && a.includes('modules.replay') && a.includes('false'))).toBe(true)
  expect(JSON.parse(rig.files[CONFIG]!).modules.replay).toBe(false)
  expect(r.all).toContain('Replay is off.')
  expect(await r.ui.find({ key: 'tab-replay' })).toBeUndefined()
  await r.ui.unmount()

  r = await press($, 'set:mod:inventory')
  expect(r.all).toContain('Chat details is off.')
  // The Task tab stays (its task and to-do list); only the chat details go.
  expect(await r.ui.find({ key: 'tab-task' })).toBeDefined()
  expect(await r.ui.find({ key: 'tab-settings' })).toBeDefined()
  await r.ui.unmount()

  r = await press($, 'set:mod:shape')
  expect(JSON.parse(rig.files[CONFIG]!).modules.shape).toBe(true)
  expect(r.all).toContain('Shape offer is on.')
  await r.ui.unmount()

  // /flow chat (the old tab's name) goes to the Task tab, with no chat details while they are off.
  await $.command.run({ command: 'flow', args: 'chat' } as never)
  ui = await $.ui.mount(PANE())
  const task = await texts(ui)
  expect(task).toContain('To-do')
  expect(task).not.toContain('Chat details')
  await ui.unmount()
})

test('token limit, router and opener are saved with flow config; a refused save says so', async ($, on) => {
  const rig = engine(on, { [CONFIG]: JSON.stringify({ token_limit: 250, router: true, opener: 'tmux' }) })
  await onSettings($)
  let r = await press($, 'set:limit-up')
  expect(JSON.parse(rig.files[CONFIG]!).token_limit).toBe(300)
  expect(r.all).toContain('Token limit: 300K')
  await r.ui.unmount()
  r = await press($, 'set:limit-down')
  await r.ui.unmount()
  r = await press($, 'set:limit-down')
  expect(JSON.parse(rig.files[CONFIG]!).token_limit).toBe(200)
  await r.ui.unmount()
  r = await press($, 'set:router')
  expect(JSON.parse(rig.files[CONFIG]!).router).toBe(false)
  expect(r.all).toContain('Model router is off.')
  await r.ui.unmount()
  r = await press($, 'set:opener')
  expect(JSON.parse(rig.files[CONFIG]!).opener).toBe('print')
  expect(r.all).toContain('Opener: print')
  await r.ui.unmount()
  rig.failConfig = true
  r = await press($, 'set:opener')
  expect(r.all).toContain('Could not save opener')
  expect(r.all).toContain('Opener: print')
  await r.ui.unmount()
  // Nothing outside session-flow's config.json is written.
  expect(Object.keys(rig.files)).toEqual([CONFIG])
})

test('a change made in another chat is read after the next main turn', async ($, on) => {
  const rig = engine(on)
  await onSettings($)
  rig.files[CONFIG] = JSON.stringify({ modules: { replay: false } })
  await ($.turn.complete as unknown as (i: unknown) => Promise<unknown>)({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't1' })
  const ui = await $.ui.mount(PANE())
  expect(await ui.find({ key: 'tab-replay' })).toBeUndefined()
  await ui.unmount()
})

test('every ported view runs with no benAI mod: no benAI file is read or run', async ($, on) => {
  const rig = engine(on, { [CONFIG]: JSON.stringify({ modules: { reflect: true, shape: true } }) })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const call = $.tool.call as unknown as (i: Record<string, unknown>) => Promise<unknown>
  await call({ tool: 'TodoWrite', tool_use_id: 't1', todos: [{ content: 'Do it', status: 'in_progress', activeForm: 'd' }] })
  await call({ tool: 'Edit', tool_use_id: 'e1', file_path: '/home/u/proj/a.ts', old_string: 'a', new_string: 'b' })
  await call({ tool: 'mcp__notion__notion-search', tool_use_id: 'n1', query: 'x' })
  await ($.turn.complete as unknown as (i: unknown) => Promise<unknown>)({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't1' })
  for (const tab of ['task', 'jobs', 'replay', 'settings']) {
    await $.command.run({ command: 'flow', args: tab } as never)
    const ui = await $.ui.mount(PANE())
    expect((await texts(ui)).length).toBeGreaterThan(0)
    await ui.unmount()
  }
  await $.command.run({ command: 'replay', args: '' } as never)
  await $.command.run({ command: 'reflect', args: '' } as never)
  await $.command.run({ command: 'shape', args: '' } as never)
  await $.command.run({ command: 'flow', args: '' } as never)
  const band = await $.ui.mount({ plugin: 'session-flow', component: 'AbovePrompt', surface: 'terminal', props: { isWorking: false, hasSurvey: false, columns: 80 } } as never)
  await band.unmount()
  expect(rig.touched.filter(p => BENAI.test(p))).toEqual([])
  expect(rig.argv.filter(a => a.some(x => BENAI.test(x)))).toEqual([])
})
