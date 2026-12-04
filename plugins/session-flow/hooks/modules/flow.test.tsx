import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The band reads <config dir>/session-flow/pending/<session id>.json, which flow.py
// writes in a FLOW_MANUAL run (or the desktop app). Each hook here stands for the engine.

const SID = '11111111-2222-3333-4444-555555555555'
const PENDING = `/home/u/.claude/session-flow/pending/${SID}.json`
const STEPS = {
  steps: [
    {
      kind: 'start',
      title: '2 Plugin package',
      folder: '/home/u/proj',
      prompt: 'Run the session-flow skill. Your note: /home/u/proj/.session-flow-note/job/2-x/NOTE.md\nStart this subtask.',
      note: '/home/u/proj/.session-flow-note/job/2-x/NOTE.md',
      model: 'sonnet',
      effort: 'low',
      how: 'suggested',
      id: 'start-1',
      at: '2026-12-01 12:00',
    },
  ],
}

const ran = (exitCode: number, stdout = '') => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const BAND = {
  plugin: 'session-flow',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 20,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

function engine(on: Parameters<TestBody>[1], runs: string[][], openStepExit = 0, saved: unknown = STEPS) {
  on('session.id', () => ({ value: SID }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => ({ value: e.path === PENDING }))
  // The pending file as a file: what the band writes is what it reads back.
  let file = JSON.stringify(saved)
  on('fs.read', () => ({ value: file }))
  on('fs.write', (_, e) => {
    runs.push(['WRITE', e.path])
    if (e.path === PENDING) file = e.text
    return { value: undefined }
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    runs.push(['TOAST', String((e as { text?: string }).text ?? e)])
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.copy', () => {
    runs.push(['COPY'])
    return { value: { isCopied: true } }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    if (e.argv[1] === '--version') return ran(0, 'Python 3.12.0')
    if (e.argv.includes('model')) return ran(0, '{"model": "opus", "effort": "low", "how": "picked", "text": "Opus 5.5 · low"}')
    if (e.argv.includes('open-step'))
      return ran(openStepExit, openStepExit ? 'MANUAL STEP for the user: run this' : 'OPENED x')
    return ran(0)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

test('the band shows a saved step on every surface', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Next step ready: 2 Plugin package/ }))?.text).toContain('2 Plugin package')
    await ui.unmount()
  }
  // The install answers go through flow.py, not a script of the band's own.
  expect(runs.some(r => r.includes('apply-userconfig'))).toBe(true)
})

test('in a terminal, Start runs flow.py open-step', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'start-1-go' })
  const call = runs.find(r => r.includes('open-step'))
  expect(call?.slice(-3)).toEqual(['start-1', '--session', SID])
  expect(String(call?.[1])).toMatch(/skills\/session-flow\/scripts\/flow\.py$/)
  await ui.unmount()
})

test('in the desktop app, Start opens a claude:// new-chat link', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'start-1-go' })
  const url = runs.map(r => r[r.length - 1] ?? '').find(a => a.startsWith('claude://'))
  expect(url).toContain('claude://code/new?folder=%2Fhome%2Fu%2Fproj&q=Run%20the%20session-flow%20skill')
  expect(runs.some(r => r.includes('open-step'))).toBe(false)
  await ui.unmount()
})

test('a manual step from open-step shows its command and copies the message', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, 3)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await ui.press({ key: 'start-1-go' })
  expect(runs.some(r => r.includes('pbcopy') || r.includes('uuidgen'))).toBe(false)
  expect(runs.some(r => r[0] === 'COPY')).toBe(true)
  expect(runs.some(r => r[0] === 'WRITE' && r[1] === PENDING)).toBe(true)
  await ui.unmount()
  const again = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const texts = (await again.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.join(' | ')).toContain('MANUAL STEP for the user: run this (First message copied.)')
  await again.unmount()
})

const SIDEBAR = {
  steps: [
    {
      kind: 'sidebar',
      title: '1 Toggle',
      name: 'feat[A1]: Dark mode',
      text: 'In the sidebar, nest this chat under "feat[A1]: Dark mode".',
      note: '/home/u/proj/.session-flow-note/dark-mode/1-toggle/NOTE.md',
      id: 'sidebar-abc',
      at: '2026-12-02 12:00',
    },
  ],
}

test('in the desktop app, the band shows the sidebar step; Done dismisses it for good', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, 0, SIDEBAR)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Sidebar: In the sidebar, nest this chat under "feat\[A1\]: Dark mode"/ }))?.text).toBeTruthy()
  await ui.press({ key: 'sidebar-abc-name' })
  expect(runs.some(r => r[0] === 'COPY')).toBe(true)
  await ui.press({ key: 'sidebar-abc-close' })
  expect(runs.some(r => r[0] === 'WRITE' && r[1] === PENDING)).toBe(true)
  // Only the pending file is written: never the desktop app's own storage.
  expect(runs.filter(r => r[0] === 'WRITE').every(r => r[1] === PENDING)).toBe(true)
  await ui.unmount()
  const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await again.find({ type: 'Text', text: /Sidebar:/ })).toBeFalsy()
  await again.unmount()
})

test('in a terminal, the sidebar step is not shown', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, 0, SIDEBAR)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Sidebar:/ })).toBeFalsy()
  await ui.unmount()
})

test('a start step shows the model it starts with; a pick stores it through flow.py model', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Model: Sonnet 5.5 · low \(suggested\)/ }))?.text).toContain('Sonnet 5.5')
  await ui.press({ key: 'start-1-m-opus' })
  const call = runs.find(r => r.includes('model'))
  expect(call?.slice(-4)).toEqual(['model', '/home/u/proj/.session-flow-note/job/2-x/NOTE.md', 'opus', '--json'])
  await ui.unmount()
  const again = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await again.find({ type: 'Text', text: /Model: Opus 5.5 · low \(picked\)/ }))?.text).toContain('Opus')
  await again.press({ key: 'start-1-effort' })
  expect(runs.filter(r => r.includes('model')).pop()?.slice(-2)).toEqual(['medium', '--json'])
  await again.unmount()
})

test('in the desktop app, Start says which model to pick in the new chat', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'start-1-go' })
  expect(runs.filter(r => r[0] === 'TOAST').map(r => r[1]).join(' ')).toContain('Pick Sonnet 5.5 · low in its model menu')
  await ui.unmount()
})
