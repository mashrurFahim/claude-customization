import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The job tree pane draws `flow.py tree --json` and acts on the selected row through
// flow.py (goto, start). Each hook here stands for the engine and for flow.py.

const SID = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-8888-7777-6666-555555555555'
const ROOT = '/home/u/proj/.session-flow-note/job/NOTE.md'
const RUNNING = '/home/u/proj/.session-flow-note/job/1-build/NOTE.md'
const NEXT = '/home/u/proj/.session-flow-note/job/2-docs/NOTE.md'
const FIX = '/home/u/proj/.session-flow-note/job/1-build/1-toggle/NOTE.md'
const SOLO = '/home/u/proj/.session-flow-note/login-timeout/NOTE.md'

const node = (o: Record<string, unknown>) => ({
  label: '', type: 'feature', code: '', title: '', started: '2026-12-01', hidden: false,
  folder: '/home/u/proj', status: 'pending', verdict: 'pending', waitingOn: 0,
  sessions: [], done: 0, total: 1, startable: false, children: [], ...o,
})

// The job (a feature) waits on its subtasks; 1 runs in another chat (a fix nested under it);
// 2 is next. "Login timeout" is a standalone fix, finished. `hidden` lists hidden job notes.
const TREE = (firstDone: boolean, hidden: Set<string> = new Set()) => ({
  generatedAt: '2026-12-01T12:00:00',
  projects: [{
    name: 'proj',
    path: '/home/u/proj',
    jobs: [node({
      name: 'The job', code: 'A1', note: ROOT, hidden: hidden.has(ROOT), status: 'waiting', verdict: 'waiting', waitingOn: 2, total: 4,
      done: firstDone ? 1 : 0,
      sessions: [{ id: SID, iterm: '', verdict: 'waiting' }],
      children: [
        node({ label: '1', name: 'Build it', code: 'A1|1', note: RUNNING,
          status: firstDone ? 'done' : 'working', verdict: firstDone ? 'finished' : 'running',
          done: firstDone ? 1 : 0, sessions: [{ id: OTHER, iterm: 'TAB', verdict: firstDone ? 'finished' : 'running' }],
          children: [node({ label: '1.1', type: 'fix', code: 'A1|1|1', name: 'Toggle forgets choice', note: FIX })] }),
        node({ label: '2', type: 'docs', code: 'A1|2', name: 'Write docs', note: NEXT, startable: firstDone,
          model: { model: 'sonnet', effort: 'low', how: 'suggested', suggested: 'Sonnet 5.5 · low', why: 'docs, M' } }),
      ],
    }), node({
      name: 'Login timeout', type: 'fix', code: 'A2', title: 'fix[A2]: Login timeout', note: SOLO, hidden: hidden.has(SOLO), status: 'done', verdict: 'finished', done: 1,
      sessions: [{ id: 'aaaaaaaa-0000-0000-0000-000000000000', iterm: '', verdict: 'finished' }],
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

// mine: false while this chat owns no note yet (the tree then shows another chat's id).
// placed: what ui.open answers (false: it waits undrawn, as on a narrow terminal).
// me: this chat's id (default SID, the job's mother chat; OTHER is subtask 1's chat).
type Answers = { goto?: [number, string]; start?: [number, string]; firstDone?: boolean; mine?: () => boolean; placed?: boolean; me?: string }

function engine(on: Parameters<TestBody>[1], runs: string[][], a: Answers = {}) {
  const hidden = new Set<string>()
  on('session.id', () => ({ value: a.me ?? SID }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.read', () => ({ value: '' }))
  on('fs.write', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: {} }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.toast', (_, e) => {
    runs.push(['TOAST', String(e.text ?? e)])
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => {
    runs.push(['OPEN'])
    return { value: a.placed === false ? { isPlaced: false, reason: 'waits below 144 columns (80 now)' } : { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'flow-tree' } }))
  on('ui.copy', (_, e) => {
    runs.push(['COPY', e.text])
    return { value: { isCopied: true } }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    if (e.argv[1] === '--version') return ran(0, 'Python 3.12.0')
    if (e.argv.includes('tree')) {
      const json = JSON.stringify(TREE(!!a.firstDone, hidden))
      return ran(0, a.mine && !a.mine() ? json.split(SID).join('bbbbbbbb-0000-0000-0000-000000000000') : json)
    }
    const h = e.argv.indexOf('hide')
    if (h >= 0) hidden.add(e.argv[h + 1] ?? '')
    const u = e.argv.indexOf('unhide')
    if (u >= 0) hidden.delete(e.argv[u + 1] ?? '')
    if (h >= 0 || u >= 0) return ran(0, h >= 0 ? 'HIDDEN: x (notes and chats are kept)' : 'SHOWN: x')
    if (e.argv.includes('model')) return ran(0, 'A1|2 Write docs: Model: Opus 5.5 · medium (picked; suggested Sonnet 5.5 · low).')
    if (e.argv.includes('goto')) return ran(...(a.goto ?? [0, `FOCUSED ${OTHER}`]))
    if (e.argv.includes('start')) return ran(...(a.start ?? [0, 'OPENED 2 Write docs in a new iterm tab (x)']))
    return ran(0)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
}

const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')

/** Switch the pane to the All jobs tab (the Task tab is the default). */
async function allJobs($: Parameters<TestBody>[0]) {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-jobs' })
  await ui.unmount()
}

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

test('with the pane set to off, only the progress bar asks flow.py for the tree (once, at start)', { options: { tree_pane: 'off' } }, async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  // The pane never reads (no pane timer, no forced read); the one read is the progress bar's subtasks fallback.
  expect(runs.filter(r => r.includes('tree')).length).toBeLessThanOrEqual(1)
})

test('a feature gets a coded, dated section with its mother session; rows show prefix and task code', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await allJobs($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const all = await texts(ui)
  expect(all).toContain('[A1] The job · 2026-12-01')
  expect(all).toContain('feat[A1]: The job')
  expect(all).toContain('feat[A1|1]: Build it')
  expect(all).toContain('fix[A1|1|1]: Toggle forgets choice')
  expect(all).toContain('docs[A1|2]: Write docs')
  // A standalone fix has no section of its own, and stays listed when finished.
  expect(all).toContain('fix[A2]: Login timeout')
  expect(all).not.toContain('Login timeout · ')
  expect(all.indexOf('[A1] The job · 2026-12-01')).toBeLessThan(all.indexOf('fix[A2]: Login timeout'))
  await ui.unmount()
})

test('Remove section hides it from the pane only; it can be shown again', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await allJobs($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:§${ROOT}` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(box)).toContain('notes and chats are kept')
  await box.press({ key: 'tree-hide' })
  expect(runs.find(r => r.includes('hide'))?.slice(-2)).toEqual(['hide', ROOT])
  // No delete of any kind: only flow.py hide ran.
  expect(runs.some(r => r.includes('retire'))).toBe(false)
  await box.unmount()

  const gone = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const after = await texts(gone)
  expect(after).not.toContain('feat[A1|1]: Build it')
  expect(after).toContain('1 removed from the pane')
  expect(after).toContain('fix[A2]: Login timeout')
  await gone.press({ key: 'tree-hidden' })
  await gone.unmount()

  const listed = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(listed)).toContain('[A1] The job · 2026-12-01')
  await listed.press({ key: `tr:§${ROOT}` })
  await listed.unmount()
  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await again.find({ key: 'tree-hide' })).toBeFalsy()
  await again.press({ key: 'tree-unhide' })
  expect(runs.find(r => r.includes('unhide'))?.slice(-2)).toEqual(['unhide', ROOT])
  await again.unmount()

  const back = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const shown = await texts(back)
  expect(shown).toContain('feat[A1|1]: Build it')
  expect(shown).not.toContain('removed from the pane')
  await back.unmount()
})

test('a standalone fix can be removed from the pane from its own row', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await allJobs($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${SOLO}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await box.press({ key: 'tree-hide' })
  expect(runs.find(r => r.includes('hide'))?.slice(-2)).toEqual(['hide', SOLO])
  await box.unmount()
  const after = await texts(await $.ui.mount({ ...PANE, surface: 'terminal' }))
  expect(after).not.toContain('fix[A2]: Login timeout')
  expect(after).toContain('1 removed from the pane')
})

test('a subtask row offers no Remove section', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${RUNNING}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await box.find({ key: 'tree-hide' })).toBeFalsy()
  await box.unmount()
})

const opens = (runs: string[][]) => runs.filter(r => r[0] === 'OPEN').length
const FIRST = 'Run the session-flow skill. Your note: /home/u/proj/.session-flow-note/job/2-docs/NOTE.md\nStart this subtask.'

test('a session-flow first message opens the pane before the turn, even before the claim', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { mine: () => false })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  expect(opens(runs)).toBe(0)
  await $.prompt.submit({ text: FIRST } as never)
  expect(opens(runs)).toBe(1)
  // Once per chat: a second session-flow message (a wake) does not open it again.
  await $.prompt.submit({ text: FIRST } as never)
  expect(opens(runs)).toBe(1)
})

test('an ordinary prompt does not open the pane', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { mine: () => false })
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'Fix the login bug please.' } as never)
  expect(opens(runs)).toBe(0)
})

test('a new job: the pane opens right after flow.py new gives this chat a note', async ($, on) => {
  const runs: string[][] = []
  let mine = false
  engine(on, runs, { mine: () => mine })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls -la' })
  expect(opens(runs)).toBe(0)
  mine = true
  await $.tool.call({ tool: 'Bash', command: 'python3 "/x/skills/session-flow/scripts/flow.py" new "/home/u/proj" "Dark mode" --type feature' })
  expect(opens(runs)).toBe(1)
})

test('a chat that already owns a live note opens the pane at session start', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'desktop', isInteractive: true })
  expect(opens(runs)).toBe(1)
})

test('an open that waits undrawn says how to show the pane', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { mine: () => false, placed: false })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: FIRST } as never)
  expect(runs.some(r => r[0] === 'TOAST' && String(r[1]).includes('/flow'))).toBe(true)
})

test('with the pane set to manual, nothing opens it by itself', { options: { tree_pane: 'manual' } }, async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: FIRST } as never)
  await $.tool.call({ tool: 'Bash', command: 'python3 flow.py claim "/home/u/proj/.session-flow-note/job/NOTE.md"' })
  expect(opens(runs)).toBe(0)
})

test('a pending note shows its suggested model; a pick runs flow.py model on it', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { firstDone: true })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${NEXT}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await texts(box)).toContain('Model: Sonnet 5.5 · low (suggested: docs, M)')
  expect(await box.find({ key: 'tree-model-reset' })).toBeFalsy()
  await box.press({ key: 'tree-model-opus' })
  expect(runs.find(r => r.includes('model'))?.slice(-3)).toEqual(['model', NEXT, 'opus'])
  await box.press({ key: 'tree-effort' })
  expect(runs.filter(r => r.includes('model')).pop()?.slice(-1)).toEqual(['medium'])
  await box.unmount()
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // The action box says what flow.py stored (wrapped to the pane's width).
  expect((await texts(after)).replace(/ \| /g, ' ')).toContain('Model: Opus 5.5 · medium (picked; suggested Sonnet 5.5 · low).')
  await after.unmount()
})

test('a finished note shows no model picker', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await allJobs($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tr:${SOLO}|@` })
  await ui.unmount()
  const box = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await box.find({ key: 'tree-model-opus' })).toBeFalsy()
  expect(await texts(box)).not.toContain('Model:')
  await box.unmount()
})

test('the Task tab shows only the job of this chat: its name, status and subtasks, no other job', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ key: 'tab-task' })).toBeDefined()
  expect(await ui.find({ key: 'tab-jobs' })).toBeDefined()
  expect(await ui.find({ key: 'tab-chat' })).toBeUndefined()
  const all = await texts(ui)
  expect(all).toContain('The job')
  expect(all).toContain('Waiting on 2')
  expect(all).toContain('feat[A1] · started 2026-12-01')
  expect(all).toContain('feat[A1|1]: Build it')
  expect(all).toContain('docs[A1|2]: Write docs')
  expect(all).not.toContain('Login timeout')
  // This chat is the job's mother chat: its to-do list sits right under the job.
  expect(all).toContain('To-do')
  expect(all.indexOf('To-do')).toBeLessThan(all.indexOf('Build it'))
  await ui.unmount()
  // All jobs still lists every job.
  await allJobs($)
  const every = await texts(await $.ui.mount({ ...PANE, surface: 'terminal' }))
  expect(every).toContain('fix[A2]: Login timeout')
})

test('a subtask chat shows the job it is under, with its to-do list under its own row', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { me: OTHER })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const call = $.tool.call as unknown as (i: Record<string, unknown>) => Promise<unknown>
  await call({ tool: 'TodoWrite', tool_use_id: 't1', todos: [
    { content: 'Read the code', status: 'completed', activeForm: 'r' },
    { content: 'Change the pane', status: 'in_progress', activeForm: 'c' },
    { content: 'Run the tests', status: 'pending', activeForm: 't' },
  ] })
  let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  let all = await texts(ui)
  expect(all).toContain('The job')
  expect(all).toContain('◂ you')
  expect(all).toContain('1 of 3')
  expect(all.indexOf('Build it')).toBeLessThan(all.indexOf('Read the code'))
  expect(all.indexOf('Run the tests')).toBeLessThan(all.indexOf('Write docs'))
  expect(all).not.toContain('Login timeout')
  const done = (await ui.findAll({ type: 'Text' })).find(t => t.text === 'Read the code') as { props?: Record<string, unknown> } | undefined
  expect(done?.props?.strikethrough).toBe(true)
  // The to-do header folds it.
  await ui.press({ key: 'sec-todo' })
  await ui.unmount()
  ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  all = await texts(ui)
  expect(all).toContain('To-do')
  expect(all).not.toContain('Change the pane')
  await ui.unmount()
})

test('a chat outside any job says so and still shows its to-do list', async ($, on) => {
  const runs: string[][] = []
  engine(on, runs, { me: 'cccccccc-0000-0000-0000-000000000000' })
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const all = await texts(await $.ui.mount({ ...PANE, surface: 'terminal' }))
  expect(all).toContain('not part of a session-flow job')
  expect(all).toContain('To-do')
  expect(all).not.toContain('The job')
})
