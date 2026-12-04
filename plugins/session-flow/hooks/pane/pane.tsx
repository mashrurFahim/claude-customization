import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { moduleOn } from '../core/config'
import { drawReplay, opened as replayOpened, pressReplay, stepCount } from '../modules/replay'
import { drawChat, pressChat, startChatTab } from './chat'
import { ACCENT, PANE, READY_TABS, TABS, TITLE, tabLayout } from './common'
import { drawJobs, jobsBash, pressRow, readTree, registerJobs, startJobs } from './jobs'
import { drawSettings, pressSettings } from './settings'

// The one pane of the plugin, "Session flow" (/flow; /flow-tree stays as an alias), with tabs:
//   Jobs       the project's job tree, with each note's model and effort (jobs.tsx)
//   This chat  To-do, Helpers, Connectors, Context files, Skills, cost (chat.tsx)
//   Replay     the last turn's edits, one diff at a time (modules/replay.tsx; off with modules.replay)
//   Settings   on/off per module, the token limit, the router and the opener (settings.tsx)
// The Jobs tab opens it by itself in a flow chat (tree_pane auto). Hide closes it and keeps it
// from opening by itself in this chat until /flow; both the tab and Hide are kept in $.state.

// Shared with jobs.tsx (same keys). Kept per chat in $.state.
const tabAtom = atom({ plugin: 'session-flow', key: 'tab' } as const, 'jobs' as string)
const hiddenAtom = atom({ plugin: 'session-flow', key: 'paneHidden' } as const, false)

/** The tabs drawn now: the ready ones, minus Replay or This chat when their module is off. */
const shownTabs = (): readonly string[] =>
  READY_TABS.filter(t => (t !== 'replay' || moduleOn('replay')) && (t !== 'chat' || moduleOn('inventory')))

/** /flow [jobs|chat|replay|settings]: show the pane (and clear Hide), on the tab asked for. */
async function openPane($: EngineInterface, tab?: string) {
  await update($, hiddenAtom, () => false)
  if (tab && shownTabs().includes(tab)) await update($, tabAtom, () => tab)
  await $.ui.open({ id: PANE, title: TITLE })
  if ((await read($, tabAtom)) === 'jobs') void readTree($, true).catch(() => undefined)
}

async function hidePane($: EngineInterface) {
  await update($, hiddenAtom, () => true)
  await $.ui.close({ id: PANE }).catch(() => undefined)
  $.ui.toast('Session flow pane hidden in this chat. Type /flow to show it again.')
}

async function showTab($: EngineInterface, tab: string) {
  await update($, tabAtom, () => tab)
  if (tab === 'jobs') void readTree($, true).catch(() => undefined)
}

/** Called from the plugin's one session.start hook (register.tsx). */
export async function startPane($: EngineInterface, options: PluginOptions) {
  await $.command.register({ name: 'flow', description: 'Show the Session flow pane: this project\'s jobs, and what this chat used' })
  await $.command.register({ name: 'flow-tree', description: 'Show the Session flow pane (same as /flow)' })
  await startChatTab($).catch(() => undefined)
  await startJobs($, options)
}

/** The commands and the Bash call the Jobs tab opens on (prompt.submit is wired in register.tsx). */
export const registerPane = (on: Parameters<Register>[0]) => {
  for (const command of ['flow', 'flow-tree']) {
    on('command.run', { command }, async ($, e) => {
      const arg = String(e.args ?? '').trim().toLowerCase()
      const tab = arg === 'chat' || arg === 'this chat' ? 'chat' : arg === 'jobs' || arg === 'replay' || arg === 'settings' ? arg : undefined
      await openPane($, tab)
      return { text: 'Opened the Session flow pane.' }
    })
  }

  // /replay: the Replay tab, on step 1. The band's Replay button does the same (catch-all below).
  on('command.run', { command: 'replay' }, async $ => {
    if (!moduleOn('replay')) return { text: 'Replay is off. Turn it on with: flow.py config modules.replay true' }
    const n = await stepCount($)
    await replayOpened($)
    await openPane($, 'replay')
    return { text: n ? `Replay: ${n} edit${n === 1 ? '' : 's'} from the last turn that edited files.` : 'Replay: no edits recorded in this chat yet.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const result = await next(e)
    await jobsBash($, String(e.command ?? ''))
    return result
  })

  registerJobs(on)
  for (const t of TABS) {
    on('ui.press', { plugin: 'session-flow', element: `tab-${t.id}` }, async ($, e) => {
      await showTab($, t.id)
      return { element: e.element }
    })
  }
  on('ui.press', { plugin: 'session-flow', element: 'pane-hide' }, async ($, e) => {
    await hidePane($)
    return { element: e.element }
  })
  // Rows with an id in their key: tr:… (a tree row), c:… (a connector), sec-… and files-up/down;
  // Replay's band buttons (replay-open, replay-skip) and its tab (rp-prev, rp-next, rp:<n>);
  // the Settings tab (set:mod:<name>, set:limit-up|down, set:router, set:opener).
  on('ui.press', { plugin: 'session-flow' }, async ($, e, next) => {
    if (e.element.startsWith('tr:')) await pressRow($, e.element)
    else if (e.element === 'replay-open') {
      await replayOpened($)
      await openPane($, 'replay')
    } else if (await pressSettings($, e.element)) return { element: e.element }
    else if (await pressReplay($, e.element)) return { element: e.element }
    else if (!(await pressChat($, e.element))) return next(e)
    return { element: e.element }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button } = ui
    const width = Math.max(24, e.props.bodyColumns)
    const saved = await read($, tabAtom)
    const tabs = shownTabs()
    const tab = tabs.includes(saved) ? saved : 'jobs'
    const bar = tabLayout(tabs, width)
    const body =
      tab === 'chat'
        ? await drawChat($, e as never, ui, width)
        : tab === 'replay'
          ? await drawReplay($, e as never, ui, width)
          : tab === 'settings'
            ? await drawSettings($, e as never, ui, width)
            : await drawJobs($, e as never, ui, width)
    return (
      <Box flexDirection="column" width={width}>
        <Box key="tabs" flexDirection="row" justifyContent="space-between" width={width} flexShrink={0}>
          <Box flexDirection="row" gap={bar.gap}>
            {TABS.filter(t => tabs.includes(t.id)).map(t => (
              <Button key={`tab-${t.id}`} plain onPress={() => undefined}>
                <Text color={t.id === tab ? ACCENT : undefined} dimColor={t.id !== tab} bold={t.id === tab} underline={t.id === tab}>
                  {bar.short ? t.short : t.label}
                </Text>
              </Button>
            ))}
          </Box>
          <Button key="pane-hide" plain dimColor onPress={() => undefined}>
            Hide
          </Button>
        </Box>
        {body as never}
      </Box>
    )
  })
}
