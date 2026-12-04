import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { diffLines, relPath, stripWindow } from './replay'

// Replay (modules/replay.tsx): the last turn's Edit, Write and MultiEdit calls, offered in the
// band after a turn with edits and shown one at a time in the pane's Replay tab. The
// replay-theater mod is not installed here: these run the plugin alone.

const CONFIG = '/home/u/.claude/session-flow/config.json'

const PANE = () =>
  ({
    plugin: 'session-flow',
    component: 'Pane',
    requestId: 'session-flow-tree',
    surface: 'terminal',
    props: { title: 'Session flow', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  }) as never

const BAND = (isWorking = false) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

const ran = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

function engine(on: Parameters<TestBody>[1], files: Record<string, string> = {}) {
  const rig = { opened: [] as string[], calls: 0, reads: [] as string[] }
  on('session.id', () => ({ value: 'sess-replay-1' }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => {
    rig.reads.push(e.path)
    return { value: e.path in files }
  })
  on('fs.read', (_, e) => {
    rig.reads.push(e.path)
    return { value: files[e.path] ?? '' }
  })
  on('fs.write', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: {} }))
  mock.clock(on, { now: 1_000_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', (_, e) => {
    rig.opened.push(String((e as { id?: string }).id))
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'x' } }))
  on('command.list', () => ({ value: [] }) as never)
  on('tool.register', () => ({ value: { tool: 'plan' } }))
  on('session.usage', () => ({ value: { cost: { usd: 0 }, context: { breakdown: {} } } }) as never)
  on('session.messages', () => ({ value: [] }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', (_, e) => {
    if (e.argv[1] === '--version') return ran('Python 3.12.0')
    if (e.argv.includes('tree')) return ran(JSON.stringify({ generatedAt: 'x', projects: [] }))
    return ran()
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => {
    rig.calls++
    return { result: 'ok' }
  })
  on('turn.complete', () => ({ text: '' }) as never)
  on('command.run', () => ({ text: '' }) as never)
  return rig
}

const call = ($: { tool: { call: unknown } }) => $.tool.call as unknown as (i: Record<string, unknown>) => Promise<{ result?: unknown }>
const endTurn = ($: { turn: { complete: unknown } }, agentId?: string) =>
  ($.turn.complete as unknown as (i: unknown) => Promise<unknown>)({
    ...(agentId ? { agentId } : {}),
    reason: 'answer',
    answer: 'done',
    durationMs: 1000,
    isAborted: false,
    turnId: 't',
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  })
const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')
const start = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })

test('diff: context around changes, a gap for skipped lines, relative paths', () => {
  const before = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n')
  const after = ['a', 'b', 'C', 'd', 'e', 'f', 'g'].join('\n')
  const d = diffLines(before, after)
  expect(d.map(l => `${l.op}${l.t}`)).toEqual([' b', '-c', '+C', ' d', '~⋯', ' f', '+g'])
  expect(diffLines('', 'x\ny\n').map(l => l.op)).toEqual(['+', '+'])
  expect(relPath('/home/u/proj', '/home/u/proj/src/a.ts')).toBe('src/a.ts')
  expect(relPath('/home/u/proj', '/etc/hosts')).toBe('/etc/hosts')
  expect(stripWindow(5, 0, 60)).toEqual({ from: 0, to: 5 })
  const w = stripWindow(200, 150, 30)
  expect(w.from <= 150 && 150 < w.to).toBe(true)
})

test('a turn with edits: the band offers Replay; the tab steps through them; no offer after a turn without edits', async ($, on) => {
  const rig = engine(on, { '/home/u/proj/old.md': 'one\ntwo\n' })
  await start($)
  // Nothing yet: no offer.
  let band = await $.ui.mount(BAND())
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()

  await call($)({ tool: 'Edit', tool_use_id: 'e1', file_path: '/home/u/proj/src/a.ts', old_string: 'let x = 1', new_string: 'let x = 2' })
  await call($)({ tool: 'Write', tool_use_id: 'w1', file_path: '/home/u/proj/old.md', content: 'one\nTWO\n' })
  await call($)({ tool: 'MultiEdit', tool_use_id: 'm1', file_path: '/home/u/proj/b.ts', edits: [{ old_string: 'p', new_string: 'q' }, { old_string: 'r', new_string: 's' }] })
  await call($)({ tool: 'Read', tool_use_id: 'r1', file_path: '/home/u/proj/c.ts' })
  // Recording never blocks a call.
  expect(rig.calls).toBe(4)

  // Not offered while Claude works; offered after the turn.
  band = await $.ui.mount(BAND(true))
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()
  await endTurn($)
  band = await $.ui.mount(BAND())
  expect(await texts(band)).toContain('▶ Replay: 4 edits')
  await band.press({ key: 'replay-open' })
  await band.unmount()
  expect(rig.opened).toContain('session-flow-tree')

  let pane = await $.ui.mount(PANE())
  let all = await texts(pane)
  expect(all).toContain('step 1 of 4')
  expect(all).toContain('src/a.ts')
  expect(all).toContain('- let x = 1')
  expect(all).toContain('+ let x = 2')
  expect(all).toContain('+1')
  await pane.press({ key: 'rp-next' })
  await pane.unmount()
  pane = await $.ui.mount(PANE())
  all = await texts(pane)
  expect(all).toContain('step 2 of 4')
  expect(all).toContain('old.md')
  expect(all).toContain('rewrite')
  expect(all).toContain('+ TWO')
  await pane.press({ key: 'rp:3' })
  await pane.unmount()
  pane = await $.ui.mount(PANE())
  all = await texts(pane)
  expect(all).toContain('step 4 of 4')
  expect(all).toContain('edit 2 of 2')
  await pane.press({ key: 'rp-next' })
  await pane.unmount()
  pane = await $.ui.mount(PANE())
  expect(await texts(pane)).toContain('step 4 of 4')
  await pane.press({ key: 'rp-prev' })
  await pane.unmount()
  pane = await $.ui.mount(PANE())
  expect(await texts(pane)).toContain('step 3 of 4')
  await pane.unmount()

  // Opening the tab took the offer away.
  band = await $.ui.mount(BAND())
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()

  // A new turn with an edit offers again; Not now puts it aside; a turn without edits keeps it gone.
  await call($)({ tool: 'Edit', tool_use_id: 'e2', file_path: '/home/u/proj/z.ts', old_string: 'a', new_string: 'b' })
  await endTurn($)
  band = await $.ui.mount(BAND())
  expect(await texts(band)).toContain('▶ Replay: 1 edit')
  await band.press({ key: 'replay-skip' })
  await band.unmount()
  band = await $.ui.mount(BAND())
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()
  await endTurn($)
  band = await $.ui.mount(BAND())
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()
  // The tab still holds the last replay.
  pane = await $.ui.mount(PANE())
  expect(await texts(pane)).toContain('z.ts')
  await pane.unmount()
  expect(rig.reads.some(p => /replay-theater|mods\/switches/.test(p))).toBe(false)
})

test('/replay opens the Replay tab; a subagent turn does not end the replay turn', async ($, on) => {
  const rig = engine(on)
  await start($)
  let said = await $.command.run({ command: 'replay', args: '' } as never)
  expect(String((said as { text?: string }).text)).toContain('no edits')
  let pane = await $.ui.mount(PANE())
  expect(await pane.find({ key: 'tab-replay' })).toBeDefined()
  expect(await texts(pane)).toContain('No edits to replay yet')
  await pane.unmount()

  await call($)({ tool: 'Edit', tool_use_id: 'e1', agentId: 'ag-1', file_path: '/home/u/proj/a.ts', old_string: 'a', new_string: 'b' })
  await endTurn($, 'ag-1')
  await call($)({ tool: 'Edit', tool_use_id: 'e2', file_path: '/home/u/proj/b.ts', old_string: 'c', new_string: 'd' })
  await endTurn($)
  said = await $.command.run({ command: 'replay', args: '' } as never)
  expect(String((said as { text?: string }).text)).toContain('2 edits')
  expect(rig.opened.length).toBeGreaterThan(0)
  pane = await $.ui.mount(PANE())
  expect(await texts(pane)).toContain('step 1 of 2')
  await pane.unmount()
})

test('modules.replay false: nothing recorded, no offer, no Replay tab', async ($, on) => {
  engine(on, { [CONFIG]: JSON.stringify({ modules: { replay: false } }) })
  await start($)
  await call($)({ tool: 'Edit', tool_use_id: 'e1', file_path: '/home/u/proj/a.ts', old_string: 'a', new_string: 'b' })
  await endTurn($)
  const band = await $.ui.mount(BAND())
  expect(await texts(band)).not.toContain('Replay:')
  await band.unmount()
  const pane = await $.ui.mount(PANE())
  expect(await pane.find({ key: 'tab-replay' })).toBeUndefined()
  await pane.unmount()
  const said = await $.command.run({ command: 'replay', args: '' } as never)
  expect(String((said as { text?: string }).text)).toContain('Replay is off')
})
