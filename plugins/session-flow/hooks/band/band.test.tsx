import { expect, mock, test } from 'claude-code/testing'

// The one band: the flow step first, the progress bar under it; a survey hides both.

const SID = 'sess-band-1'
const PENDING = `/home/u/.claude/session-flow/pending/${SID}.json`
const STEP = {
  steps: [{ kind: 'sidebar', title: '1 Toggle', name: 'feat[A1]: Dark mode', text: 'Nest this chat.', id: 'sb-1', at: 'x' }],
}
const ok = { value: { exitCode: 0, stdout: 'Python 3.12.0', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }

const BAND = (hasSurvey = false) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface: 'desktop',
    props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

function engine(on: Parameters<Parameters<typeof test>[2] & ((...a: never[]) => unknown)>[1] | any) {
  const files: Record<string, string> = { [PENDING]: JSON.stringify(STEP) }
  on('session.id', () => ({ value: SID }))
  on('env.get', (_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path in files }))
  on('fs.read', (_: unknown, e: { path: string }) => ({ value: files[e.path] ?? '' }))
  on('fs.write', (_: unknown, e: { path: string; text: string }) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', () => ok)
  mock.clock(on, { now: 1_000_000 })
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('tool.register', () => ({ value: { tool: 'x' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: 'ok' }))
}

test('the flow step is drawn above the progress bar, in one band', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  await ($.tool.call as unknown as (i: unknown) => Promise<unknown>)({
    tool: 'mcp__session-flow__plan',
    tool_use_id: 't1',
    title: 'Job',
    steps: [
      { text: 'a', status: 'completed' },
      { text: 'b', status: 'in_progress' },
    ],
  })
  const ui = await $.ui.mount(BAND())
  const flow = await ui.find({ type: 'Text', text: /Sidebar: Nest this chat/ })
  const bar = await ui.find({ type: 'Svg' })
  expect(flow).toBeDefined()
  expect(bar).toBeDefined()
  const keys = (await ui.findAll({ type: 'Box' })).map(n => String(n.key)).filter(k => k === 'flow' || k === 'progress')
  expect(keys).toEqual(['flow', 'progress'])
  await ui.unmount()
})

test('a survey hides the whole band', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(BAND(true))
  expect(await ui.find({ type: 'Text', text: /Sidebar:/ })).toBeUndefined()
  await ui.unmount()
})
