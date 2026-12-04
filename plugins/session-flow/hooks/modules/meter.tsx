import type { EngineInterface } from 'claude-code'

import type { SlotEvent, SlotUi } from '../band/slots'
import { moduleOn } from '../core/config'
import { BAD, INFO } from '../core/palette'
import { log } from '../core/log'
import { runFlow } from '../core/platform'
import { flow, shared } from '../core/state'

// The 'context meter' slot of the band (module: meter). Replaces the cache-clock and handoff mods.
//   142K / 150K · cache warm 38m            (the cache timer, 5 min or 1 h, comes from the log)
// flow.py does the reading (`flow meter`: tokens, last reply time, cache TTL, limits), so this
// module has no transcript parser. A Hand off button shows at the token limit, or when a chat over
// cold_handoff (100K) has gone cold; it runs `flow handoff`, the same path as the Stop hook's relay
// (a Handoff into the note, then relay; a chat with no note gets one first). The Stop hook stays the
// automatic model-written handoff at the limit; the prompt hook's cold offer is skipped while this
// module is on, so there is one offer, not two.
// Keep warm (/keepwarm): manual only, off by default. One small $.model.fork ping shortly before the
// cache would go cold; the band shows its cost. Stops after 2 hours, 30 pings, 3 failures in a row, or
// when the next turn ends (the user is back).

type Info = { tokens: number; when: number; ttl: number; limit: number; cold: number; note: boolean; closed: boolean }
type Warm = { since: number; pings: number; read: number; write: number; error: string; fails: number; retryAt: number }

const LEAD_MS = 45_000
const MAX_PINGS = 30
const MAX_MS = 2 * 60 * 60_000
const MAX_FAILS = 3
const RETRY_MS = 20_000
const REDRAW_MS = 15_000
const PING = 'Reply with the single word: ok'

let info: Info | null = null
let warm: Warm | null = null
let pinging = false
let busy = false
let cwdNow = ''

const K = (n: number) => `${Math.round(n / 1000)}K`
const mins = (ms: number) => {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60_000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

const cwdArgs = () => (cwdNow ? ['--cwd', cwdNow] : [])

/** Reads the chat's numbers from flow.py. A failure keeps the last ones. */
async function refresh($: EngineInterface) {
  cwdNow = await $.session.cwd().catch(() => cwdNow)
  const r = await flow($, ['meter', ...cwdArgs()])
  if (r.exitCode !== 0) return
  try {
    const d = JSON.parse(r.stdout.trim()) as Info
    if (typeof d.tokens === 'number') info = d
  } catch {
    // Keep what was there.
  }
}

function redraw($: EngineInterface) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next tick redraws.
  }
}

async function note($: EngineInterface, line: string) {
  await flow($, ['log', `meter: ${line}`]).catch(() => undefined)
}

function stopWarm($: EngineInterface, why: string) {
  if (!warm) return
  const w = warm
  warm = null
  void note($, `keep warm off after ${w.pings} pings: ${why}`)
  try {
    $.ui.toast(`Keep warm stopped: ${why}`)
  } catch {
    // Only a hint.
  }
  redraw($)
}

async function warmTick($: EngineInterface) {
  const w = warm
  if (!w || pinging || busy || !info || !info.when) return
  const now = await $.clock.now()
  if (now - w.since >= MAX_MS) return stopWarm($, '2 hours passed.')
  if (w.pings >= MAX_PINGS) return stopWarm($, `${MAX_PINGS} pings sent.`)
  if (now < w.retryAt || info.when + info.ttl * 1000 - now > LEAD_MS) return
  pinging = true
  const r = await $.model.fork({ prompt: PING }).catch(() => null)
  pinging = false
  if (!warm) return
  if (r && !r.isAnswered && r.reason === 'nothing-to-fork') return stopWarm($, 'there is no reply to keep warm yet.')
  const usage = r && 'usage' in r ? r.usage : null
  const ok = r !== null && (r.isAnswered || r.reason === 'empty-reply')
  const n = warm.pings + 1
  const t = await $.clock.now()
  if (ok) {
    warm = { ...warm, pings: n, read: usage?.cache_read_input_tokens ?? 0, write: usage?.cache_creation_input_tokens ?? 0, error: '', fails: 0, retryAt: 0 }
    info = { ...info, when: t }
  } else {
    warm = { ...warm, pings: n, error: 'ping failed', fails: warm.fails + 1, retryAt: t + RETRY_MS }
  }
  void note($, `ping ${n}: cache read ${warm.read}, written ${warm.write}, ${ok ? 'ok' : 'failed'}`)
  if (warm.fails >= MAX_FAILS) stopWarm($, `${MAX_FAILS} pings in a row failed.`)
  else redraw($)
}

/** The band slot: the meter line, plus the keep-warm cost line while keep warm is on. */
export async function slot($: EngineInterface, e: SlotEvent, ui: SlotUi) {
  busy = !!e.props.isWorking
  if (!moduleOn('meter') || !info || !info.tokens || busy) return null
  const { Box, Text, Button } = ui
  const now = await $.clock.now()
  const left = info.when ? info.when + info.ttl * 1000 - now : 0
  const isCold = !!info.when && left <= 0
  const atLimit = info.limit > 0 && info.tokens >= info.limit
  const bigCold = isCold && info.cold > 0 && info.tokens >= info.cold
  const offer = !info.closed && (atLimit || bigCold)
  const cache = !info.when ? '' : isCold ? ` · cache cold ${mins(left)}` : ` · cache warm ${mins(left)}`
  const size = info.limit > 0 ? `${K(info.tokens)} / ${K(info.limit)}` : K(info.tokens)
  const color = atLimit ? BAD : isCold ? INFO : undefined
  const w = warm
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Text color={color} dimColor={!color}>
          {size}
          {cache}
          {atLimit ? ' · at the limit' : bigCold ? ` · a message now re-writes ${K(info.tokens)}` : ''}
        </Text>
        {offer ? <Button key="meter-handoff" label="Hand off" variant="primary" onPress={() => undefined} /> : null}
      </Box>
      {w ? (
        <Box flexDirection="row" gap={1}>
          <Text dimColor>
            {`Keeping warm · ping ${w.pings}${w.pings ? ` · last read ${K(w.read)} cached${w.write > w.read ? `, wrote ${K(w.write)}` : ''}` : ''} · each ping re-reads ~${K(info.tokens)} at 5-10% price${w.error ? ` · ${w.error}` : ''}`}
          </Text>
          <Button key="meter-warm" plain dimColor onPress={() => undefined}>
            Stop
          </Button>
        </Box>
      ) : null}
    </Box>
  )
}

export async function start($: EngineInterface) {
  await $.command.register({ name: 'handoff', description: 'Hand this chat off to a fresh one now (no model call): the same path as the token-limit relay', immediate: true })
  await $.command.register({ name: 'keepwarm', description: 'Keep the prompt cache warm with a small background ping (manual; off by default). "/keepwarm off" stops it', argumentHint: '[off]', immediate: true })
  await refresh($)
  $.clock.every(1000, () => void warmTick($).catch(err => log($, `keep warm: ${String(err)}`)))
  $.clock.every(REDRAW_MS, () => redraw($))
}

/** After every turn: new numbers; the user is back, so keep warm ends. */
export async function turn($: EngineInterface) {
  await refresh($)
  if (warm && !pinging) stopWarm($, 'a turn ran.')
}

/** Hand off now. Returns the line to show the user. */
export async function handoffNow($: EngineInterface) {
  stopWarm($, 'handing off.')
  const r = await runFlow($, shared.ctx, ['handoff', ...cwdArgs()], 60_000)
  const out = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-3).join(' ')
  if (r.exitCode !== 0) {
    log($, `handoff failed: ${out}`)
    return `Hand off failed: ${out || 'see flow.log'}`
  }
  return out || 'Handed off: a fresh chat takes over this note.'
}

/** /keepwarm [off] and the Stop button. */
export async function keepWarm($: EngineInterface, arg: string) {
  if (!moduleOn('meter')) return 'The meter module is off (flow.py config modules.meter true).'
  if (arg.trim().toLowerCase() === 'off' || (warm && arg.trim().toLowerCase() !== 'on')) {
    if (!warm) return 'Keep warm is already off.'
    stopWarm($, 'you turned it off.')
    return 'Keep warm is off.'
  }
  if (warm) return 'Keep warm is already on. Type /keepwarm off to stop it.'
  await refresh($)
  if (!info || !info.when) return "Nothing to keep warm yet. It works after Claude's first reply."
  warm = { since: await $.clock.now(), pings: 0, read: 0, write: 0, error: '', fails: 0, retryAt: 0 }
  void note($, `keep warm on (${K(info.tokens)} tokens, ${info.ttl}s cache)`)
  redraw($)
  return `Keep warm is on: one small background ping about 45 s before the cache goes cold, each re-reading ~${K(info.tokens)} tokens at 5-10% of the price. It stops after 2 hours, 30 pings, or at your next message. /keepwarm off stops it.`
}
