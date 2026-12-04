import type { EngineInterface } from 'claude-code'

import type { SlotEvent, SlotUi } from '../band/slots'
import { loadModules, moduleOn, value } from '../core/config'
import { log } from '../core/log'
import { flow } from '../core/state'
import { BAD, GOOD, clip } from './common'

// The pane's Settings tab: one On/Off per own module, the token limit, the model router and
// the terminal opener. Adapted from benAI mods 0.4.0's switchboard, without its parts that
// reach outside this plugin: no switches.json, no scan of other plugins (Claude Code's
// /plugin turns plugins on and off), no Shown/Hidden, no 3 s poll. Every change goes through
// `flow.py config` into <config>/session-flow/config.json, then config.json is read again,
// so this chat sees it at once; other open chats read it after their next turn.

export type ModuleRow = { name: string; title: string; what: string }

/** The plugin's own modules, in band order (the pane-only ones last). */
export const MODULES: readonly ModuleRow[] = [
  { name: 'flow', title: 'Flow steps', what: 'Manual steps, wakes and the model pick in the band' },
  { name: 'progress', title: 'Progress bar', what: 'The task bar above the prompt' },
  { name: 'meter', title: 'Context meter', what: 'Tokens, cache clock and the Hand off button' },
  { name: 'shape', title: 'Shape offer', what: 'Offers to shape a long prompt (Haiku, only on press)' },
  { name: 'reflect', title: 'Reflect', what: 'Offers to save a correction as a rule (Haiku)' },
  { name: 'replay', title: 'Replay', what: "The last turn's edits: band offer and pane tab" },
  { name: 'inventory', title: 'This chat', what: 'Pane tab: to-do, helpers, connectors, files, skills, cost' },
]

/** The token limit's steps, in thousands. A value between steps moves to the nearest one. */
export const LIMITS = [100, 150, 200, 250, 300, 400, 500, 750, 1000] as const
/** flow.py's openers, in the order the button cycles them. */
export const OPENERS = ['auto', 'iterm', 'terminal', 'tmux', 'print'] as const
const RAW_FROM = 10_000 // flow.py reads a limit this big as raw tokens (old configs)

/** The last change's outcome, shown under the rows. Module state: it resets on a reload. */
let note = ''

/** token_limit in thousands, as flow.py reads it (default 150). */
export function limitK(): number {
  const v = value('token_limit')
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return 150
  return v >= RAW_FROM ? Math.round(v / 1000) : v
}
export const routerOn = () => value('router') !== false
export function openerNow(): string {
  const v = value('opener')
  return typeof v === 'string' && (OPENERS as readonly string[]).includes(v) ? v : 'auto'
}

/** The next limit step up (dir 1) or down (-1) from `k`, held at the ends. */
export function stepLimit(k: number, dir: 1 | -1): number {
  if (dir > 0) return LIMITS.find(x => x > k) ?? LIMITS[LIMITS.length - 1]!
  return [...LIMITS].reverse().find(x => x < k) ?? LIMITS[0]!
}
export const nextOpener = (o: string) => OPENERS[(OPENERS.indexOf(o as (typeof OPENERS)[number]) + 1) % OPENERS.length]!

/** Runs `flow.py config <key> <value>`, reads config.json again and sets the note. */
async function save($: EngineInterface, key: string, val: string, done: string) {
  const r = await flow($, ['config', key, val])
  if (r.exitCode !== 0) {
    const why = clip(`${r.stderr} ${r.stdout}`.trim() || `exit ${r.exitCode}`, 120)
    note = `Could not save ${key}: ${why}`
    log($, `settings: ${note}`)
    return
  }
  await loadModules($)
  note = done
}

/** A press in the Settings tab (keys set:…). True when it was one. */
export async function pressSettings($: EngineInterface, element: string): Promise<boolean> {
  if (!element.startsWith('set:')) return false
  const what = element.slice(4)
  if (what.startsWith('mod:')) {
    const name = what.slice(4)
    const row = MODULES.find(m => m.name === name)
    if (!row) return true
    const on = !moduleOn(name)
    await save($, `modules.${name}`, on ? 'true' : 'false', `${row.title} is ${on ? 'on' : 'off'}.`)
  } else if (what === 'limit-up' || what === 'limit-down') {
    const k = stepLimit(limitK(), what === 'limit-up' ? 1 : -1)
    if (k !== limitK()) await save($, 'token_limit', String(k), `Token limit is ${k}K.`)
  } else if (what === 'router') {
    const on = !routerOn()
    await save($, 'router', on ? 'true' : 'false', `Model router is ${on ? 'on' : 'off'}.`)
  } else if (what === 'opener') {
    const o = nextOpener(openerNow())
    await save($, 'opener', o, `Opener is ${o}.`)
  }
  return true
}

/** The Settings tab's body. */
export async function drawSettings(_$: EngineInterface, _e: SlotEvent, ui: SlotUi, width: number) {
  const { Box, Text, Button } = ui
  const left = Math.max(10, width - 8)
  const onOff = (on: boolean) => (on ? <Text color={GOOD}>On</Text> : <Text dimColor>Off</Text>)
  const row = (key: string, title: string, what: string, control: unknown) => (
    <Box key={`row-${key}`} flexDirection="row" justifyContent="space-between" gap={1} width={width}>
      <Box flexDirection="column" width={left}>
        <Text bold wrap="truncate-end">
          {clip(title, left)}
        </Text>
        {what ? (
          <Text dimColor wrap="truncate-end">
            {clip(what, left)}
          </Text>
        ) : null}
      </Box>
      {control as never}
    </Box>
  )
  const k = limitK()
  return (
    <Box flexDirection="column" width={width} marginTop={1}>
      <Text key="h-mods" bold>
        Modules
      </Text>
      {MODULES.map(m => {
        const on = moduleOn(m.name)
        return row(
          m.name,
          m.title,
          m.what,
          <Button key={`set:mod:${m.name}`} plain onPress={() => undefined}>
            {onOff(on)}
          </Button>,
        )
      })}
      <Box key="h-flow" marginTop={1}>
        <Text bold>Session flow</Text>
      </Box>
      {row(
        'limit',
        `Token limit: ${k}K`,
        'A chat this big hands off to a fresh one',
        <Box flexDirection="row" gap={1}>
          <Button key="set:limit-down" plain onPress={() => undefined}>
            <Text dimColor={k <= LIMITS[0]}>◀</Text>
          </Button>
          <Button key="set:limit-up" plain onPress={() => undefined}>
            <Text dimColor={k >= LIMITS[LIMITS.length - 1]!}>▶</Text>
          </Button>
        </Box>,
      )}
      {row(
        'router',
        'Model router',
        'Suggests a model and effort for each note',
        <Button key="set:router" plain onPress={() => undefined}>
          {onOff(routerOn())}
        </Button>,
      )}
      {row(
        'opener',
        `Opener: ${openerNow()}`,
        'How new sessions open: auto, iterm, terminal, tmux, print',
        <Button key="set:opener" plain onPress={() => undefined}>
          Next
        </Button>,
      )}
      <Box key="foot" marginTop={1} flexDirection="column">
        {note ? (
          <Text color={note.startsWith('Could not') ? BAD : GOOD} wrap="wrap">
            {note}
          </Text>
        ) : null}
        <Text dimColor wrap="wrap">
          Saved in session-flow's config.json for every chat; open chats pick it up after their next turn. A folder limit or FLOW_TOKENS wins over the token limit. Other plugins: /plugin.
        </Text>
      </Box>
    </Box>
  )
}
