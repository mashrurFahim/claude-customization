import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The Task tab's chat parts (until 1.16.0 the "This chat" tab): the to-do list, and the chat
// details (Helpers, Connectors, Context files, Skills and /cost), fed by the plugin's own hooks only. chat-inventory and helper-desk are not installed here.

const SID = '11111111-2222-3333-4444-555555555555'

const PANE = (surface: 'terminal' | 'desktop' = 'terminal') =>
  ({
    plugin: 'session-flow',
    component: 'Pane',
    requestId: 'session-flow-tree',
    surface,
    props: { title: 'Session flow', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  }) as never

const ran = (exitCode: number, stdout = '') => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

type Rig = { reads: string[]; agents: { id: string; description: string; type: string; status: string }[]; messages: unknown[] }

function engine(on: Parameters<TestBody>[1], o: Partial<Rig> = {}): Rig {
  const rig: Rig = { reads: [], agents: o.agents ?? [], messages: o.messages ?? [] }
  on('session.id', () => ({ value: SID }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => {
    rig.reads.push(e.path)
    return { value: false }
  })
  on('fs.read', (_, e) => {
    rig.reads.push(e.path)
    return { value: '' }
  })
  on('fs.write', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: {} }))
  mock.clock(on, { now: 1_000_000 })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'flow' } }))
  on('command.list', () => ({ value: [{ name: 'deploy', source: 'user' }] }) as never)
  on('tool.register', () => ({ value: { tool: 'plan' } }))
  on('session.usage', () =>
    ({
      value: {
        cost: { usd: 1.234 },
        context: {
          breakdown: {
            memoryFiles: [{ path: '/home/u/proj/CLAUDE.md' }, { path: '/home/u/.claude/skills/always/SKILL.md' }],
            skills: { skillFrontmatter: [{ name: 'deploy' }, { name: 'always' }] },
          },
        },
      },
    }) as never,
  )
  on('session.messages', () => ({ value: rig.messages }) as never)
  on('agent.list', () => ({ value: rig.agents }) as never)
  on('agent.spawn', () => ({ agentId: 'ag-1', model: 'claude-sonnet-5-5' }) as never)
  on('process.run', (_, e) => {
    if (e.argv[1] === '--version') return ran(0, 'Python 3.12.0')
    if (e.argv.includes('tree')) return ran(0, JSON.stringify({ generatedAt: 'x', projects: [] }))
    return ran(0)
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'ok' }))
  on('turn.complete', () => ({ text: '' }) as never)
  on('command.run', () => ({ text: '' }) as never)
  return rig
}

const call = ($: { tool: { call: unknown } }) => $.tool.call as unknown as (i: Record<string, unknown>) => Promise<{ result?: unknown }>
const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<readonly { text: string }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => t.text).join(' | ')

/** The Task tab, with every chat details section unfolded (they start folded). */
async function startOnChatTab($: Parameters<TestBody>[0]) {
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'flow', args: 'chat' } as never)
  const ui = await $.ui.mount(PANE())
  for (const key of ['sec-helpers', 'sec-connectors', 'sec-files', 'sec-skills']) await ui.press({ key })
  await ui.unmount()
}

test('the tab bar shows Task, All jobs, Replay and Settings; Task holds the chat details, folded', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  await call($)({ tool: 'Read', tool_use_id: 'r1', file_path: '/home/u/proj/a.ts' })
  const ui = await $.ui.mount(PANE())
  expect(await ui.find({ key: 'tab-task' })).toBeDefined()
  expect(await ui.find({ key: 'tab-jobs' })).toBeDefined()
  expect(await ui.find({ key: 'tab-chat' })).toBeUndefined()
  expect(await ui.find({ key: 'tab-replay' })).toBeDefined()
  expect(await ui.find({ key: 'tab-settings' })).toBeDefined()
  const all = await texts(ui)
  expect(all).toContain('To-do')
  expect(all).toContain('Chat details')
  expect(all).toContain('Connectors')
  expect(all).not.toContain('a.ts')
  await ui.unmount()
})

test('a narrow pane keeps the tab bar on one line: short labels, 1 apart', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
  const narrow = { ...(PANE() as unknown as { props: Record<string, unknown> }) }
  narrow.props = { ...narrow.props, bodyColumns: 32 }
  const ui = await $.ui.mount(narrow as never)
  const bar = await texts(ui)
  expect(bar).toContain('Jobs')
  expect(bar).not.toContain('All jobs')
  expect(bar).toContain('Set')
  await ui.unmount()
  const wide = await $.ui.mount(PANE())
  expect(await texts(wide)).toContain('All jobs')
  await wide.unmount()
})

test('connectors: MCP and CLI calls counted with a letter badge; the name opens its calls', async ($, on) => {
  engine(on)
  await startOnChatTab($)
  await call($)({ tool: 'mcp__notion__notion-search', tool_use_id: 'a', query: 'roadmap' })
  await call($)({ tool: 'mcp__notion__notion-fetch', tool_use_id: 'b', id: 'page-1' })
  await call($)({ tool: 'Bash', tool_use_id: 'c', command: 'gh pr list --limit 5' })
  // The plugin's own plan tool is not a connector.
  await call($)({ tool: 'mcp__session-flow__plan', tool_use_id: 'd', steps: [{ text: 'x', status: 'pending' }] })
  const ui = await $.ui.mount(PANE())
  const all = await texts(ui)
  expect(all).toContain('▸ Notion')
  expect(all).toMatch(/Notion.*\| 2 calls/)
  expect(all).toMatch(/GitHub.*\| 1 call\b/)
  expect(all).toContain(' N ')
  expect(all).not.toContain('Session Flow')
  await ui.press({ key: 'c:notion' })
  await ui.unmount()
  const open = await $.ui.mount(PANE())
  const calls = await texts(open)
  expect(calls).toContain('search')
  expect(calls).toContain('roadmap')
  await open.unmount()
})

test('context files, skills and the to-do list, with no plan file of another mod', async ($, on) => {
  const rig = engine(on)
  await startOnChatTab($)
  await call($)({ tool: 'Read', tool_use_id: 'r1', file_path: '/home/u/proj/src/app.ts' })
  await call($)({ tool: 'Read', tool_use_id: 'r2', file_path: '/home/u/.claude/projects/x/tool-results/big.txt' })
  await call($)({ tool: 'Skill', tool_use_id: 's1', skill: 'deploy' })
  await call($)({ tool: 'TodoWrite', tool_use_id: 't1', todos: [{ content: 'Write it', status: 'completed', activeForm: 'w' }, { content: 'Test it', status: 'in_progress', activeForm: 't' }] })
  await $.command.run({ command: 'deploy', args: '' } as never)
  const ui = await $.ui.mount(PANE())
  const all = await texts(ui)
  expect(all).toContain('app.ts')
  expect(all).not.toContain('big.txt')
  expect(all).toContain('CLAUDE.md')
  expect(all).toContain('auto')
  expect(all).toContain('deploy')
  expect(all).toContain('2 uses')
  expect(all).toContain('always loaded')
  expect(all).toContain('Test it')
  expect(all).toContain('1 of 2')
  expect(all).toContain('$1.23 this chat')
  await ui.unmount()
  expect(rig.reads.some(p => /mods-state|mods\/switches|helper-desk|chat-inventory/.test(p))).toBe(false)
})

test('helpers: one line per subagent with its live step, model and tokens; done when its turn ends', async ($, on) => {
  engine(on)
  await startOnChatTab($)
  await ($.agent.spawn as unknown as (i: unknown) => Promise<unknown>)({ prompt: 'p', description: 'Find the bug', subagentType: 'Explore', model: 'claude-sonnet-5-5' })
  await call($)({ tool: 'Read', tool_use_id: 'h1', agentId: 'ag-1', file_path: '/home/u/proj/src/pane.tsx' })
  let ui = await $.ui.mount(PANE())
  let all = await texts(ui)
  expect(all).toContain('Find the bug')
  expect(all).toContain('Reading pane.tsx')
  expect(all).toContain('Sonnet 5.5')
  expect(all).toContain('1 working')
  await ui.unmount()
  await ($.turn.complete as unknown as (i: unknown) => Promise<unknown>)({
    agentId: 'ag-1',
    reason: 'answer',
    answer: 'found it',
    durationMs: 5000,
    isAborted: false,
    turnId: 'turn-1',
    usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 500 },
  })
  ui = await $.ui.mount(PANE())
  all = await texts(ui)
  expect(all).toContain('✓')
  expect(all).toContain('42K')
  expect(all).toContain('0 working')
  expect(all).toContain('subagent tokens')
  await ui.unmount()
})

test('a folded section stays folded; Hide closes the pane and /flow shows it again', async ($, on) => {
  engine(on)
  await startOnChatTab($)
  await call($)({ tool: 'Read', tool_use_id: 'r1', file_path: '/home/u/proj/a.ts' })
  const ui = await $.ui.mount(PANE())
  await ui.press({ key: 'sec-files' })
  await ui.unmount()
  const folded = await $.ui.mount(PANE())
  const all = await texts(folded)
  expect(all).toContain('Context files')
  expect(all).not.toContain('a.ts')
  await folded.press({ key: 'pane-hide' })
  await folded.unmount()
  const said = await $.command.run({ command: 'flow', args: '' } as never)
  expect(String((said as { text?: string }).text)).toContain('Opened')
})

test('a resumed chat counts what its messages already used', async ($, on) => {
  engine(on, {
    messages: [
      { role: 'user', text: '/deploy now', toolUses: [] },
      { role: 'assistant', text: '', toolUses: [{ tool: 'mcp__slack__slack_send_message', tool_use_id: 'm1', input: { channel: '#dev' } }] },
    ],
  })
  await startOnChatTab($)
  const ui = await $.ui.mount(PANE())
  const all = await texts(ui)
  expect(all).toContain('Slack')
  expect(all).toContain('deploy')
  await ui.unmount()
})
