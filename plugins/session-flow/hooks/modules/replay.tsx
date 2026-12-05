// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0
//
// Based on Replay Theater 0.2.0, Anthropic's sample mod (claude-code-playground,
// claude-code/mods/replay-theater, Apache License 2.0; see plugins/session-flow/NOTICE).
// Changed for session-flow (2026-12): the recording, the line diff and the step view are
// Anthropic's; the hint moved into slot 4 of the plugin's one band, the view into the Replay tab
// of the Session flow pane, state into $.state, the on/off switch into config.json
// (modules.replay) instead of the /mods switchboard, and presses go through ui.press.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { ReplayLine, ReplayStep } from '../../types'
import type { SlotEvent, SlotUi } from '../band/slots'
import { ACCENT, BAD, GOOD, INFO } from '../core/palette'
import { moduleOn } from '../core/config'

// Replay (modules.replay, on by default): the file edits of the last turn, one diff at a time.
//   Band, slot 4 (offers), only after a turn that edited files:
//     ▶ Replay: 3 edits   [Replay] [Not now]
//   Pane, Replay tab: "step 2 of 3", a strip of numbered steps, the file, the tool, +/- counts,
//   the diff, Prev / Next. /replay opens it.
// Recording only watches: tool.call (register.tsx) records Edit, Write and MultiEdit before the
// call runs and never blocks or changes it; turn.complete of the main chat makes the recorded
// steps the replay. A subagent's edits count for the turn they ran in.

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit'])
export const MAX_DIFF_LINES = 12
const MAX_LCS_LINES = 400
// Kept per step and per replay in $.state, so a huge Write does not fill it.
const MAX_STORED_LINES = 200
const MAX_STEPS = 100

export type DiffLine = ReplayLine
export type Step = ReplayStep
export type Replay = { steps: Step[]; at: number }

// Read only in this file (the engine's rule): the last replay and the band's offer.
const replayAtom = atom({ plugin: 'session-flow', key: 'replay' } as const, { steps: [], at: 0 } as Replay)
const offerAtom = atom({ plugin: 'session-flow', key: 'replayOffer' } as const, false)

/** The steps recorded in the turn that is running now. */
let pending: Step[] = []

// ---------- The diff (Anthropic's, typed) ----------

export function relPath(cwd: string, path: string) {
  if (!path) return '(unknown file)'
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  return path
}

function splitLines(text: unknown): string[] {
  if (text === undefined || text === null || text === '') return []
  const lines = String(text).split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Keep one line of context around each change, so a long file's Write shows the changed lines. */
function trimContext(lines: DiffLine[]): DiffLine[] {
  if (!lines.some(l => l.op !== ' ')) return lines.slice(0, MAX_DIFF_LINES)
  const changed = (k: number) => !!lines[k] && lines[k]!.op !== ' '
  const out: DiffLine[] = []
  let skipped = false
  lines.forEach((l, k) => {
    if (changed(k) || changed(k - 1) || changed(k + 1)) {
      if (skipped && out.length) out.push({ op: '~', t: '⋯' })
      out.push(l)
      skipped = false
    } else skipped = true
  })
  return out
}

/** A line diff: small inputs get an LCS diff with context; large ones all-removed then all-added. */
export function diffLines(oldText: unknown, newText: unknown): DiffLine[] {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    return [...a.map(t => ({ op: '-' as const, t })), ...b.map(t => ({ op: '+' as const, t }))]
  }
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', t: a[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ op: '-', t: a[i++]! })
    else out.push({ op: '+', t: b[j++]! })
  }
  while (i < n) out.push({ op: '-', t: a[i++]! })
  while (j < m) out.push({ op: '+', t: b[j++]! })
  return trimContext(out)
}

export function countChanges(diff: DiffLine[]) {
  let add = 0
  let del = 0
  for (const l of diff) {
    if (l.op === '+') add++
    else if (l.op === '-') del++
  }
  return { add, del }
}

const keep = (s: Step): Step => ({ ...s, diff: s.diff.slice(0, MAX_STORED_LINES) })

/** One tool call as one or more steps. */
async function stepsFor($: EngineInterface, e: Record<string, unknown>): Promise<Step[]> {
  let cwd = ''
  try {
    cwd = await $.session.cwd()
  } catch {
    /* keep the full path */
  }
  const path = typeof e.file_path === 'string' ? e.file_path : ''
  const file = relPath(cwd, path)
  if (e.tool === 'Edit') return [{ tool: 'Edit', file, diff: diffLines(e.old_string, e.new_string), note: e.replace_all ? 'replace all' : '' }]
  if (e.tool === 'MultiEdit' && Array.isArray(e.edits)) {
    const edits = e.edits as { old_string?: unknown; new_string?: unknown }[]
    return edits.map((ed, k) => ({ tool: 'MultiEdit', file, diff: diffLines(ed?.old_string, ed?.new_string), note: `edit ${k + 1} of ${edits.length}` }))
  }
  if (e.tool === 'Write') {
    let before = ''
    let isNew = true
    try {
      if (path && (await $.fs.exists(path))) {
        before = String(await $.fs.read(path))
        isNew = false
      }
    } catch {
      /* unreadable: show it as a new file */
    }
    return [{ tool: 'Write', file, diff: diffLines(before, e.content), note: isNew ? 'new file' : 'rewrite' }]
  }
  return []
}

// ---------- Hooks (called from register.tsx) ----------

/** tool.call, before the call runs: record an edit. Never throws, never changes the call. */
export async function tool($: EngineInterface, e: unknown) {
  const args = (e ?? {}) as Record<string, unknown>
  if (!moduleOn('replay') || !EDIT_TOOLS.has(String(args.tool))) return
  try {
    const steps = await stepsFor($, args)
    pending.push(...steps.map(keep))
    if (pending.length > MAX_STEPS) pending = pending.slice(-MAX_STEPS)
  } catch {
    /* recording must never stop the edit */
  }
}

/** turn.complete of the main chat: the recorded edits become the replay, and the band offers it. */
export async function turn($: EngineInterface) {
  if (!moduleOn('replay')) {
    pending = []
    return
  }
  const steps = pending
  pending = []
  if (!steps.length) {
    // The offer shows only after a turn with edits; the tab keeps the last replay.
    if (await read($, offerAtom)) await update($, offerAtom, () => false)
    return
  }
  await update($, replayAtom, () => ({ steps, at: 0 }))
  await update($, offerAtom, () => true)
  $.ui.invalidate('ui.render')
}

export async function start($: EngineInterface) {
  await $.command.register({ name: 'replay', description: 'Step through the last turn\'s file edits (Session flow pane, Replay tab)' })
}

/** How many steps the last replay has (/replay's reply). */
export async function stepCount($: EngineInterface) {
  return (await read($, replayAtom)).steps.length
}

/** The Replay tab was opened (band button or /replay): the offer has done its job. */
export async function opened($: EngineInterface) {
  await update($, offerAtom, () => false)
  await update($, replayAtom, r => ({ ...r, at: 0 }))
}

/** Presses: replay-skip (band), rp-prev, rp-next, rp:<n> (a step cell). False for anything else. */
export async function pressReplay($: EngineInterface, element: string) {
  if (element === 'replay-skip') {
    await update($, offerAtom, () => false)
    return true
  }
  const r = await read($, replayAtom)
  const last = Math.max(0, r.steps.length - 1)
  let to: number | null = null
  if (element === 'rp-prev') to = r.at - 1
  else if (element === 'rp-next') to = r.at + 1
  else if (element.startsWith('rp:')) to = Number(element.slice(3))
  if (to === null || !Number.isFinite(to)) return false
  const at = Math.max(0, Math.min(last, to))
  await update($, replayAtom, cur => ({ ...cur, at }))
  return true
}

// ---------- Drawing ----------

export const hintText = (n: number) => `▶ Replay: ${n} edit${n === 1 ? '' : 's'}`

/** Band slot 4: the offer, only after a turn with edits, and not while Claude works. */
export async function slot($: EngineInterface, e: SlotEvent, ui: SlotUi) {
  if (!moduleOn('replay') || e.props.isWorking) return null
  if (!(await read($, offerAtom))) return null
  const n = (await read($, replayAtom)).steps.length
  if (!n) return null
  const { Box, Text, Button } = ui
  return (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
      <Text color={ACCENT} bold>
        {hintText(n)}
      </Text>
      <Box flexDirection="row" gap={1}>
        <Button key="replay-open" label="Replay" variant="primary" onPress={() => undefined} />
        <Button key="replay-skip" plain dimColor onPress={() => undefined}>
          Not now
        </Button>
      </Box>
    </Box>
  )
}

/** The step cells that fit the width, as a window around the current step. */
export function stripWindow(total: number, at: number, width: number) {
  const fit = Math.max(3, Math.floor(width / (String(total).length + 3)))
  if (total <= fit) return { from: 0, to: total }
  const from = Math.max(0, Math.min(total - fit, at - Math.floor(fit / 2)))
  return { from, to: from + fit }
}

/** The pane's Replay tab: one step at a time. */
export async function drawReplay($: EngineInterface, e: SlotEvent, ui: SlotUi, width: number) {
  const { Box, Text, Button } = ui
  const inner = width - 4
  const r = await read($, replayAtom)
  const total = r.steps.length
  if (!moduleOn('replay')) return <Text dimColor>Replay is off (flow.py config modules.replay true turns it on).</Text>
  if (!total) return <Text dimColor>No edits to replay yet. After a turn that edits files, its edits show here.</Text>
  const k = Math.max(0, Math.min(r.at, total - 1))
  const step = r.steps[k]!
  const { add, del } = countChanges(step.diff)
  const shown = step.diff.slice(0, MAX_DIFF_LINES)
  const { from, to } = stripWindow(total, k, inner)
  const cells = []
  for (let n = from; n < to; n++)
    cells.push(
      <Button key={`rp:${n}`} plain onPress={() => undefined}>
        <Text inverse={n === k} color={n === k ? INFO : undefined} dimColor={n !== k}>{` ${n + 1} `}</Text>
      </Button>,
    )
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} width={width} flexShrink={0}>
      <Box key="h" flexDirection="row" justifyContent="space-between" width={inner}>
        <Text bold color={ACCENT}>
          ▶ Last turn's edits
        </Text>
        <Text bold>{`step ${k + 1} of ${total}`}</Text>
      </Box>
      <Box key="strip" flexDirection="row" width={inner}>
        {from > 0 ? <Text dimColor>…</Text> : null}
        {cells}
        {to < total ? <Text dimColor>…</Text> : null}
      </Box>
      <Text key="file" bold color={INFO} wrap="truncate-start">
        {step.file}
      </Text>
      <Box key="meta" flexDirection="row" gap={2}>
        <Text dimColor>{`${step.tool}${step.note ? ` · ${step.note}` : ''}`}</Text>
        <Text color={GOOD}>{`+${add}`}</Text>
        <Text color={BAD}>{`-${del}`}</Text>
      </Box>
      <Box key="diff" flexDirection="column" marginTop={1} width={inner}>
        {shown.map((l, n) => (
          <Text
            key={`d${n}`}
            color={l.op === '+' ? GOOD : l.op === '-' ? BAD : undefined}
            dimColor={l.op === ' ' || l.op === '~'}
            wrap="truncate-end"
          >
            {`${l.op === '~' ? ' ' : l.op} ${l.t}`.slice(0, inner)}
          </Text>
        ))}
        {step.diff.length > MAX_DIFF_LINES ? <Text dimColor>{`  … ${step.diff.length - MAX_DIFF_LINES} more lines`}</Text> : null}
        {!shown.length ? <Text dimColor> (no line changes)</Text> : null}
      </Box>
      <Box key="nav" flexDirection="row" gap={2} marginTop={1}>
        <Button key="rp-prev" label="◀ Prev" onPress={() => undefined} />
        <Button key="rp-next" label="Next ▶" onPress={() => undefined} />
      </Box>
    </Box>
  )
}
