import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { CallRow, ChatInventory, ConnectorRow, FileRow, HelperRow, SkillRow } from '../../types'
import type { SlotEvent, SlotUi } from '../band/slots'
import { moduleOn } from '../core/config'
import { homeDir } from '../core/platform'
import { log } from '../core/log'
import { ACCENT, BAD, GOOD, INFO, ON_COLOR, clip, plural, wrapLines } from './common'
import { connectorName as nameOf, splitTool } from './connectors'

// The Task tab's parts that come from this chat (until 1.16.0 the "This chat" tab):
// - todoDrawer: this chat's to-do list, drawn by jobs.tsx under this chat's row in the job, one
//   fold (open by default), done steps struck through, the current one bold.
// - drawDetails: what this chat used and what runs for it, in sections folded by default.
// Ported and merged from two benAI mods, so neither needs to be installed:
// - chat-inventory 0.5.0: To-do (the progress module's plan: the plan tool, TodoWrite,
//   TaskCreate/TaskUpdate), Connectors (MCP servers and CLI tools in Bash, with call counts and
//   a letter badge, no logo pack), Context files (CLAUDE.md, memory, files read) in a 10-row
//   window, Skills with counts. Folded sections and Hide are kept per chat in $.state.
// - helper-desk 0.5.0: Helpers, one line per subagent (its live step, model, effort, tokens; no
//   pets, no cards), and the chat's /cost dollars in the tab's header.
// The engine allows one handler per event without a matcher, so register.tsx calls the exported
// functions from its own tool.call, turn.step, turn.complete, agent.spawn and command.run.

const MAX_ROWS = 40
const MAX_CALLS = 60
const FILE_WINDOW = 10
const FILE_STEP = 5
export const SECTIONS = ['todo', 'helpers', 'connectors', 'files', 'skills'] as const
const NO_PLAN = 'No to-do list yet.'
/** Sections folded until pressed (the to-do list is open until pressed). */
const FOLDED_FIRST = ['helpers', 'connectors', 'files', 'skills']
// The plugin's own tools are not connectors.
const OWN_SERVERS = /^(session-flow|plugin_session-flow_.*)$/

const EMPTY: ChatInventory = { connectors: [], files: [], skills: [] }
// The progress module's plan (modules/progress.tsx writes it under the same key).
const todoAtom = atom({ plugin: 'session-flow', key: 'todo' } as const, null as { title: string; steps: { text: string; status: 'pending' | 'in_progress' | 'completed' }[] } | null)
const invAtom = atom({ plugin: 'session-flow', key: 'inv' } as const, EMPTY)
const helpersAtom = atom({ plugin: 'session-flow', key: 'helpers' } as const, [] as HelperRow[])
const costAtom = atom({ plugin: 'session-flow', key: 'cost' } as const, null as number | null)
const foldedAtom = atom({ plugin: 'session-flow', key: 'folded' } as const, FOLDED_FIRST as string[])
const fileTopAtom = atom({ plugin: 'session-flow', key: 'fileTop' } as const, 0)
const openConnAtom = atom({ plugin: 'session-flow', key: 'openConn' } as const, '')

let home = ''
let seq = 0
const seen = new Set<string>()
const strangers = new Set<string>()
let skillNames = new Set<string>()

// ---------- What a tool call adds ----------

const CLI_RE = /(?:^|[;&|(\n`]|\bdo\b|\bthen\b|\$\()\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(gws|gh|vercel|firecrawl|youtube-pp-cli|browser-harness|agent-browser)\b([^;&|\n`)]*)/g
const GWS: Record<string, string> = { gmail: 'Gmail', calendar: 'Google Calendar', drive: 'Google Drive', sheets: 'Google Sheets', docs: 'Google Docs' }
const CLI_NAME: Record<string, string> = {
  gh: 'GitHub',
  vercel: 'Vercel',
  firecrawl: 'Firecrawl',
  'youtube-pp-cli': 'YouTube',
  'browser-harness': 'Browser',
  'agent-browser': 'Browser',
}
const ARG_KEYS = [
  'query', 'q', 'search', 'keyword', 'url', 'file_path', 'path', 'name', 'title', 'subject', 'id', 'email', 'channel', 'prompt', 'skill', 'command',
]
const NOT_ARGS = new Set(['tool', 'tool_use_id', 'agentId', 'hook_event_name', 'session_id', 'transcript_path', 'cwd', 'permission_mode', 'surface'])

const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const base = (p: string) => (/^[~/.]/.test(p) && p.includes('/') ? p.slice(p.replace(/\/+$/, '').lastIndexOf('/') + 1) : p)

/** The friendly connector name for an MCP tool; '' for a tool that is not a connector's. */
export function connectorOf(tool: string): string {
  if (!tool.startsWith('mcp__')) return ''
  const { server, name } = splitTool(tool)
  if (!server || server.startsWith('ccd_') || OWN_SERVERS.test(server)) return ''
  return nameOf(server, name)
}

/** "notion-search" for Notion reads "search". */
function humanTool(tool: string, name: string): string {
  const raw = tool.split('__').slice(2).join('__') || tool
  const words = raw.split(/[-_\s]+/).filter(Boolean).map(w => w.toLowerCase())
  const own = new Set([keyOf(name), ...name.toLowerCase().split(/\s+/)])
  while (words.length > 1 && own.has(words[0]!)) words.shift()
  return words.join(' ')
}

function summaryOf(input: Record<string, unknown>): string {
  for (const k of ARG_KEYS) {
    const v = input[k]
    if (typeof v === 'string' && v.trim()) return clip(base(v), 60)
    if (typeof v === 'number') return String(v)
  }
  for (const [k, v] of Object.entries(input)) {
    if (!NOT_ARGS.has(k) && typeof v === 'string' && v.trim()) return clip(base(v), 60)
  }
  return ''
}

type CallHit = { kind: 'connector'; name: string; call: Omit<CallRow, 'at'> }
type Hit = CallHit | { kind: 'file' | 'skill'; name: string; always?: boolean }

/** Connector calls inside one Bash command line (gws, gh, vercel, firecrawl ...). */
export function cliHits(command: string): CallHit[] {
  const out: CallHit[] = []
  const done = new Set<string>()
  for (const m of command.matchAll(CLI_RE)) {
    const cmd = m[1]!
    const rest = m[2] ?? ''
    let name = CLI_NAME[cmd] ?? ''
    let tool = /^\s*([a-z][a-z-]*)/.exec(rest)?.[1]?.replace(/-/g, ' ') ?? 'run'
    if (cmd === 'gws') {
      const svc = /^\s*([a-z]+)/.exec(rest)?.[1] ?? ''
      name = GWS[svc] ?? 'Google Workspace'
      const words = rest.trim().split(/\s+/).filter(w => /^[a-z][a-zA-Z]*$/.test(w))
      tool = (GWS[svc] ? words.slice(1) : words).slice(0, 3).join(' ') || svc || 'run'
    }
    if (cmd === 'browser-harness' || cmd === 'agent-browser') tool = 'run script'
    const url = /https?:\/\/\S+/.exec(rest)?.[0]
    const summary = url ? clip(url, 60) : ''
    const id = `${name}|${tool}|${summary}`
    if (done.has(id)) continue
    done.add(id)
    out.push({ kind: 'connector', name, call: { tool, summary, cli: true } })
  }
  return out
}

/** What one tool call adds to the lists. */
export function hitsOf(tool: string, input: Record<string, unknown>): Hit[] {
  const connector = connectorOf(tool)
  if (connector) return [{ kind: 'connector', name: connector, call: { tool: humanTool(tool, connector), summary: summaryOf(input), cli: false } }]
  if (tool === 'Bash' && typeof input.command === 'string') return cliHits(input.command)
  if (tool === 'Read' && typeof input.file_path === 'string') {
    const fp = input.file_path
    const skill = /\/([^/]+)\/SKILL\.md$/.exec(fp)
    if (skill) return [{ kind: 'skill', name: skill[1]! }]
    // Claude's own spill files are not context the person gave it.
    if (/\/tool-results\/|^\/private\/tmp\/|^\/tmp\/|\/\.claude\/projects\/[^/]+\/[0-9a-f-]{36}\//.test(fp)) return []
    return [{ kind: 'file', name: fp }]
  }
  if (tool === 'Skill' && typeof input.skill === 'string' && input.skill) return [{ kind: 'skill', name: input.skill.replace(/^\//, '') }]
  return []
}

function bumpConnector(rows: ConnectorRow[], hit: CallHit, at: number, time: number): ConnectorRow[] {
  const key = keyOf(hit.name)
  const old = rows.find(r => r.key === key)
  const calls = [...(old?.calls ?? []), { ...hit.call, at: time }].slice(-MAX_CALLS)
  return [
    ...rows.filter(r => r.key !== key),
    { key, name: hit.name, count: (old?.count ?? 0) + 1, seq: at, cli: (old?.cli ?? false) || hit.call.cli, mcp: (old?.mcp ?? false) || !hit.call.cli, calls },
  ]
}

function bumpSkill(rows: SkillRow[], name: string, at: number, always: boolean): SkillRow[] {
  const old = rows.find(r => r.name === name)
  const rest = rows.filter(r => r.name !== name)
  if (always) return [...rest, { name, count: old?.count ?? 0, seq: old?.seq ?? at, always: true }]
  return [...rest, { name, count: (old?.count ?? 0) + 1, seq: at, always: old?.always ?? false }]
}

type Stamped = { hit: Hit; at: number; time: number }

/** The lists after some hits, oldest first. */
export function applyHits(list: ChatInventory, hits: Stamped[]): ChatInventory {
  let { connectors, files, skills } = list
  for (const { hit, at, time } of hits) {
    if (hit.kind === 'connector') connectors = bumpConnector(connectors, hit as CallHit, at, time)
    else if (hit.kind === 'skill') skills = bumpSkill(skills, hit.name, at, hit.always === true)
    else files = [...files.filter(f => f.path !== hit.name), { path: hit.name, auto: false, seq: at }]
  }
  return { connectors, files, skills }
}

async function record($: EngineInterface, id: string, hits: Hit[]) {
  if (!hits.length) return
  if (id) {
    if (seen.has(id)) return
    seen.add(id)
  }
  const time = await $.clock.now()
  const stamped = hits.map(hit => ({ hit, at: (seq += 1), time }))
  await update($, invAtom, list => applyHits(list, stamped))
}

// ---------- Skills and context files the chat loaded ----------

async function loadSkillNames($: EngineInterface) {
  try {
    const usage = await $.session.usage({ breakdown: 'summary' })
    const names = new Set<string>()
    for (const s of usage.context.breakdown?.skills?.skillFrontmatter ?? []) names.add(s.name)
    if (names.size) skillNames = names
  } catch {
    // No breakdown: the command list answers instead.
  }
}

async function isSkill($: EngineInterface, name: string) {
  if (!skillNames.size) await loadSkillNames($)
  if (skillNames.size) return skillNames.has(name)
  const cmds = await $.command.list()
  return cmds.some(c => c.name === name && c.source === 'user')
}

const skillOfPath = (p: string) => /\/([^/]+)\/SKILL\.md$/.exec(p)?.[1] ?? ''

/** CLAUDE.md and memory files loaded at start ("auto"); a SKILL.md among them is an always-loaded skill. */
async function loadMemoryFiles($: EngineInterface) {
  const b = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
  if (!b) return
  for (const s of b.skills?.skillFrontmatter ?? []) skillNames.add(s.name)
  const all = b.memoryFiles.map(m => m.path).filter(Boolean)
  const skills = all.map(skillOfPath).filter(Boolean)
  const paths = all.filter(p => !skillOfPath(p))
  if (!paths.length && !skills.length) return
  await update($, invAtom, list => {
    const have = new Set(list.files.map(f => f.path))
    const added: FileRow[] = paths.filter(p => !have.has(p)).map((p, i) => ({ path: p, auto: true, seq: -1000 + i }))
    const files = list.files.map(f => (paths.includes(f.path) ? { ...f, auto: true } : f))
    let rows = list.skills
    skills.forEach((name, i) => {
      rows = bumpSkill(rows, name, -2000 + i, true)
    })
    return { ...list, files: [...files, ...added], skills: rows }
  })
}

const SLASH_RE = /<command-name>\/?([\w:.-]+)<\/command-name>|^\/([\w:.-]+)/

/** A resumed or reloaded chat: count what its messages already used. */
async function seed($: EngineInterface) {
  const main = await $.session.messages()
  const hits: Stamped[] = []
  for (const m of main) {
    if (m.role === 'user' && typeof m.text === 'string') {
      const found = SLASH_RE.exec(m.text.trim())
      const name = found?.[1] ?? found?.[2]
      if (name && (await isSkill($, name))) hits.push({ hit: { kind: 'skill', name }, at: (seq += 1), time: 0 })
    }
    for (const u of m.toolUses) {
      if (seen.has(u.tool_use_id)) continue
      const found = hitsOf(u.tool, u.input)
      if (!found.length) continue
      seen.add(u.tool_use_id)
      for (const hit of found) hits.push({ hit, at: (seq += 1), time: 0 })
    }
  }
  if (hits.length) await update($, invAtom, list => applyHits(list, hits))
}

// ---------- Helpers (subagents) and cost ----------

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }
const usageTotal = (u: Usage) => u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens

/** "claude-sonnet-5-5" reads "Sonnet 5.5". */
export function shortModel(model: string) {
  const hit = /(opus|sonnet|haiku|fable)(?:[-_ ](\d+))?(?:[-_.](\d+))?/i.exec(model)
  if (!hit) return model
  const fam = hit[1]![0]!.toUpperCase() + hit[1]!.slice(1).toLowerCase()
  return hit[2] ? `${fam} ${hit[2]}${hit[3] ? `.${hit[3]}` : ''}` : fam
}

export function tokenText(n: number) {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 1000)}K`
  return `${(n / 1_000_000).toFixed(1)}M`
}

/** A helper's step in plain words: "Reading pane.tsx", "Notion: search". */
export function liveStep(tool: string, args: Record<string, unknown>): string {
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string).replace(/\s+/g, ' ').trim() : '')
  const conn = connectorOf(tool)
  if (conn) return `${conn}: ${humanTool(tool, conn)}`
  switch (tool) {
    case 'Read':
      return `Reading ${base(s('file_path')) || 'a file'}`
    case 'Write':
      return `Writing ${base(s('file_path')) || 'a file'}`
    case 'Edit':
    case 'MultiEdit':
      return `Editing ${base(s('file_path')) || 'a file'}`
    case 'Grep':
    case 'Glob':
      return s('pattern') ? `Searching for "${clip(s('pattern'), 30)}"` : 'Searching files'
    case 'Bash':
      return `Running: ${s('description') || clip(s('command'), 50) || 'a command'}`
    case 'WebSearch':
      return `Searching the web: ${s('query')}`
    case 'WebFetch':
      return 'Opening a web page'
    case 'Skill':
      return `Using the ${s('skill') || 'a'} skill`
    case 'Agent':
    case 'Task':
      return `Starting a subagent${s('description') ? `: ${s('description')}` : ''}`
    default:
      return `Using ${tool}`
  }
}

async function setHelper($: EngineInterface, id: string, change: (h: HelperRow) => HelperRow) {
  await update($, helpersAtom, list => list.map(h => (h.id === id ? change(h) : h)))
}

async function addHelper($: EngineInterface, id: string, description: string, type: string, model: string) {
  const now = await $.clock.now()
  await update($, helpersAtom, list => {
    const known = list.find(h => h.id === id)
    if (known)
      return list.map(h =>
        h.id === id ? { ...h, description: description || h.description, type: type || h.type, model: h.model || model } : h,
      )
    const row: HelperRow = {
      id,
      description: description || 'Subagent',
      type: type || 'subagent',
      model,
      effort: '',
      phase: 'working',
      live: 'Getting started',
      count: 0,
      tokens: 0,
      turnTokens: 0,
      hasUsage: false,
      startedAt: now,
      endedAt: 0,
    }
    return [...list, row]
  })
}

/** A loop whose spawn was missed (a reload, a race): take it from $.agent.list(). */
async function adopt($: EngineInterface, id: string) {
  if (strangers.has(id) || (await read($, helpersAtom)).some(h => h.id === id)) return
  const a = (await $.agent.list()).find(x => x.id === id)
  if (!a) {
    // The engine's own forks carry ids no list names: leave them out.
    strangers.add(id)
    return
  }
  await addHelper($, id, a.description, a.type, '')
}

async function readCost($: EngineInterface) {
  try {
    const u = await $.session.usage()
    const usd = typeof u.cost?.usd === 'number' ? u.cost.usd : null
    await update($, costAtom, () => usd)
  } catch {
    // No cost ledger here: the header shows no dollars.
  }
}

// ---------- Called from register.tsx ----------

/** session.start: count what a resumed chat used, its memory files and its cost. */
export async function startChatTab($: EngineInterface) {
  home = await homeDir($)
  void seed($).catch(err => log($, `this chat seed: ${String(err)}`))
  void loadMemoryFiles($).catch(err => log($, `this chat memory: ${String(err)}`))
  await readCost($)
}

/** tool.call, after the call ran: count it, and move a helper's live step. */
export async function chatTool($: EngineInterface, e: any, ran: unknown) {
  if (!moduleOn('inventory')) return
  if ((ran as { deny?: unknown } | undefined)?.deny !== undefined) return
  const call = e as Record<string, unknown> & { tool: string; tool_use_id?: string; agentId?: string }
  await record($, String(call.tool_use_id ?? ''), hitsOf(call.tool, call))
  const id = call.agentId
  if (!id) return
  await adopt($, id)
  const live = liveStep(call.tool, call)
  await setHelper($, id, h => ({ ...h, count: h.count + 1, live, phase: 'working', endedAt: 0 }))
}

/** command.run: a typed slash command that is a skill counts as a use. */
export async function chatCommand($: EngineInterface, command: string) {
  if (!moduleOn('inventory')) return
  if (command && command !== 'flow' && command !== 'flow-tree' && (await isSkill($, command))) await record($, '', [{ kind: 'skill', name: command }])
}

/** agent.spawn, after it ran: a new helper row. */
export async function chatSpawn($: EngineInterface, e: any, r: unknown) {
  if (!moduleOn('inventory')) return
  const id = (r as { agentId?: string } | undefined)?.agentId
  if (!id) return
  await addHelper($, id, String(e.description ?? ''), String(e.subagentType ?? ''), shortModel(String(e.model ?? (r as { model?: string }).model ?? '')))
}

/** turn.step of a helper: its model, effort and tokens so far. */
export async function chatStep($: EngineInterface, e: any, r: unknown) {
  if (!moduleOn('inventory')) return
  const id = e.agentId as string | undefined
  if (!id) return
  await adopt($, id)
  const usage = ((r as { usage?: Usage } | undefined)?.usage ?? null) as Usage | null
  const model = e.model ? shortModel(String(e.model)) : ''
  const effort = e.effort === undefined ? '' : String(e.effort)
  await setHelper($, id, h => ({
    ...h,
    model: model || h.model,
    effort: effort || h.effort,
    turnTokens: h.turnTokens + (usage ? usageTotal(usage) : 0),
    hasUsage: h.hasUsage || !!usage,
  }))
}

/** turn.complete: a helper's turn ends it (done or failed); the main chat's refreshes the cost. */
export async function chatTurn($: EngineInterface, e: any) {
  if (!moduleOn('inventory')) return
  const id = e.agentId as string | undefined
  const now = await $.clock.now()
  if (id) {
    const usage = (e.usage ?? null) as Usage | null
    const failed = e.reason === 'error' || e.reason === 'refusal' || e.isAborted === true
    await setHelper($, id, h => ({
      ...h,
      tokens: h.tokens + (usage ? usageTotal(usage) : h.turnTokens),
      turnTokens: 0,
      hasUsage: h.hasUsage || !!usage,
      phase: failed ? 'failed' : 'done',
      endedAt: now,
    }))
    return
  }
  await readCost($)
  // A helper whose own turn.complete was missed: the agent list says it ended.
  const list = await read($, helpersAtom)
  if (!list.some(h => h.phase === 'working')) return
  const agents = await $.agent.list().catch(() => [])
  for (const a of agents) {
    const phase = a.status === 'completed' || a.status === 'idle' ? 'done' : a.status === 'failed' || a.status === 'killed' ? 'failed' : null
    if (phase) await setHelper($, a.id, h => (h.phase === 'working' ? { ...h, phase, endedAt: now } : h))
  }
}

/** The tab's presses: sec-<id> folds a section, c:<key> opens a connector's calls, files-up/down. */
export async function pressChat($: EngineInterface, element: string) {
  if (element.startsWith('sec-')) {
    const id = element.slice(4)
    await update($, foldedAtom, cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]))
    return true
  }
  if (element.startsWith('c:')) {
    const key = element.slice(2)
    await update($, openConnAtom, cur => (cur === key ? '' : key))
    return true
  }
  if (element === 'files-up' || element === 'files-down') {
    const total = (await read($, invAtom)).files.length
    const last = Math.max(0, total - FILE_WINDOW)
    const by = element === 'files-up' ? -FILE_STEP : FILE_STEP
    await update($, fileTopAtom, cur => Math.min(last, Math.max(0, Math.min(cur, last) + by)))
    return true
  }
  return false
}

// ---------- The tab ----------

const newest = <T extends { seq: number }>(rows: T[]) => [...rows].sort((a, b) => b.seq - a.seq)
const tilde = (p: string) => (home && p.startsWith(home) ? `~${p.slice(home.length)}` : p)
const pad = (n: number) => String(n).padStart(2, '0')
const clockTime = (ms: number) => {
  if (!ms) return ''
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const duration = (ms: number) => {
  const t = Math.max(0, Math.floor(ms / 1000))
  return t >= 3600 ? `${Math.floor(t / 3600)}h${pad(Math.floor((t % 3600) / 60))}` : `${Math.floor(t / 60)}:${pad(t % 60)}`
}

/** This chat's to-do list, as rows for the Task tab: `guide` is the tree guide to its left
 *  (so it sits under this chat's row). The header folds it; done steps are struck through. */
export async function todoDrawer($: EngineInterface, ui: SlotUi, width: number) {
  const { Box, Text, Button } = ui
  const plan = await read($, todoAtom)
  const open = !(await read($, foldedAtom)).includes('todo')
  const steps = plan?.steps ?? []
  const doneCount = steps.filter(st => st.status === 'completed').length
  return (guide: string): unknown[] => {
    const cols = Math.max(8, width - guide.length - 4)
    const lead = (key: string, text: string) => <Box key={key} width={guide.length} flexShrink={0}><Text dimColor>{text}</Text></Box>
    const head = (
      <Box key="todo-h" flexDirection="row" width={width} height={1}>
        {guide ? lead('g', guide) : null}
        <Button key="sec-todo" plain onPress={() => undefined}>
          <Text wrap="truncate-end">
            <Text color={ACCENT}>{open ? '▾ ' : '▸ '}</Text>
            <Text bold>To-do</Text>
            {steps.length ? <Text dimColor>{`  ${doneCount} of ${steps.length}`}</Text> : null}
          </Text>
        </Button>
      </Box>
    )
    if (!open) return [head]
    if (!steps.length)
      return [
        head,
        <Box key="todo-none" flexDirection="row" width={width}>
          {guide ? lead('g', guide) : null}
          <Text dimColor wrap="truncate-end">{`  ${NO_PLAN}`}</Text>
        </Box>,
      ]
    return [
      head,
      ...steps.map((st, i) => {
        const done = st.status === 'completed'
        const cur = st.status === 'in_progress'
        return (
          <Box key={`todo:${i}`} flexDirection="row" width={width} flexShrink={0}>
            {guide ? lead('g', guide) : null}
            <Box width={4} flexShrink={0}>
              {done ? <Text color={GOOD}>{'  ✓'}</Text> : cur ? <Text color={ACCENT}>{'  ●'}</Text> : <Text dimColor>{'  ○'}</Text>}
            </Box>
            <Box flexDirection="column" width={cols} flexShrink={0}>
              {wrapLines(st.text, cols).map((line, j) => (
                <Text key={`l${j}`} wrap="truncate-end" dimColor={done} strikethrough={done} bold={cur} color={cur ? ACCENT : undefined}>
                  {line}
                </Text>
              ))}
            </Box>
          </Box>
        )
      }),
    ]
  }
}

/** The chat details under the task: helpers, connectors, files, skills, cost (each folds). */
export async function drawDetails($: EngineInterface, e: SlotEvent, ui: SlotUi, width: number) {
  const { Box, Text, Button } = ui
  const inner = width - 4
  const list = await read($, invAtom)
  const folded = await read($, foldedAtom)
  const open = await read($, openConnAtom)
  const helpers = await read($, helpersAtom)
  const cost = await read($, costAtom)
  // The clock only when a helper runs (its live duration).
  const now = helpers.some(hp => hp.phase === 'working') ? await $.clock.now() : 0

  const row = (key: string, left: unknown, right: unknown) => (
    <Box key={key} flexDirection="row" justifyContent="space-between" width={inner} height={1} gap={1}>
      <Box flexShrink={1} flexGrow={1} height={1} overflow="hidden">
        {left as never}
      </Box>
      {right ? <Box flexShrink={0}>{right as never}</Box> : null}
    </Box>
  )
  const none = <Text dimColor>None used yet</Text>
  const section = (key: string, title: string, right: string, body: unknown) => {
    const isOpen = !folded.includes(key)
    return (
      <Box key={key} flexDirection="column" borderStyle="round" paddingX={1} width={width} flexShrink={0}>
        <Box key="h" flexDirection="row" justifyContent="space-between" width={inner}>
          <Button key={`sec-${key}`} plain onPress={() => undefined}>
            <Text color={ACCENT}>{isOpen ? '▾ ' : '▸ '}</Text>
            <Text bold>{title}</Text>
          </Button>
          {right ? <Text dimColor>{right}</Text> : null}
        </Box>
        {isOpen ? (body as never) : null}
      </Box>
    )
  }
  const capped = <T,>(rows: T[], draw: (r: T, i: number) => unknown) => {
    const shown = rows.slice(0, MAX_ROWS)
    const more = rows.length - shown.length
    return [...shown.map(draw), more > 0 ? <Text key="more" dimColor>{`+${more} more`}</Text> : null] as never
  }

  // Helpers: one line each, newest first.
  const helperRows = [...helpers].reverse()
  const working = helpers.filter(hp => hp.phase === 'working').length
  const helperBody = helperRows.length
    ? capped(helperRows, hp => {
        const live = hp.phase === 'working'
        const mark = live ? '●' : hp.phase === 'done' ? '✓' : '✗'
        const color = live ? ACCENT : hp.phase === 'done' ? GOOD : BAD
        const tokens = hp.hasUsage ? tokenText(hp.tokens + hp.turnTokens) : ''
        const meta = [hp.model, hp.effort, tokens, live ? '' : duration(hp.endedAt - hp.startedAt)].filter(Boolean).join(' · ')
        return row(
          `hp:${hp.id}`,
          <Text wrap="truncate-end">
            <Text color={color}>{`${mark} `}</Text>
            <Text bold={live}>{hp.description}</Text>
            <Text dimColor>{`  ${live ? hp.live : `${plural(hp.count, 'step')}`}`}</Text>
          </Text>,
          meta ? <Text dimColor>{live ? `${meta} · ${duration(now - hp.startedAt)}` : meta}</Text> : null,
        )
      })
    : <Text dimColor>No subagents yet</Text>
  const helperTokens = helpers.reduce((n, hp) => n + hp.tokens + hp.turnTokens, 0)

  // Connectors: a letter badge, the name (press: its calls), the call count.
  const conns = newest(list.connectors)
  const badge = (c: ConnectorRow) => (
    <Box backgroundColor={ACCENT} width={3} height={1} flexShrink={0}>
      <Text color={ON_COLOR} bold>{` ${(c.name[0] ?? '?').toUpperCase()} `}</Text>
    </Box>
  )
  const callList = (c: ConnectorRow) => {
    const calls = [...c.calls].reverse()
    return (
      <Box key={`calls:${c.key}`} flexDirection="column" width={inner}>
        {capped(calls, (call: CallRow, i) =>
          row(
            `call:${c.key}:${i}`,
            <Text wrap="truncate-end">
              <Text dimColor>{'   '}</Text>
              {call.tool}
              {call.summary ? <Text dimColor>{`  ${call.summary}`}</Text> : null}
            </Text>,
            <Text dimColor>{`${call.cli ? 'CLI ' : ''}${clockTime(call.at)}`.trim() || ' '}</Text>,
          ),
        )}
      </Box>
    )
  }
  const connectorBody = conns.length
    ? conns.map(c => (
        <Box key={`r:${c.key}`} flexDirection="column" width={inner}>
          {row(
            `l:${c.key}`,
            <Box flexDirection="row" gap={1}>
              {badge(c)}
              <Button key={`c:${c.key}`} plain onPress={() => undefined}>
                <Text wrap="truncate-end">
                  {`${open === c.key ? '▾' : '▸'} ${c.name}`}
                  {c.cli && !c.mcp ? <Text dimColor> via CLI</Text> : c.cli ? <Text dimColor> MCP + CLI</Text> : null}
                </Text>
              </Button>
            </Box>,
            <Text color={ACCENT}>{plural(c.count, 'call')}</Text>,
          )}
          {open === c.key ? callList(c) : null}
        </Box>
      ))
    : none

  // Context files: a 10-row window; Up and Down move it.
  const files = newest(list.files)
  const fileRow = (f: FileRow) => {
    const cut = f.path.lastIndexOf('/')
    const full = tilde(cut > 0 ? f.path.slice(0, cut) : '/')
    const parts = full.split('/').filter(Boolean)
    const folder = full.length > 28 && parts.length > 1 ? `…/${parts[parts.length - 1]}` : full
    return row(
      `f:${f.path}`,
      <Text wrap="truncate-end">
        {f.path.slice(cut + 1)}
        <Text dimColor>{`  ${folder}`}</Text>
      </Text>,
      f.auto ? <Text color={INFO}>auto</Text> : null,
    )
  }
  const top = Math.min(await read($, fileTopAtom), Math.max(0, files.length - FILE_WINDOW))
  const windowed = files.slice(top, top + FILE_WINDOW)
  const fileBody = !files.length
    ? none
    : files.length <= FILE_WINDOW
      ? files.map(fileRow)
      : [
          <Box key="fwin" flexDirection="column" width={inner} height={FILE_WINDOW} overflow="hidden" flexShrink={0}>
            {windowed.map(fileRow)}
          </Box>,
          <Box key="fnav" flexDirection="row" justifyContent="space-between" width={inner} gap={1}>
            <Text dimColor wrap="truncate-end">{`${top + 1} to ${top + windowed.length} of ${files.length}`}</Text>
            <Box flexDirection="row" gap={1} flexShrink={0}>
              {top === 0 ? <Text dimColor>▴ Up</Text> : <Button key="files-up" plain onPress={() => undefined}>▴ Up</Button>}
              {top + FILE_WINDOW >= files.length ? <Text dimColor>▾ Down</Text> : <Button key="files-down" plain onPress={() => undefined}>▾ Down</Button>}
            </Box>
          </Box>,
        ]

  const skills = newest(list.skills)
  const skillBody = skills.length
    ? capped(skills, (s: SkillRow) =>
        row(
          `s:${s.name}`,
          <Text wrap="truncate-end">
            <Text color={ACCENT}>/</Text>
            {s.name}
          </Text>,
          <Text>
            {s.always ? <Text color={INFO}>always loaded</Text> : null}
            {s.always && s.count ? <Text dimColor>{'  '}</Text> : null}
            {s.count ? <Text dimColor>{plural(s.count, 'use')}</Text> : null}
          </Text>,
        ),
      )
    : none

  const head = [cost !== null ? `$${cost.toFixed(2)} this chat (/cost)` : '', helperTokens ? `${tokenText(helperTokens)} subagent tokens` : '']
    .filter(Boolean)
    .join(' · ')
  return (
    <Box flexDirection="column" width={width}>
      <Text key="dh" dimColor wrap="truncate-end">{`Chat details ${'─'.repeat(Math.max(2, width - 14))}`}</Text>
      {head ? <Text key="cost" dimColor wrap="truncate-end">{head}</Text> : null}
      <Box key="dgap" height={1} flexShrink={0} />
      <Box key="dsecs" flexDirection="column" gap={1} width={width}>
        {section('helpers', 'Helpers', helpers.length ? `${working} working · ${helpers.length}` : '', helperBody)}
        {section('connectors', 'Connectors', String(conns.length), connectorBody)}
        {section('files', 'Context files', String(files.length), fileBody)}
        {section('skills', 'Skills', String(skills.length), skillBody)}
      </Box>
    </Box>
  )
}
