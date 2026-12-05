import { expect, mock, test } from 'claude-code/testing'

// The context meter (modules/meter.tsx): one line, a Hand off button at the limit or for a big cold
// chat, a manual keep warm. No cache-clock or handoff mod is loaded: flow.py supplies the numbers.

type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]

const SID = 'sess-meter-1'
const CONFIG = '/home/u/.claude/session-flow/config.json'
const NOW = 100_000_000
const ran = (stdout = '', exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

type M = { tokens: number; when: number; ttl: number; limit: number; cold: number; note: boolean; closed: boolean }
const METER = (o: Partial<M> = {}): M => ({ tokens: 142_000, when: NOW - 22 * 60_000, ttl: 3600, limit: 150_000, cold: 100_000, note: true, closed: false, ...o })

function rig(on: On, m: M, files: Record<string, string> = {}) {
  const run: string[][] = []
  const toasts: string[] = []
  const forks: string[] = []
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }))
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', (_, e) => {
    run.push(e.argv.slice(2))
    if (e.argv[1] === '--version') return ran('Python 3.12.0')
    if (e.argv.includes('meter')) return ran(JSON.stringify(m))
    if (e.argv.includes('handoff')) return ran('DRY open (relay): /n/NOTE.md')
    return ran()
  })
  on('command.run', () => ({ text: 'not ours' }) as never)
  on('command.register', () => ({ value: { command: 'x' } }))
  on('model.fork', (_, e) => {
    forks.push((e as { prompt: string }).prompt)
    return { value: { isAnswered: true, text: 'ok', usage: { cache_read_input_tokens: 142_000, cache_creation_input_tokens: 10 } } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text))
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('tool.register', () => ({ value: { tool: 'x' } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: 'ok' }) as never)
  const clock = mock.clock(on, { now: NOW })
  return { run, toasts, forks, clock }
}

const BAND = (isWorking = false) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

const start = ($: any) => $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
const texts = async (v: any) => ((await v.findAll({ type: 'Text' })) as { text: string }[]).map(t => t.text).join(' ')

test('one line: tokens, limit, cache timer from the log', async ($, on) => {
  rig(on, METER())
  await start($)
  const v = await $.ui.mount(BAND())
  const t = await texts(v)
  expect(t).toContain('142K / 150K')
  expect(t).toContain('cache warm 38m')
  expect(await v.find({ key: 'meter-handoff' })).toBeUndefined()
  await v.unmount()
})

test('at the limit the Hand off button runs `flow handoff` (the relay path)', async ($, on) => {
  const r = rig(on, METER({ tokens: 151_000 }))
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('at the limit')
  await v.press({ key: 'meter-handoff' })
  expect(r.run.some(a => a[0] === 'handoff' && a.includes('--cwd'))).toBe(true)
  expect(r.toasts.join(' ')).toContain('relay')
  await v.unmount()
})

test('a big chat gone cold gets Hand off; a small one does not', async ($, on) => {
  rig(on, METER({ tokens: 120_000, when: NOW - 2 * 3600_000 }))
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('cache cold 1h 0m')
  expect(await v.find({ key: 'meter-handoff' })).toBeDefined()
  await v.unmount()
})

test('a small cold chat and a chat whose note is closed get no button', async ($, on) => {
  rig(on, METER({ tokens: 60_000, when: NOW - 2 * 3600_000 }))
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('cache cold')
  expect(await v.find({ key: 'meter-handoff' })).toBeUndefined()
  await v.unmount()
})

test('modules.meter false hides it', async ($, on) => {
  rig(on, METER({ tokens: 151_000 }), { [CONFIG]: JSON.stringify({ modules: { meter: false } }) })
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).not.toContain('142K')
  expect(await v.find({ key: 'meter-handoff' })).toBeUndefined()
  await v.unmount()
})

test('/keepwarm is manual: nothing is pinged until it is on, then one ping before the cache is cold, cost on the band', async ($, on) => {
  const r = rig(on, METER({ when: NOW - 3590_000, ttl: 3600 }))
  await start($)
  await r.clock.advance(5000)
  expect(r.forks).toEqual([])
  const out = await ($.command as any).run({ command: 'keepwarm', name: 'keepwarm', args: '' })
  expect(JSON.stringify(out)).toContain('Keep warm is on')
  await r.clock.advance(2000)
  expect(r.forks.length).toBe(1)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('Keeping warm')
  expect(await texts(v)).toContain('5-10% price')
  await v.unmount()
})
