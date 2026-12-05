import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { FlowModel, FlowNode, FlowSession, FlowTree, FlowVerdict } from '../../types'
import type { SlotEvent, SlotUi } from '../band/slots'
import { copyText as copy, flowContext, lastLines, openUrl, runFlow as flow, sq } from '../core/platform'
import type { FlowCtx } from '../core/platform'
import { PICK_MODELS, modelLabel, nextEffort, pickText } from '../core/state'
import { ACCENT, BAD, GOOD, INFO, PANE, TITLE, arr, clip, num, obj, plural, str, wrapLines } from './common'

// The pane's Task and All jobs tabs (until 1.10.0 the whole job tree pane). All jobs: every
// session-flow job of the project this chat is in, its subtasks nested, each with a verdict.
// Task (drawJobs with `task`): only the job this chat belongs to (for a subtask chat, the job it
// is under): the job's name and status, its subtasks, and this chat's to-do list under this
// chat's row; then the chat details. Rows act the same in both tabs. flow.py works everything out (`flow.py tree --json --cwd
// <chat folder>`); the pane only draws it and acts on the selected row:
// - Go to chat: in a terminal `flow.py goto` brings the chat's tab to the front or resumes
//   it in a new tab; in the desktop app `flow.py goto --desktop` finds the app's own id for
//   the chat and the pane opens claude://code/continue?session=local_<id>. When neither
//   works, the resume command is copied.
// - Start chat: only on the next subtask of a waiting note, when no other subtask runs
//   (flow.py checks again). Terminal: `flow.py start --terminal` opens a tab. Desktop:
//   claude://code/new?folder=&q= with the first message filled in.
// - Open note: the NOTE.md in its default app.
// - Model: a note that is not done shows the model and effort its next chat starts with (the
//   router's suggestion, or the user's pick) and Opus / Sonnet / Haiku / effort / Suggested
//   buttons, which run `flow.py model <note> ...`. The router never picks by itself.
// Each feature has its own section, '[A1] <feature> · YYYY-MM-DD' (its task code and start
// date), with the mother session and its subtasks nested below; a job of any other type (a
// standalone fix, improvement, docs ...) is listed under the project with no section. Rows carry
// the chat name: Git-style prefix and task code (feat[A1]:, fix[A1.2]:, docs[B1]:). Finished
// sections stay until the user presses Remove section on the section header: that runs
// `flow.py hide`, which only hides it from the pane (notes and chats are kept); the
// "N removed" row lists them again with Show section again (`flow.py unhide`).
// The install question "Job tree pane" (option tree_pane): auto opens the pane by itself when
// this chat is part of a job, manual only with /flow or /flow-tree, off never.
// Auto-open, right when the chat starts, for every chat session-flow makes or claims:
// - a session-flow first message ("Run the session-flow skill. Your note: ..."), which every
//   subtask, fix, relay successor and woken parent gets: the pane opens in prompt.submit,
//   before the turn runs. A prompt the person entered counts as asked, so the pane is placed
//   at any width (an unasked open waits undrawn below 144 terminal columns, 110 once asked).
// - a new job's root (or a chat that claims a note later): right after a Bash call that runs
//   `flow.py new` or `flow.py claim`, the tree is read again and the pane opens.
// - session start: one read, for a chat that already owns a live note (a resumed one).
// The 5 s timer only refreshes a pane that is shown on the Task or All jobs tab; it is not what opens it. If an open
// waits undrawn (a narrow terminal), one toast says how to show it. Once per chat: a pane the
// person closes stays closed.

const EVERY_MS = 5000
const NO_JOBS = 'No session-flow jobs in this project yet.'

// Shared with pane.tsx (same keys): the tab shown, and Hide.
const tabAtom = atom({ plugin: 'session-flow', key: 'tab' } as const, 'task' as string)
const hiddenAtom = atom({ plugin: 'session-flow', key: 'paneHidden' } as const, false)
const treeAtom = atom({ plugin: 'session-flow', key: 'tree' } as const, null as FlowTree | null)
const selAtom = atom({ plugin: 'session-flow', key: 'sel' } as const, '')
const saidAtom = atom({ plugin: 'session-flow', key: 'said' } as const, '')
const hiddenOpenAtom = atom({ plugin: 'session-flow', key: 'hiddenOpen' } as const, false)

/** Git-style prefix per task type (feature is 'feat'; every other type is its own prefix). */
const prefixOf = (type: string) => (type === 'feature' ? 'feat' : type)
/** The chat name: flow.py's title, else built the same way: 'feat[A1.2]: <name>'. */
export const prefixed = (n: Pick<FlowNode, 'type' | 'name'> & Partial<Pick<FlowNode, 'code' | 'title'>>) => {
  if (n.title) return n.title
  const pre = prefixOf(n.type)
  const tag = n.code ? `[${n.code}]` : ''
  return pre ? `${pre}${tag}: ${n.name}` : `${tag} ${n.name}`.trim()
}
/** Only a feature (or an old job with no type) gets its own section. */
export const isSection = (n: FlowNode) => n.type === 'feature' || n.type === ''
/** The section title: '[A1] <feature> · YYYY-MM-DD'. */
export const sectionTitle = (n: FlowNode) => {
  const t = n.code ? `[${n.code}] ${n.name}` : n.name
  return n.started ? `${t} · ${n.started}` : t
}

const VERDICTS = new Set<FlowVerdict>(['running', 'waiting', 'token-limit', 'handover', 'finished', 'deleted', 'pending'])

let ctx: FlowCtx = { sid: '', claudeDir: '', flowPy: '', python: '' }
let mode = 'auto'
let surface = 'terminal'
let busy = false
let timer: unknown
let autoOpened = false

/** The first message flow.py gives every chat it opens or wakes. */
const FLOW_PROMPT = /Run the session-flow skill\. Your note: \S+NOTE\.md/
/** A shell command that makes or claims a note for this chat. */
const CLAIMS = /flow\.py['"]?\s+(?:new|claim)\b/
export const isFlowPrompt = (text: string) => FLOW_PROMPT.test(text)
export const claimsNote = (command: string) => CLAIMS.test(command)
const verdictOf = (v: unknown): FlowVerdict => (typeof v === 'string' && VERDICTS.has(v as FlowVerdict) ? (v as FlowVerdict) : 'pending')

function modelOf(raw: unknown): FlowModel {
  const o = obj(raw)
  const how = str(o.how)
  return {
    model: str(o.model),
    effort: str(o.effort),
    how: how === 'picked' || how === 'suggested' ? how : '',
    suggested: str(o.suggested),
    why: str(o.why),
  }
}

/** The pane's model line for a note: 'Sonnet 5.5 · low (suggested: docs, M)'. */
export const modelLine = (m: FlowModel) => {
  const now = pickText(m.model, m.effort) || "Claude Code's default"
  if (m.how === 'picked') return `${now} (picked${m.suggested ? `; suggested ${m.suggested}` : ''})`
  if (m.how === 'suggested') return `${now} (suggested${m.why ? `: ${m.why}` : ''})`
  return now
}

function nodeOf(raw: unknown): FlowNode {
  const o = obj(raw)
  return {
    label: str(o.label),
    name: str(o.name) || 'Untitled',
    type: str(o.type),
    code: str(o.code),
    title: str(o.title),
    started: str(o.started),
    hidden: o.hidden === true,
    note: str(o.note),
    folder: str(o.folder),
    status: str(o.status),
    verdict: verdictOf(o.verdict),
    waitingOn: num(o.waitingOn),
    sessions: arr(o.sessions).map(x => {
      const s = obj(x)
      return { id: str(s.id), iterm: str(s.iterm), verdict: verdictOf(s.verdict) }
    }),
    done: num(o.done),
    total: num(o.total),
    model: modelOf(o.model),
    startable: o.startable === true,
    children: arr(o.children).map(nodeOf),
  }
}

/** The tree from flow.py's stdout, or null when it is not one. */
export function treeOf(stdout: string): FlowTree | null {
  try {
    const json = obj(JSON.parse(stdout) as unknown)
    if (!Array.isArray(json.projects)) return null
    return {
      generatedAt: str(json.generatedAt),
      projects: json.projects.map(p => {
        const o = obj(p)
        return { name: str(o.name) || 'Project', path: str(o.path), jobs: arr(o.jobs).map(nodeOf) }
      }),
    }
  } catch {
    return null
  }
}

function allNodes(tree: FlowTree | null): FlowNode[] {
  const out: FlowNode[] = []
  const walk = (n: FlowNode) => {
    out.push(n)
    n.children.forEach(walk)
  }
  for (const p of tree?.projects ?? []) p.jobs.forEach(walk)
  return out
}

function selected(
  tree: FlowTree | null,
  sel: string,
): { node: FlowNode; session: FlowSession | undefined; own: boolean; section: boolean } | null {
  if (!sel) return null
  if (sel.startsWith('§')) {
    const root = (tree?.projects ?? []).flatMap(p => p.jobs).find(j => j.note === sel.slice(1))
    return root ? { node: root, session: undefined, own: false, section: true } : null
  }
  const cut = sel.lastIndexOf('|')
  const note = sel.slice(0, cut)
  const id = sel.slice(cut + 1)
  const node = allNodes(tree).find(n => n.note === note)
  if (!node) return null
  const cur = node.sessions[node.sessions.length - 1]
  const session = id === '@' ? cur : node.sessions.find(s => s.id === id)
  return { node, session, own: !!session && session.id === cur?.id, section: false }
}

/** A chat that is still there to go to; finished, deleted and handed-over ones are retired. */
const isLive = (v: FlowVerdict) => v === 'running' || v === 'waiting' || v === 'token-limit'

async function paneShown($: EngineInterface) {
  try {
    const p = (await $.ui.panes()).find(x => x.id === PANE)
    return !!p && p.isShown && p.isPlaced
  } catch {
    return false
  }
}

/** Runs flow.py tree --json; keeps the last good tree when a read fails. Never throws. */
export async function readTree($: EngineInterface, force = false) {
  if (busy || mode === 'off') return
  // The timer reads only while the Task or All jobs tab is in view.
  const tab = await read($, tabAtom)
  if (!force && ((tab !== 'task' && tab !== 'jobs') || !(await paneShown($)))) return
  busy = true
  try {
    const cwd = await $.session.cwd().catch(() => '')
    const r = await flow($, ctx, ['tree', '--json', ...(cwd ? ['--cwd', cwd] : [])], 15_000)
    if (r.exitCode !== 0) return
    const tree = treeOf(r.stdout)
    if (!tree) return
    const cur = await read($, treeAtom)
    if (!cur || JSON.stringify(cur.projects) !== JSON.stringify(tree.projects)) await update($, treeAtom, () => tree)
    // auto: open by itself once, when this chat works on a note.
    if (allNodes(tree).some(n => n.sessions.some(s => s.id === ctx.sid && isLive(s.verdict)))) await autoOpen($)
  } finally {
    busy = false
  }
}

/** auto: opens the pane on the Task tab once per chat (not after Hide); says how to show it if it waits undrawn. */
export async function autoOpen($: EngineInterface) {
  if (mode !== 'auto' || autoOpened) return
  autoOpened = true
  if (await read($, hiddenAtom)) return
  await update($, tabAtom, () => 'task')
  const r = await $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
  if (r && !r.isPlaced) $.ui.toast('The Session flow pane is open but waits for a wider window: type /flow to show it now.')
}

function say($: EngineInterface, text: string) {
  return update($, saidAtom, () => text)
}

/** Go to chat for the selected row. */
async function goTo($: EngineInterface) {
  const pick = selected(await read($, treeAtom), await read($, selAtom))
  const s = pick?.session
  if (!pick || !s?.id) return
  await say($, 'Switching…')
  const desk = surface !== 'terminal'
  // The note's own chat goes by its note (its tab is recorded there); an older one by id.
  const r = await flow($, ctx, ['goto', pick.own ? pick.node.note : s.id, ...(desk ? ['--desktop'] : [])])
  const url = r.stdout.match(/^OPEN (\S+)/m)?.[1]
  if (r.exitCode === 0 && url) {
    await say($, (await openUrl($, url)) ? 'Opened that chat in the desktop app.' : `Could not open ${url}`)
    return
  }
  if (r.exitCode === 0) {
    await say($, /^RESUMED/m.test(r.stdout) ? 'Its tab was closed, so it was resumed in a new tab.' : 'Switched to its tab.')
    return
  }
  const cmd = r.stdout.match(/open that chat: (.+)$/m)?.[1] ?? `claude --resume ${s.id}`
  const copied = await copy($, cmd, surface)
  await say(
    $,
    r.exitCode === 3
      ? `${desk ? 'The desktop app does not know that chat.' : 'No tab to switch to.'} ${copied ? 'Copied: ' : 'Run: '}${cmd}`
      : `Could not switch: ${clip(lastLines(r.stderr) || 'no answer')}`,
  )
}

/** Start chat for the selected note: the next subtask, one at a time. */
async function startChat($: EngineInterface) {
  const pick = selected(await read($, treeAtom), await read($, selAtom))
  if (!pick?.node.startable) return
  await say($, 'Starting…')
  const desk = surface !== 'terminal'
  const r = await flow($, ctx, ['start', pick.node.note, desk ? '--desktop' : '--terminal'])
  if (r.exitCode === 0) {
    await say($, lastLines(r.stdout, 1) || 'Started.')
    await readTree($, true)
    return
  }
  const line = r.stdout.match(/^STEP (.+)$/m)?.[1]
  if (r.exitCode !== 3 || !line) {
    await say($, `Could not start: ${clip(lastLines(r.stderr) || 'no answer')}`)
    await readTree($, true)
    return
  }
  const step = obj(JSON.parse(line) as unknown)
  const folder = str(step.folder)
  const prompt = str(step.prompt)
  if (desk) {
    const url = `claude://code/new?folder=${encodeURIComponent(folder)}&q=${encodeURIComponent(prompt)}`
    if (await openUrl($, url)) {
      const pick = pickText(str(step.model), str(step.effort))
      await say($, `A new chat is open with its first message filled in.${pick ? ` Pick ${pick} in its model menu, then press Return.` : ' Press Return there.'}`)
      return
    }
    const copied = await copy($, prompt, surface)
    await say($, `The new chat did not open.${copied ? ' Its first message is copied: start a chat in the folder and paste it.' : ''}`)
    return
  }
  const model = str(step.model)
  const effort = str(step.effort)
  const flags = `${model ? ` --model ${sq(model)}` : ''}${effort ? ` --effort ${sq(effort)}` : ''}`
  const cmd = `cd ${sq(folder)} && claude${flags} ${sq(prompt.replace(/\n/g, ' '))}`
  const copied = await copy($, cmd, surface)
  await say($, `No tab could be opened here. ${copied ? 'Copied the command: paste it in a terminal.' : `Run: ${cmd}`}`)
}

/** The model picker: store a pick (or drop it: 'suggested') in the selected note. */
async function pickModel($: EngineInterface, words: (n: FlowNode) => string[]) {
  const pick = selected(await read($, treeAtom), await read($, selAtom))
  if (!pick || pick.section || pick.node.status === 'done') return
  const r = await flow($, ctx, ['model', pick.node.note, ...words(pick.node)])
  if (r.exitCode !== 0) {
    await say($, `Model not changed: ${clip(lastLines(r.stderr, 1) || 'no answer')}`)
    return
  }
  // flow.py's first line: '<title>: Model: Sonnet 5.5 · high (picked; suggested ...).'
  const first = r.stdout.trim().split('\n')[0] ?? ''
  const what = first.replace(/^.*?: (?=(Model|Suggested):)/, '') || 'Model changed.'
  const open = pick.node.status !== 'pending'
  await say($, `${what}${open ? ' Its chat is open and keeps its model; the next chat on it (a relay) starts with this.' : ''}`)
  await readTree($, true)
}

async function openNote($: EngineInterface) {
  const pick = selected(await read($, treeAtom), await read($, selAtom))
  if (!pick?.node.note) return
  await say($, (await openUrl($, pick.node.note)) ? 'Opened the note.' : `Could not open ${pick.node.note}`)
}

async function closeBox($: EngineInterface) {
  await update($, selAtom, () => '')
}

async function toggleHidden($: EngineInterface) {
  await update($, hiddenOpenAtom, cur => !cur)
}

/** Remove section (hide) or Show section again (unhide): only the pane changes. */
async function setHidden($: EngineInterface, hide: boolean) {
  const pick = selected(await read($, treeAtom), await read($, selAtom))
  // A section header, or a standalone fix or improvement's own row (a job's root).
  if (!pick || (!pick.section && pick.node.label !== '')) return
  const r = await flow($, ctx, [hide ? 'hide' : 'unhide', pick.node.note])
  if (r.exitCode !== 0) {
    await say($, `Could not ${hide ? 'remove' : 'show'} it: ${clip(lastLines(r.stderr) || 'no answer')}`)
    return
  }
  // Flip it in the tree right away, so the pane does not wait for the next read.
  await update($, treeAtom, cur =>
    cur
      ? { ...cur, projects: cur.projects.map(p => ({ ...p, jobs: p.jobs.map(j => (j.note === pick.node.note ? { ...j, hidden: hide } : j)) })) }
      : cur,
  )
  if (hide) await update($, selAtom, () => '')
  await say($, hide ? '' : 'Shown again.')
  await readTree($, true)
}

/** The tree pane setting (tree_pane): auto, manual or off. */
export const jobsMode = () => mode

/** Called from the plugin's one session.start hook (through pane.tsx). */
export async function startJobs($: EngineInterface, options: PluginOptions) {
  const m = String((options as Record<string, unknown>)?.tree_pane ?? 'auto')
  mode = ['auto', 'manual', 'off'].includes(m) ? m : 'auto'
  if (mode === 'off') return
  ctx = await flowContext($)
  autoOpened = false
  if (!timer) timer = $.clock.every(EVERY_MS, () => void readTree($).catch(() => undefined))
  await readTree($, true).catch(() => undefined)
}

/** A session-flow first message: open the pane before the turn runs (asked, any width). */
export async function jobsPrompt($: EngineInterface, text: string) {
  if (mode === 'auto' && !autoOpened && isFlowPrompt(text)) {
    await autoOpen($).catch(() => undefined)
    void readTree($, true).catch(() => undefined)
  }
}

/** `flow.py new` / `flow.py claim` just gave this chat a note: read the tree now. */
export async function jobsBash($: EngineInterface, command: string) {
  if (mode === 'auto' && !autoOpened && claimsNote(command)) await readTree($, true).catch(() => undefined)
}

/** A tree row: tr:<note>|<session or @> (or tr:§<note>, a section) selects it; again clears it. */
export async function pressRow($: EngineInterface, element: string) {
  const sel = element.slice(3)
  await update($, selAtom, cur => (cur === sel ? '' : sel))
  await say($, '')
}

/** The tree rows' buttons (Task and All jobs); pane.tsx calls this (a plugin has one hooks module). */
export const registerJobs = (on: Parameters<Register>[0]) => {

  on('ui.press', { plugin: 'session-flow', element: 'tree-go' }, async ($, e) => {
    void goTo($).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-start' }, async ($, e) => {
    void startChat($).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  for (const m of PICK_MODELS) {
    on('ui.press', { plugin: 'session-flow', element: `tree-model-${m}` }, async ($, e) => {
      void pickModel($, () => [m]).catch(err => say($, `Failed: ${clip(String(err))}`))
      return { element: e.element }
    })
  }
  on('ui.press', { plugin: 'session-flow', element: 'tree-effort' }, async ($, e) => {
    void pickModel($, n => [nextEffort(n.model.effort)]).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-model-reset' }, async ($, e) => {
    void pickModel($, () => ['suggested']).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-note' }, async ($, e) => {
    void openNote($).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-close' }, async ($, e) => {
    await closeBox($)
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-hidden' }, async ($, e) => {
    await toggleHidden($)
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-hide' }, async ($, e) => {
    void setHidden($, true).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'tree-unhide' }, async ($, e) => {
    void setHidden($, false).catch(err => say($, `Failed: ${clip(String(err))}`))
    return { element: e.element }
  })
}

/** What the Task tab adds to the tree: this chat's to-do rows (given the tree guide to their
 *  left) and the chat details drawn below the job. */
export type TaskParts = { todo: (guide: string) => unknown[]; details: unknown }

/** True when this chat is, or was, one of the note's chats. */
const owns = (n: FlowNode, me: string) => !!me && n.sessions.some(s => s.id === me)
/** The job (a root note) this chat works on, its own note or one of its subtasks'. */
export function jobOf(tree: FlowTree | null, me: string): FlowNode | undefined {
  const has = (n: FlowNode): boolean => owns(n, me) || n.children.some(has)
  return (tree?.projects ?? []).flatMap(p => p.jobs).find(has)
}

/** The All jobs tab's body, or with `task` the Task tab's. */
export async function drawJobs($: EngineInterface, e: SlotEvent, ui: SlotUi, width: number, task?: TaskParts) {
    const { Box, Text, Button } = ui
    surface = e.surface
    if (mode === 'off' && task)
      return (
        <Box flexDirection="column" width={width}>
          {task.todo('') as never}
          {task.details as never}
        </Box>
      )
    if (mode === 'off') return <Text dimColor wrap="truncate-end">The job tree is off (session-flow setting "Job tree pane").</Text>

    const inner = width - 2
    const tree = await read($, treeAtom)
    const sel = await read($, selAtom)
    const said = await read($, saidAtom)
    const hiddenOpen = await read($, hiddenOpenAtom)
    const me = ctx.sid

    const LOOK: Record<FlowVerdict, { glyph: string; color?: string; struck?: boolean }> = {
      running: { glyph: '●', color: ACCENT },
      waiting: { glyph: '◔', color: INFO },
      'token-limit': { glyph: '⚠', color: BAD },
      handover: { glyph: '⇢', struck: true },
      finished: { glyph: '✓', color: GOOD, struck: true },
      deleted: { glyph: '✕', struck: true },
      pending: { glyph: '○' },
    }
    const verdictText = (v: FlowVerdict, n: FlowNode) =>
      v === 'running' ? 'Running'
      : v === 'waiting' ? `Waiting on ${n.waitingOn || 'a subtask'}`
      : v === 'token-limit' ? 'Token limit'
      : v === 'handover' ? 'Handed over'
      : v === 'finished' ? 'Finished'
      : v === 'deleted' ? 'Deleted'
      : n.startable ? 'Ready to start'
      : 'Pending'
    const mark = (v: FlowVerdict, n: FlowNode, mine: boolean) => (
      <Text>
        <Text color={LOOK[v].color ?? (n.startable && v === 'pending' ? INFO : undefined)} dimColor={!LOOK[v].color && !(n.startable && v === 'pending')}>
          {verdictText(v, n)}
        </Text>
        {mine ? <Text color={ACCENT} bold>{' ◂ you'}</Text> : null}
      </Text>
    )
    const bar = (done: number, total: number) => {
      const cells = Math.min(8, Math.max(1, total))
      const full = total ? Math.round((done / total) * cells) : 0
      return `${'▰'.repeat(full)}${'▱'.repeat(cells - full)} ${done}/${total}`
    }
    const row = (key: string, left: unknown, right: unknown) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" width={inner} height={1} gap={1}>
        <Box flexShrink={1} flexGrow={1} height={1} overflow="hidden">
          {left as never}
        </Box>
        {right ? <Box flexShrink={0}>{right as never}</Box> : null}
      </Box>
    )
    const rows: unknown[] = []
    const treeRow = (key: string, guide: string, body: unknown, right: unknown) => {
      const isSel = key === sel
      return row(
        `r:${key}`,
        <Button key={`tr:${key}`} plain onPress={() => undefined}>
          <Text wrap="truncate-end" bold={isSel}>
            <Text dimColor>{guide}</Text>
            {isSel ? <Text color={ACCENT}>{'› '}</Text> : null}
            {body as never}
          </Text>
        </Button>,
        right,
      )
    }
    const nameText = (n: FlowNode, v: FlowVerdict) => (
      <Text>
        <Text color={LOOK[v].color} dimColor={!LOOK[v].color}>{`${LOOK[v].glyph} `}</Text>
        <Text dimColor={LOOK[v].struck || v === 'pending'} strikethrough={LOOK[v].struck}>{prefixed(n)}</Text>
      </Text>
    )
    // A note with more than one chat lists them, oldest first: the handed-over ones struck.
    const chain = (n: FlowNode, guide: string) => {
      if (n.sessions.length < 2) return
      n.sessions.forEach((s, i) => {
        const look = LOOK[s.verdict]
        rows.push(
          treeRow(
            `${n.note}|${s.id}`,
            guide,
            <Text>
              <Text color={look.color} dimColor={!look.color}>{`${look.glyph} `}</Text>
              <Text dimColor={look.struck} strikethrough={look.struck}>{`#${i + 1} ${s.id.slice(0, 8)}`}</Text>
            </Text>,
            mark(s.verdict, n, s.id === me),
          ),
        )
      })
    }
    const isMine = (n: FlowNode) => n.sessions[n.sessions.length - 1]?.id === me
    const child = (n: FlowNode, cont: string, last: boolean) => {
      rows.push(treeRow(`${n.note}|@`, `${cont}${last ? '└ ' : '├ '}`, nameText(n, n.verdict), n.sessions.length > 1 ? null : mark(n.verdict, n, isMine(n))))
      const below = `${cont}${last ? '  ' : '│ '}`
      chain(n, `${below}${n.children.length ? '│ ' : '  '}`)
      // Task tab: this chat's to-do list sits under its own row.
      if (task && owns(n, me)) rows.push(...task.todo(`${below}${n.children.length ? '│ ' : '  '}`))
      n.children.forEach((c, i) => child(c, below, i === n.children.length - 1))
    }
    // A job's own row: the mother session of a feature (under its section) or a standalone
    // fix or improvement (straight under the project). Its subtasks nest below it.
    const top = (n: FlowNode, guide: string) => {
      rows.push(treeRow(`${n.note}|@`, guide, nameText(n, n.verdict), n.sessions.length > 1 ? null : mark(n.verdict, n, isMine(n))))
      chain(n, `${guide}${n.children.length ? '│ ' : '  '}`)
      n.children.forEach((c, i) => child(c, guide, i === n.children.length - 1))
    }
    const progress = (n: FlowNode) => <Text color={n.done === n.total ? GOOD : ACCENT}>{bar(n.done, n.total)}</Text>
    const section = (n: FlowNode) => {
      const isSel = sel === `§${n.note}`
      const look = LOOK[n.verdict]
      rows.push(
        row(
          `h:${n.note}`,
          <Button key={`tr:§${n.note}`} plain onPress={() => undefined}>
            <Text wrap="truncate-end" bold>
              {isSel ? <Text color={ACCENT}>{'› '}</Text> : null}
              <Text color={look.color} dimColor={!look.color || n.hidden}>{'◆ '}</Text>
              <Text dimColor={n.hidden}>{sectionTitle(n)}</Text>
            </Text>
          </Button>,
          progress(n),
        ),
      )
      top(n, '  ')
    }
    const job = (n: FlowNode) => {
      if (isSection(n)) return section(n)
      top(n, '')
    }

    if (task) {
      const root = jobOf(tree, me)
      const look = root ? LOOK[root.verdict] : undefined
      if (root && look) {
        // The job as a header card: its name and status, then its chat name and progress.
        const card = inner - 4
        const cardRow = (key: string, left: unknown, right: unknown) => (
          <Box key={key} flexDirection="row" justifyContent="space-between" width={card} height={1} gap={1}>
            <Box flexShrink={1} flexGrow={1} height={1} overflow="hidden">
              {left as never}
            </Box>
            {right ? <Box flexShrink={0}>{right as never}</Box> : null}
          </Box>
        )
        rows.push(
          <Box key="task-card" flexDirection="column" borderStyle="round" paddingX={1} width={inner} flexShrink={0}>
            {cardRow(
              'task-h',
              <Button key={`tr:${root.note}|@`} plain onPress={() => undefined}>
                <Text wrap="truncate-end" bold>
                  {sel === `${root.note}|@` ? <Text color={ACCENT}>{'› '}</Text> : null}
                  {root.name}
                </Text>
              </Button>,
              <Text>
                <Text color={look.color} dimColor={!look.color}>{`${look.glyph} `}</Text>
                {mark(root.verdict, root, isMine(root)) as never}
              </Text>,
            )}
            {cardRow(
              'task-s',
              <Text dimColor wrap="truncate-end">{`${prefixed(root).replace(/:.*$/, '')}${root.started ? ` · started ${root.started}` : ''}`}</Text>,
              root.total ? progress(root) : null,
            )}
          </Box>,
        )
        rows.push(<Box key="task-gap" height={1} flexShrink={0} />)
        if (owns(root, me)) {
          rows.push(...task.todo('  '))
          if (root.children.length) rows.push(<Box key="todo-gap" height={1} flexShrink={0} />)
        }
        // Subtasks with room between them: a status mark, the short task code, the name; this
        // chat's own row bold, with its to-do list set in under it.
        const taskName = (n: FlowNode, v: FlowVerdict, mine: boolean) => (
          <Text>
            <Text color={LOOK[v].color} dimColor={!LOOK[v].color}>{`${LOOK[v].glyph}  `}</Text>
            {n.code ? <Text dimColor>{`${n.code}  `}</Text> : null}
            <Text bold={mine} color={mine ? ACCENT : undefined} dimColor={!mine && (LOOK[v].struck || v === 'pending')} strikethrough={LOOK[v].struck}>
              {n.name}
            </Text>
          </Text>
        )
        const taskChild = (n: FlowNode, cont: string, last: boolean, topLevel: boolean) => {
          const mine = isMine(n)
          rows.push(treeRow(`${n.note}|@`, `${cont}${topLevel ? '' : last ? '└ ' : '├ '}`, taskName(n, n.verdict, mine), n.sessions.length > 1 ? null : mark(n.verdict, n, mine)))
          const below = topLevel ? `${cont}${last ? '   ' : '│  '}` : `${cont}${last ? '  ' : '│ '}`
          chain(n, below)
          if (owns(n, me)) rows.push(...task.todo(below))
          n.children.forEach((c, i) => taskChild(c, below, i === n.children.length - 1, false))
          if (topLevel && !last) rows.push(<Text key={`gap:${n.note}`} dimColor>{`${cont}│`}</Text>)
        }
        root.children.forEach((c, i) => taskChild(c, '  ', i === root.children.length - 1, true))
      } else {
        rows.push(
          ...wrapLines(tree === null ? 'Reading jobs…' : 'This chat is not part of a session-flow job.', inner).map((line, j) => (
            <Text key={`tn${j}`} dimColor>{line}</Text>
          )),
        )
        rows.push(...task.todo(''))
      }
    }

    for (const p of task ? [] : tree?.projects ?? []) {
      if (!p.jobs.length) continue
      rows.push(<Text key={`p:${p.path}`} dimColor wrap="truncate-end">{`${p.name} ${'─'.repeat(Math.max(2, inner - p.name.length - 1))}`}</Text>)
      const shown = p.jobs.filter(j => !j.hidden)
      const hidden = p.jobs.filter(j => j.hidden)
      // Open work first, then finished sections (they stay until removed); standalone
      // fixes and improvements after the sections.
      const order = (j: FlowNode) => (isSection(j) ? 0 : 2) + (j.verdict === 'finished' ? 1 : 0)
      ;[...shown].sort((a, b) => order(a) - order(b)).forEach(job)
      if (hidden.length) {
        rows.push(
          <Box key={`x:${p.path}`} width={inner} height={1}>
            <Button key="tree-hidden" plain dimColor onPress={() => undefined}>
              <Text dimColor>{`${hiddenOpen ? '▾' : '▸'} ${hidden.length} removed from the pane`}</Text>
            </Button>
          </Box>,
        )
        // Listed with a header each, so every one can be shown again.
        if (hiddenOpen) hidden.forEach(section)
      }
    }

    // The action box for the selected row.
    const pick = selected(tree, sel)
    if (pick) {
      const s = pick.session
      const mine = s?.id === me
      const canGo = !!s && isLive(s.verdict) && !mine
      rows.push(
        <Box key="box" flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} width={inner} flexShrink={0}>
          <Box flexDirection="row" justifyContent="space-between" width={inner - 4}>
            <Text bold wrap="truncate-end">
              {pick.section ? sectionTitle(pick.node) : `${pick.node.label && !pick.node.code ? `${pick.node.label} ` : ''}${prefixed(pick.node)}`}
              {s ? <Text dimColor>{`  ${s.id.slice(0, 8)}`}</Text> : null}
            </Text>
            <Button key="tree-close" plain dimColor onPress={() => undefined}>✕</Button>
          </Box>
          <Box flexDirection="row" gap={2} width={inner - 4}>
            {pick.section ? (
              pick.node.hidden ? (
                <Button key="tree-unhide" plain onPress={() => undefined}>
                  <Text color={INFO}>Show section again ›</Text>
                </Button>
              ) : (
                <Button key="tree-hide" plain onPress={() => undefined}>
                  <Text color={INFO}>Remove section ›</Text>
                </Button>
              )
            ) : canGo ? (
              <Button key="tree-go" plain onPress={() => undefined}>
                <Text color={INFO}>Go to chat ›</Text>
              </Button>
            ) : pick.node.startable ? (
              <Button key="tree-start" plain onPress={() => undefined}>
                <Text color={INFO}>Start chat ›</Text>
              </Button>
            ) : (
              <Text dimColor>{mine ? 'This chat' : s ? 'Chat retired' : 'Not its turn yet'}</Text>
            )}
            {!pick.section && pick.node.label === '' && !isSection(pick.node) && !pick.node.hidden ? (
              <Button key="tree-hide" plain onPress={() => undefined}>
                <Text color={INFO}>Remove from pane ›</Text>
              </Button>
            ) : null}
            <Button key="tree-note" plain onPress={() => undefined}>
              <Text color={INFO}>Open note ›</Text>
            </Button>
          </Box>
          {!pick.section && pick.node.status !== 'done' ? (
            <Text key="model" dimColor wrap="truncate-end">{`Model: ${modelLine(pick.node.model)}`}</Text>
          ) : null}
          {!pick.section && pick.node.status !== 'done' ? (
            <Box key="model-pick" flexDirection="row" gap={2} width={inner - 4}>
              {PICK_MODELS.map(m => (
                <Button key={`tree-model-${m}`} plain onPress={() => undefined}>
                  <Text color={pick.node.model.model === m ? ACCENT : INFO}>{`${pick.node.model.model === m ? '✓ ' : ''}${modelLabel(m)}`}</Text>
                </Button>
              ))}
              <Button key="tree-effort" plain onPress={() => undefined}>
                <Text color={INFO}>{`Effort: ${pick.node.model.effort || 'default'} ›`}</Text>
              </Button>
              {pick.node.model.how === 'picked' ? (
                <Button key="tree-model-reset" plain onPress={() => undefined}>
                  <Text color={INFO}>Suggested ›</Text>
                </Button>
              ) : null}
            </Box>
          ) : null}
          {pick.section && !pick.node.hidden ? (
            <Text dimColor wrap="truncate-end">Hides it here only; notes and chats are kept.</Text>
          ) : null}
          {said ? wrapLines(said, inner - 4).map((line, j) => <Text key={`said${j}`} dimColor wrap="truncate-end">{line}</Text>) : null}
        </Box>,
      )
    }

    const nodes = allNodes(tree)
    const live = nodes.filter(n => n.verdict === 'running').length
    if (task)
      return (
        <Box flexDirection="column" width={width}>
          {rows as never}
          {task.details ? <Box key="details" marginTop={2} flexDirection="column" width={width}>{task.details as never}</Box> : null}
        </Box>
      )
    return (
      <Box flexDirection="column" width={width}>
        {tree === null ? <Text dimColor>Reading jobs…</Text> : null}
        {tree && !nodes.length ? wrapLines(NO_JOBS, inner).map((line, j) => <Text key={`n${j}`} dimColor>{line}</Text>) : null}
        {nodes.length ? <Text key="sum" dimColor>{`${plural(tree?.projects.reduce((a, p) => a + p.jobs.length, 0) ?? 0, 'job')} · ${live} running · press a row`}</Text> : null}
        {rows as never}
      </Box>
    )
}
