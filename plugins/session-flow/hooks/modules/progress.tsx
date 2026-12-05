import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { FlowNode, FlowTree } from '../../types'
import type { SlotEvent, SlotUi } from '../band/slots'
import { moduleOn } from '../core/config'
import { log } from '../core/log'
import { flow, shared } from '../core/state'
import { BAND_H, P_DEEP, P_LIGHT, P_MID, bandSvg, cut, doneCount, mix } from './progress-draw'
import type { BandPlan, PlanStatus } from './progress-draw'

// Module: progress. The task bar above the prompt (ported from helper-desk 0.5.0).
// It is fed by, in this order:
//   1. the model's own to-do list: TodoWrite, TaskCreate and TaskUpdate calls on the main chat;
//   2. the optional `plan` tool (mcp__session-flow__plan), one line in the tool list, no system
//      prompt section and no reminders in tool results;
//   3. fallback, when there is no plan: this chat's note and its subtasks (done / all),
//      read from `flow.py tree --json`.
// Nothing here talks to helper-desk: with helper-desk uninstalled the bar works the same.
// config.json -> modules.progress = false switches the bar off (default on); the to-do tools are
// still mirrored, so the pane's To-do section (pane/chat.tsx, todoAtom) keeps working.

const PLAN_TOOL = 'mcp__session-flow__plan'
const MIRRORED = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate'])
const STATUSES: readonly PlanStatus[] = ['pending', 'in_progress', 'completed']
const SHIMMER_MS = 350
// How long a finished plan stays at 100% before the bar goes away.
const DONE_HOLD_MS = 20_000
const BAR_FALLBACK = 30

type PlanStep = { text: string; status: PlanStatus; doneAt?: string; id?: string }
type Plan = { title: string; steps: PlanStep[]; updatedAt: string }
type StepIn = { text: string; status: PlanStatus; id?: string }

/** What the bar draws now (the plan, or the subtasks fallback); null: nothing. */
const view = atom({ plugin: 'session-flow', key: 'progress' } as const, null as BandPlan | null)
const shimmerTick = atom({ plugin: 'session-flow', key: 'shimmer' } as const, 0)
/** The whole plan for the pane's To-do section (pane/chat.tsx reads the same key): it stays after the bar goes. */
const todoAtom = atom({ plugin: 'session-flow', key: 'todo' } as const, null as { title: string; steps: { text: string; status: PlanStatus }[] } | null)

let plan: Plan | null = null
// True once every step is done; a list with work left in it starts the next plan.
let planDone = false
let planShown = false
let fallback: BandPlan | null = null
let shimmer: { cancel: () => void } | null = null
let holdTimer: { cancel: () => void } | null = null
let shimN = 0
let reading = false

const planPath = () => `${shared.ctx.claudeDir}/session-flow/plan/${shared.ctx.sid}.json`
const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim()
const isStatus = (v: unknown): v is PlanStatus => typeof v === 'string' && (STATUSES as readonly string[]).includes(v)
const on = () => moduleOn('progress')

async function writePlan($: EngineInterface) {
  if (!plan || !shared.ctx.sid) return
  const body = {
    title: plan.title,
    steps: plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.doneAt ? { doneAt: st.doneAt } : {}) })),
    updatedAt: plan.updatedAt,
  }
  await $.fs.write(planPath(), `${JSON.stringify(body, null, 2)}\n`).catch(err => log($, `write plan: ${String(err)}`))
}

/** The bar shows the plan while it is shown, else the subtasks fallback, else nothing. */
async function draw($: EngineInterface) {
  await update($, todoAtom, () => (plan && plan.steps.length ? { title: plan.title, steps: plan.steps.map(st => ({ text: st.text, status: st.status })) } : null))
  const value: BandPlan | null =
    plan && planShown && plan.steps.length
      ? { title: plan.title, steps: plan.steps.map(st => ({ text: st.text, status: st.status })), shown: true }
      : fallback
  await update($, view, () => value)
  const need = on() && !!value?.steps.some(st => st.status === 'in_progress')
  if (need) {
    shimmer ??= $.clock.every(SHIMMER_MS, () => {
      shimN += 1
      void update($, shimmerTick, () => shimN).catch(() => undefined)
    })
  } else {
    shimmer?.cancel()
    shimmer = null
  }
}

function say($: EngineInterface, text: string) {
  if (!on()) return
  try {
    $.ui.toast(cut(text, 140))
  } catch {
    // A toast is only a hint.
  }
}

/** Takes a whole new list, keeps done times, toasts what just finished, and saves. */
async function applyPlan($: EngineInterface, title: string | undefined, incoming: StepIn[]) {
  const now = new Date(await $.clock.now()).toISOString()
  const allDone = incoming.length > 0 && incoming.every(st => st.status === 'completed')
  // A list with work left in it after a finished plan is a new plan.
  const fresh = !plan || (planDone && !allDone)
  const old = fresh ? [] : plan!.steps
  const used = new Set<number>()
  const match = (st: StepIn) => {
    const i = old.findIndex((o, k) => !used.has(k) && (st.id ? o.id === st.id : o.text === st.text))
    if (i >= 0) used.add(i)
    return i >= 0 ? old[i] : undefined
  }
  const justDone: string[] = []
  const steps: PlanStep[] = incoming.map(st => {
    const was = match(st)
    const step: PlanStep = { text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) }
    if (st.status === 'completed') {
      step.doneAt = was?.status === 'completed' && was.doneAt ? was.doneAt : now
      if (was?.status !== 'completed' && !fresh) justDone.push(st.text)
    }
    return step
  })
  const wasDone = planDone && !fresh
  plan = { title: title?.trim() || (fresh ? 'Plan' : plan!.title), steps, updatedAt: now }
  planDone = allDone
  if (!steps.length) planShown = false
  else if (allDone && !wasDone) {
    planShown = true
    say($, steps.length === 1 ? 'All steps done.' : `All ${steps.length} steps done.`)
    holdTimer?.cancel()
    holdTimer = $.clock.after(DONE_HOLD_MS, () => {
      holdTimer = null
      planShown = false
      void draw($).catch(err => log($, `hide plan: ${String(err)}`))
    })
  } else if (!allDone) {
    planShown = true
    holdTimer?.cancel()
    holdTimer = null
    if (justDone.length) say($, `Done: ${justDone.join(', ')}`)
  }
  // With the bar off the plan is kept in memory only (for the pane's To-do), not saved.
  if (on()) await writePlan($)
  await draw($)
}

/** The plan tool's own call: check the input, save it, answer in one line. */
async function planFromTool($: EngineInterface, args: Record<string, unknown>) {
  const raw = args.steps
  if (!Array.isArray(raw)) return 'Plan not saved: send steps as a list of { text, status }.'
  const steps: StepIn[] = []
  for (const st of raw as unknown[]) {
    const o = (st && typeof st === 'object' ? st : {}) as Record<string, unknown>
    const text = typeof o.text === 'string' ? oneLine(o.text) : ''
    if (!text) return 'Plan not saved: every step needs its text.'
    if (!isStatus(o.status)) return `Plan not saved: "${cut(text, 40)}" needs a status of pending, in_progress or completed.`
    steps.push({ text, status: o.status })
  }
  await applyPlan($, typeof args.title === 'string' ? oneLine(args.title) : undefined, steps)
  return `Plan saved: ${doneCount(steps)} of ${steps.length} steps done.`
}

const current = (): StepIn[] => (plan ? plan.steps.map(st => ({ text: st.text, status: st.status, ...(st.id ? { id: st.id } : {}) })) : [])

/** TodoWrite, TaskCreate and TaskUpdate on the main chat feed the same plan. */
async function mirror($: EngineInterface, tool: string, args: Record<string, unknown>, r: unknown) {
  const res = (r as { result?: unknown; isError?: boolean; deny?: string } | undefined) ?? {}
  if (res.deny || res.isError) return
  if (tool === 'TodoWrite') {
    const todos = Array.isArray(args.todos) ? (args.todos as unknown[]) : []
    const steps: StepIn[] = []
    for (const t of todos) {
      const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
      const text = typeof o.content === 'string' ? oneLine(o.content) : ''
      if (text) steps.push({ text, status: isStatus(o.status) ? o.status : 'pending' })
    }
    await applyPlan($, undefined, steps)
    return
  }
  if (tool === 'TaskCreate') {
    const text = typeof args.subject === 'string' ? oneLine(args.subject) : ''
    if (!text) return
    const out = (res.result ?? {}) as { task?: { id?: unknown } }
    const id = typeof out.task?.id === 'string' ? out.task.id : undefined
    await applyPlan($, undefined, [...(plan && !planDone ? current() : []), { text, status: 'pending', ...(id ? { id } : {}) }])
    return
  }
  // TaskUpdate: find the task by its id; an unknown one with a subject joins the list.
  const id = typeof args.taskId === 'string' ? args.taskId : ''
  const all = current()
  const i = all.findIndex(st => st.id === id)
  const subject = typeof args.subject === 'string' ? oneLine(args.subject) : ''
  if (args.status === 'deleted') {
    if (i >= 0) await applyPlan($, undefined, all.filter((_, k) => k !== i))
    return
  }
  const status = isStatus(args.status) ? args.status : undefined
  if (i < 0) {
    if (subject) await applyPlan($, undefined, [...(plan && !planDone ? all : []), { text: subject, status: status ?? 'pending', id }])
    return
  }
  all[i] = { ...all[i]!, ...(subject ? { text: subject } : {}), ...(status ? { status } : {}) }
  await applyPlan($, undefined, all)
}

/** A reload or resume carries on with the plan this chat already saved. */
async function loadPlan($: EngineInterface) {
  if (plan || !shared.ctx.sid) return
  try {
    if (!(await $.fs.exists(planPath()))) return
    const json = JSON.parse(String(await $.fs.read(planPath()))) as { title?: unknown; steps?: unknown; updatedAt?: unknown }
    const steps: PlanStep[] = (Array.isArray(json.steps) ? (json.steps as Record<string, unknown>[]) : [])
      .filter(st => st && typeof st.text === 'string' && isStatus(st.status))
      .map(st => ({ text: String(st.text), status: st.status as PlanStatus, ...(typeof st.doneAt === 'string' ? { doneAt: st.doneAt } : {}) }))
    plan = {
      title: typeof json.title === 'string' && json.title ? json.title : 'Plan',
      steps,
      updatedAt: typeof json.updatedAt === 'string' ? json.updatedAt : '',
    }
    planDone = steps.length > 0 && steps.every(st => st.status === 'completed')
    planShown = steps.length > 0 && !planDone
  } catch (err) {
    log($, `load plan: ${String(err)}`)
  }
}

// ---------- Fallback: this chat's note and its subtasks ----------

function nodes(tree: FlowTree): FlowNode[] {
  const out: FlowNode[] = []
  const walk = (n: FlowNode) => {
    out.push(n)
    n.children.forEach(walk)
  }
  for (const p of tree.projects) p.jobs.forEach(walk)
  return out
}

/** The subtasks of the note this chat works on, as a bar; null when it has none. */
export function subtasksBar(tree: FlowTree, sid: string): BandPlan | null {
  const mine = nodes(tree).find(n => n.sessions.some(s => s.id === sid && s.verdict !== 'finished' && s.verdict !== 'deleted'))
  if (!mine || !mine.children.length) return null
  const steps = mine.children.map(c => ({
    text: `${c.label} ${c.name}`.trim(),
    status: (c.status === 'done' ? 'completed' : c.status === 'working' ? 'in_progress' : 'pending') as PlanStatus,
  }))
  return { title: mine.name || 'Subtasks', steps, shown: true }
}

async function readSubtasks($: EngineInterface) {
  if (reading || !on() || (plan && planShown) || !shared.ctx.sid) return
  reading = true
  try {
    const cwd = await $.session.cwd().catch(() => '')
    const r = await flow($, ['tree', '--json', ...(cwd ? ['--cwd', cwd] : [])])
    if (r.exitCode !== 0) return
    fallback = subtasksBar(JSON.parse(r.stdout) as FlowTree, shared.ctx.sid)
    await draw($)
  } catch {
    // No tree, no fallback.
  } finally {
    reading = false
  }
}

// ---------- The bar ----------

function render($: EngineInterface, e: SlotEvent, ui: SlotUi, p: BandPlan, tick: number) {
  const { Box, Text, Button } = ui
  const cols = typeof e.props.bodyColumns === 'number' && e.props.bodyColumns > 0 ? Math.floor(e.props.bodyColumns) : 0
  const n = p.steps.length
  const done = doneCount(p.steps)
  const pct = `${Math.round((done / n) * 100)}%`
  const label = `Tasks ${done}/${n}`
  const now = p.steps.find(st => st.status === 'in_progress')
  const nextUp = p.steps.find(st => st.status === 'pending')
  const line = now ? `Now: ${now.text}` : done === n ? 'All steps done' : nextUp ? `Next: ${nextUp.text}` : ''
  const dismiss = (
    <Button
      key="plan-dismiss"
      label="✕"
      plain
      dimColor
      role="dismiss"
      onPress={() => {
        planShown = false
        fallback = null
        void draw($).catch(() => undefined)
      }}
    />
  )
  let row: unknown
  let w: number
  if (e.surface !== 'terminal' && 'Svg' in ui) {
    const { Svg } = ui as { Svg: any }
    // About 8 CSS pixels a column; the rest is the dismiss button and its gap.
    const px = Math.max(180, Math.min(1600, (cols || 100) * 8 - 56))
    w = cols || BAR_FALLBACK
    row = (
      <Box key="plan-row" flexDirection="row" alignItems="center" gap={1}>
        <Svg key="plan-svg" source={bandSvg(p, px)} alt={`${p.title}: ${label}, ${pct}`} width={px} height={BAND_H} />
        {dismiss}
      </Box>
    )
  } else {
    // The terminal: dot, title, a gradient of blocks, the step in progress shimmering, count, percent.
    w = cols || BAR_FALLBACK
    const titleW = Math.max(6, Math.min(28, p.title.length, Math.floor(w / 3)))
    const barW = Math.max(6, w - titleW - label.length - pct.length - 10)
    const fillC = Math.round((barW * done) / n)
    const liveC = now ? Math.max(0, Math.round((barW * Math.min(n, done + 1)) / n) - fillC) : 0
    const cells = Array.from({ length: fillC }, (_, i) => mix(P_LIGHT, P_DEEP, fillC > 1 ? i / (fillC - 1) : 1))
    row = (
      <Box key="plan-row" flexDirection="row" gap={1} width={w}>
        <Text color={P_DEEP}>●</Text>
        <Box width={titleW} flexShrink={0}>
          <Text bold wrap="truncate-end">
            {cut(p.title, titleW)}
          </Text>
        </Box>
        <Text key="plan-bar">
          {cells.map((c, i) => (
            <Text key={`f-${i}`} color={c}>
              █
            </Text>
          ))}
          {liveC ? <Text color={tick % 2 ? P_MID : P_LIGHT}>{'▓'.repeat(liveC)}</Text> : null}
          <Text dimColor>{'░'.repeat(Math.max(0, barW - fillC - liveC))}</Text>
        </Text>
        <Text bold color={P_MID}>
          {label}
        </Text>
        <Text dimColor>{pct}</Text>
        {dismiss}
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      {row as never}
      {line ? (
        <Text key="plan-now" dimColor wrap="truncate-end">
          {cut(line, w)}
        </Text>
      ) : null}
    </Box>
  )
}

/** The progress slot in the band (second): the bar, or null. */
export async function slot($: EngineInterface, e: SlotEvent, ui: SlotUi) {
  if (!on()) return null
  const p = await read($, view)
  if (!p || !p.steps.length) return null
  return render($, e, ui, p, await read($, shimmerTick))
}

/** session.start: register the plan tool, load a saved plan, draw. */
export async function start($: EngineInterface) {
  if (on()) {
    await $.tool
      .register({
        name: 'plan',
        description: 'Show your steps as a progress bar above the prompt: send the whole list each time, each step pending, in_progress or completed.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'A short name for the job.' },
            steps: {
              type: 'array',
              description: 'Every step, in order.',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string', description: 'The step in a few words.' },
                  status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
                },
                required: ['text', 'status'],
              },
            },
          },
          required: ['steps'],
        },
        // Behind ToolSearch: no schema in the prompt unless the model looks for it.
        isDeferred: true,
      })
      .catch(err => log($, `register plan tool: ${String(err)}`))
  }
  await loadPlan($)
  await draw($).catch(() => undefined)
  await readSubtasks($)
}

/** tool.call: the plan tool and the to-do tools feed the bar; everything else goes on. */
export async function tool($: EngineInterface, e: any, next: (e: any) => unknown): Promise<unknown> {
  const tool = e.tool as string
  const args = e as unknown as Record<string, unknown>
  if (tool === PLAN_TOOL) {
    if (!on()) return { result: 'The progress bar is off (config.json modules.progress), so no plan was saved. Carry on without it.' } as never
    if (e.agentId) return { result: 'Only the main chat keeps a plan. Carry on with your task.' } as never
    let said = 'Plan not saved: something went wrong. Carry on.'
    try {
      said = await planFromTool($, args)
    } catch (err) {
      log($, `plan: ${String(err)}`)
    }
    return { result: said } as never
  }
  // The to-do tools are mirrored even with the bar off: the pane's To-do section reads the plan.
  if (e.agentId || !MIRRORED.has(tool)) return next(e)
  const r = await next(e)
  void mirror($, tool, args, r).catch(err => log($, `mirror ${tool}: ${String(err)}`))
  return r
}

/** turn.complete: the subtasks fallback follows the note, so look again. */
export async function turn($: EngineInterface) {
  await readSubtasks($).catch(() => undefined)
}
