import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The job tree pane draws `flow.py tree --json` and acts on the selected row through
// flow.py (goto, start). Each hook here stands for the engine and for flow.py.

const SID = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'
const ROOT = '/home/u/proj/.session-flow-note/job/NOTE.md'
const RUNNING = '/home/u/proj/.session-flow-note/job/1-build/NOTE.md'
const NEXT = '/home/u/proj/.session-flow-note/job/2-docs/NOTE.md'

const node = (o: Record<string, unknown>) => ({
  label: '', folder: '/home/u/proj', status: 'pending', verdict: 'pending', waitingOn: 0,
  sessions: [], done: 0, total: 1, startable: false, children: [], ...o,
})

// The job waits on its subtasks; 1 runs in another chat; 2 is next.
const TREE = (firstDone: boolean) => ({
  generatedAt: '2026-12-01T12:00:00',
  projects: [{
    name: 'proj',
    path: '/home/u/proj',
    jobs: [node({
      name: 'The job', note: ROOT, status: 'waiting', verdict: 'waiting', waitingOn: 2, total: 3,
      done: firstDone ? 1 : 0,
      sessions: [{ id: SID, iterm: '', verdict: 'waiting' }],
      children: [
        node({ label: '1', name: 'Build it', note: RUNNING,
          status: firstDone ? 'done' : 'working', verdict: firstDone ? 'finished' : 'running',
          done: firstDone ? 1 : 0, sessions: [{ id: OTHER, iterm: 'TAB', verdict: firstDone ? 'finished' : 'running' }] }),
        node({ label: '2', name: 'Write docs', note: NEXT, startable: firstDone }),
      ],
    })],
  }],
})

const PANE = {
  plugin: 'session-flow',
  component: 'Pane',
  requestId: 'session-flow-tree',
  props: {
    title: 'Session flow',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const ran = (exitCode: number, stdout = '') => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

type Answers = { goto?: [number, string]; start?: [number, string]; firstDone?: boolean }

function engine(on: Parameters<TestBody>[1], runs: string[][], a: Answers = {}) {
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('process.hookEnv', () => ({ value: {} }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'flow-tree' } }))
  on('ui.copy', (_, e) => {
    runs.push(['COPY', e.text])
    return { value: { isCopied: true } }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    if (e.argv[1] === '--version') return ran(0, 'Python 3.12.0')
    if (e.argv.includes('tree')) return ran(0, JSON.stringify(TREE(!!a.firstDone)))
    if (e.argv.includes('goto')) return ran(...(a.goto ?? [0, `FOCUSED ${OTHER}`]))
    if (e.argv.includes('start')) return ran(...(a.start ?? [0, 'OPENED 2 Write docs in a new iterm tab (x)']))
    return ran(0)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')

test('the pane draws the job tree on every surface', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { firstDone: true })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const all = await texts(ui)
    expect(all).toContain('The job')
    expect(all).toContain('Write docs')
    expect(all).toContain('Ready to start')
    await ui.unmount()
  }
  const tree = runs.find(r => r.includes('tree'))
  expect(tree?.slice(-3)).toEqual(['--json', '--cwd', '/home/u/proj'])
})

test('in a terminal, Go to chat runs flow.py goto on the note', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${RUNNING}|@` })
  await ui.press({ key: 'tree-go' })
  const call = runs.find(r => r.includes('goto'))
  expect(call?.slice(-2)).toEqual(['goto', RUNNING])
  await ui.unmount()
  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(again)).toContain('Switched to its tab.')
  await again.unmount()
})

test('in the desktop app, Go to chat opens the claude:// continue link', async ($, on) => {
  const runs: string[][] = []
  const url = 'claude://code/continue?session=local_abc'
  engine(on, runs, { goto: [0, `OPEN ${url}`] })
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `tr:${RUNNING}|@` })
  await ui.press({ key: 'tree-go' })
  expect(runs.find(r => r.includes('goto'))?.slice(-1)).toEqual(['--desktop'])
  expect(runs.some(r => r[r.length - 1] === url)).toBe(true)
  await ui.unmount()
})

test('Go to chat copies the resume command when nothing can open it', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { goto: [3, `MANUAL STEP for the user: open that chat: cd '/home/u/proj' && claude --resume ${OTHER}`] })
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `tr:${RUNNING}|@` })
  await ui.press({ key: 'tree-go' })
  expect(runs.find(r => r[0] === 'COPY')?.[1]).toBe(`cd '/home/u/proj' && claude --resume ${OTHER}`)
  await ui.unmount()
})

test('Start chat shows only on the next subtask, and runs flow.py start in a terminal', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { firstDone: true })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${NEXT}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await box.find({ key: 'tree-start' })).toBeTruthy()
  await box.press({ key: 'tree-start' })
  expect(runs.find(r => r.includes('start'))?.slice(-3)).toEqual(['start', NEXT, '--terminal'])
  await box.unmount()
})

test('no Start chat while a sibling is still running', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${NEXT}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await box.find({ key: 'tree-start' })).toBeFalsy()
  expect(await texts(box)).toContain('Not its turn yet')
  await box.unmount()
})

test('in the desktop app, Start chat opens a claude:// new-chat link', async ($, on) => {
  const runs: string[][] = []
  const step = { title: '2 Write docs', folder: '/home/u/proj', prompt: `Run the session-flow skill. Your note: ${NEXT}\nStart this subtask.` }
  engine(on, runs, { firstDone: true, start: [3, `STEP ${JSON.stringify(step)}\nMANUAL STEP for the user: ...`] })
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `tr:${NEXT}|@` })
  await ui.press({ key: 'tree-start' })
  expect(runs.find(r => r.includes('start'))?.slice(-1)).toEqual(['--desktop'])
  const url = runs.map(r => r[r.length - 1] ?? '').find(x => x.startsWith('claude://code/new'))
  expect(url).toContain(`folder=%2Fhome%2Fu%2Fproj&q=Run%20the%20session-flow%20skill`)
  await ui.unmount()
})

test('with the pane set to off, flow.py is never asked for the tree', { options: { tree_pane: 'off' } }, async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  expect(runs.some(r => r.includes('tree'))).toBe(false)
})
