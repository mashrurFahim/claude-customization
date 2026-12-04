import { expect, mock, test } from 'claude-code/testing'

// The progress bar (modules/progress.tsx): fed by the plan tool and TodoWrite, falling back
// to the note's subtasks; switched by config.json -> modules.progress. Nothing of helper-desk.

type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]

const SID = 'sess-progress-1'
const PLAN_FILE = `/home/u/.claude/session-flow/plan/${SID}.json`
const CONFIG = '/home/u/.claude/session-flow/config.json'

const ran = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

const TREE = {
  generatedAt: 'x',
  projects: [
    {
      name: 'proj',
      path: '/home/u/proj',
      jobs: [
        {
          label: '', name: 'The job', type: 'feature', code: 'A1', title: '', started: '', hidden: false,
          note: '/n/NOTE.md', folder: '/home/u/proj', status: 'waiting', verdict: 'waiting', waitingOn: 2,
          sessions: [{ id: SID, iterm: '', verdict: 'waiting' }], done: 1, total: 4,
          children: [
            { label: '1', name: 'Build', status: 'done', verdict: 'finished', sessions: [], children: [] },
            { label: '2', name: 'Docs', status: 'working', verdict: 'running', sessions: [], children: [] },
            { label: '3', name: 'Ship', status: 'pending', verdict: 'pending', sessions: [], children: [] },
          ],
        },
      ],
    },
  ],
}

function rig(on: On, files: Record<string, string>, opts: { tree?: boolean } = {}) {
  const toasts: string[] = []
  const reads: string[] = []
  const counts = { composed: 0 }
  const specs: { name: string; description: string; isDeferred?: boolean }[] = []
  on('session.id', () => ({ value: SID }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => {
    reads.push(e.path)
    return { value: e.path in files }
  })
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', (_, e) => {
    if (e.argv[1] === '--version') return ran('Python 3.12.0')
    if (e.argv.includes('tree')) return opts.tree ? ran(JSON.stringify(TREE)) : { value: { exitCode: 1, stdout: '', stderr: 'no', isStdoutTruncated: false, isStderrTruncated: false } }
    return ran()
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text))
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('tool.register', (_, e) => {
    specs.push(e as never)
    return { value: { tool: 'mcp__session-flow__plan' } } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('prompt.compose', (_, e) => {
    counts.composed += 1
    return e as never
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  return { toasts, specs, clock, reads, counts }
}

const BAND = (surface: 'terminal' | 'desktop', bodyColumns = 80) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface,
    props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 20, bodyColumns, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

const steps4 = (done: number, live: boolean) =>
  ['Read the brief', 'Draft the outline', 'Build the slides', 'Check the deck'].map((text, i) => ({
    text,
    status: i < done ? 'completed' : i === done && live ? 'in_progress' : 'pending',
  }))

const call = ($: { tool: { call: unknown } }) => $.tool.call as unknown as (input: unknown) => Promise<{ result?: unknown }>
const start = ($: any, surface: 'terminal' | 'desktop') =>
  $.session.start({ cwd: '/home/u/proj', surface, isInteractive: true })

async function says(v: any, surface: string) {
  if (surface === 'desktop') return String((await v.find({ type: 'Svg' }))?.props.alt ?? '')
  return ((await v.findAll({ type: 'Text' })) as { text: string }[]).map(t => t.text).join(' ')
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the plan tool saves the plan, draws "2 of 4" and the dismiss button hides it (${surface})`, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files)
    await start($, surface)
    const said = await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'p1', title: 'Make the deck', steps: steps4(2, true) })
    await clock.settle()
    expect(String(said.result)).toBe('Plan saved: 2 of 4 steps done.')
    const saved = JSON.parse(files[PLAN_FILE]!) as { title: string; steps: { status: string; doneAt?: string }[] }
    expect(saved.title).toBe('Make the deck')
    expect(saved.steps.map(s => s.status)).toEqual(['completed', 'completed', 'in_progress', 'pending'])
    expect(typeof saved.steps[0]!.doneAt).toBe('string')

    const v = await $.ui.mount(BAND(surface))
    const text = await says(v, surface)
    expect(text).toContain('Make the deck')
    expect(text).toContain('Tasks 2/4')
    expect(text).toContain('50%')
    expect(await v.find({ type: 'Text', text: /^Now: Build the slides$/ })).toBeDefined()
    if (surface === 'terminal') expect((await v.findAll({ text: /^█$/ })).length).toBeGreaterThan(0)

    await v.press({ key: 'plan-dismiss' })
    expect(await v.find({ key: 'plan-row' })).toBeUndefined()
    await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'p2', title: 'Make the deck', steps: steps4(3, true) })
    await clock.settle()
    expect(await says(v, surface)).toContain('Tasks 3/4')
  })

  test(`TodoWrite on the main chat feeds the bar; a subagent's list stays out (${surface})`, async ($, on) => {
    const files: Record<string, string> = {}
    const { clock } = rig(on, files)
    await start($, surface)
    const todos = [
      { content: 'Pull the numbers', status: 'completed', activeForm: 'x' },
      { content: 'Write the summary', status: 'in_progress', activeForm: 'x' },
      { content: 'Send the link', status: 'pending', activeForm: 'x' },
    ]
    await call($)({ tool: 'TodoWrite', tool_use_id: 't0', todos, agentId: 'agent-x' })
    await clock.settle()
    expect(files[PLAN_FILE]).toBeUndefined()
    await call($)({ tool: 'TodoWrite', tool_use_id: 't1', todos })
    await clock.settle()
    const v = await $.ui.mount(BAND(surface))
    expect(await says(v, surface)).toContain('Tasks 1/3')
    expect(await v.find({ type: 'Text', text: /^Now: Write the summary$/ })).toBeDefined()
  })
}

test('a finished step toasts, a finished plan holds 20 s then goes, a new plan brings it back', async ($, on) => {
  const { clock, toasts } = rig(on, {})
  await start($, 'terminal')
  const plan = (steps: unknown, n: number) => call($)({ tool: 'mcp__session-flow__plan', tool_use_id: `p${n}`, title: 'Make the deck', steps })
  await plan(steps4(1, true), 1)
  await plan(steps4(2, true), 2)
  expect(toasts).toEqual(['Done: Draft the outline'])
  await plan(steps4(4, false), 3)
  expect(toasts[toasts.length - 1]).toBe('All 4 steps done.')
  const v = await $.ui.mount(BAND('terminal'))
  expect(await says(v, 'terminal')).toContain('100%')
  await clock.advance(19_000)
  expect(await v.find({ key: 'plan-row' })).toBeDefined()
  await clock.advance(1_500)
  expect(await v.find({ key: 'plan-row' })).toBeUndefined()
  await plan(steps4(0, true), 4)
  expect(await says(v, 'terminal')).toContain('Tasks 0/4')
})

test('the plan tool is one line behind ToolSearch: no system prompt section, no nudge in tool results', async ($, on) => {
  const { specs, counts } = rig(on, {})
  await start($, 'terminal')
  expect(specs).toHaveLength(1)
  expect(specs[0]!.name).toBe('plan')
  expect(specs[0]!.isDeferred).toBe(true)
  expect(specs[0]!.description.length).toBeLessThan(200)
  // Many tool calls, no plan: the result of an ordinary tool comes back untouched.
  const r = await call($)({ tool: 'Read', tool_use_id: 'r1', file_path: '/x' })
  expect(r).toEqual({ result: 'ok' })
  for (let i = 0; i < 12; i += 1) await call($)({ tool: 'Grep', tool_use_id: `g${i}`, pattern: 'x' })
  const last = await call($)({ tool: 'Read', tool_use_id: 'r2', file_path: '/x' })
  expect(last).toEqual({ result: 'ok' })
  expect(counts.composed).toBe(0)
})

test('with no plan, the bar shows the note\'s subtasks (done / all) and updates after a turn', async ($, on) => {
  const { clock } = rig(on, {}, { tree: true })
  await start($, 'terminal')
  await clock.settle()
  const v = await $.ui.mount(BAND('terminal'))
  expect(await says(v, 'terminal')).toContain('Tasks 1/3')
  expect(await says(v, 'terminal')).toContain('The job')
  expect(await v.find({ type: 'Text', text: /^Now: 2 Docs$/ })).toBeDefined()
  // A plan takes over from the fallback.
  await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'p1', title: 'Mine', steps: steps4(1, true) })
  expect(await says(v, 'terminal')).toContain('Tasks 1/4')
})

test('modules.progress false: no tool, no bar, no plan file, no tree read', async ($, on) => {
  const files: Record<string, string> = { [CONFIG]: JSON.stringify({ modules: { progress: false } }) }
  const { specs, clock } = rig(on, files, { tree: true })
  await start($, 'terminal')
  await clock.settle()
  expect(specs).toHaveLength(0)
  const said = await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'p1', title: 'x', steps: steps4(1, true) })
  expect(String(said.result)).toContain('off')
  await call($)({ tool: 'TodoWrite', tool_use_id: 't1', todos: [{ content: 'a', status: 'pending', activeForm: 'a' }] })
  expect(files[PLAN_FILE]).toBeUndefined()
  const v = await $.ui.mount(BAND('terminal'))
  expect(await v.find({ key: 'plan-row' })).toBeUndefined()
})

test('a resumed chat carries on with its saved plan', async ($, on) => {
  const files: Record<string, string> = {
    [PLAN_FILE]: JSON.stringify({ title: 'Saved', steps: [{ text: 'a', status: 'completed' }, { text: 'b', status: 'in_progress' }], updatedAt: 'x' }),
  }
  rig(on, files)
  await start($, 'terminal')
  const v = await $.ui.mount(BAND('terminal'))
  expect(await says(v, 'terminal')).toContain('Tasks 1/2')
})

test('helper-desk is not needed: nothing here reads its files or names its tool', async ($, on) => {
  const { reads } = rig(on, {})
  await start($, 'terminal')
  await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'p1', title: 'x', steps: steps4(1, true) })
  expect(reads.some(p => p.includes('helper-desk') || p.includes('mods-state') || p.includes('switches.json'))).toBe(false)
})
