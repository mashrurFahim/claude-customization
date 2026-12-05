import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import { moduleOn } from '../core/config'
import { drawReplay, opened as replayOpened, pressReplay, stepCount } from '../modules/replay'
import { drawDetails, pressChat, startChatTab, todoDrawer } from './chat'
import { ACCENT, CLOSE, PANE, READY_TABS, TABS, TITLE, pill, rule, tabLayout } from './common'
import { drawJobs, jobsBash, pressRow, readTree, registerJobs, startJobs } from './jobs'
import { drawSettings, pressSettings } from './settings'

// The one pane of the plugin, "Session flow" (/flow; /flow-tree stays as an alias), with tabs:
//   Task       only the job this chat belongs to: its name and status, its subtasks, and this
//              chat's to-do list under this chat's row (folds); below, the chat details
//              (Helpers, Connectors, Context files, Skills, cost; folded) (jobs.tsx, chat.tsx)
//   All jobs   the project's whole job tree, with each note's model and effort (jobs.tsx)
//   Replay     the last turn's edits, one diff at a time (modules/replay.tsx; off with modules.replay)
//   Settings   on/off per module, the token limit, the router and the opener (settings.tsx)
// The Task tab opens it by itself in a flow chat (tree_pane auto). Hide (the ✕ at the tab bar's
// right end; the active tab is a filled pill, a rule parts the bar from the body) closes it and keeps it
// from opening by itself in this chat until /flow; both the tab and Hide are kept in $.state.

// Shared with jobs.tsx (same keys). Kept per chat in $.state.
const tabAtom = atom({ plugin: 'session-flow', key: 'tab' } as const, 'task' as string)
const hiddenAtom = atom({ plugin: 'session-flow', key: 'paneHidden' } as const, false)

/** The tabs drawn now: the ready ones, minus Replay when its module is off. */
const shownTabs = (): readonly string[] => READY_TABS.filter(t => t !== 'replay' || moduleOn('replay'))
/** Tabs that draw the job tree, so the tree is read when one is shown. */
const treeTab = (tab: string) => tab === 'task' || tab === 'jobs'

/** /flow [task|jobs|replay|settings]: show the pane (and clear Hide), on the tab asked for. */
async function openPane($: EngineInterface, tab?: string) {
  await update($, hiddenAtom, () => false)
  if (tab && shownTabs().includes(tab)) await update($, tabAtom, () => tab)
  await $.ui.open({ id: PANE, title: TITLE })
  if (treeTab(await read($, tabAtom))) void readTree($, true).catch(() => undefined)
}

async function hidePane($: EngineInterface) {
  await update($, hiddenAtom, () => true)
  await $.ui.close({ id: PANE }).catch(() => undefined)
  $.ui.toast('Session flow pane hidden in this chat. Type /flow to show it again.')
}

async function showTab($: EngineInterface, tab: string) {
  await update($, tabAtom, () => tab)
  if (treeTab(tab)) void readTree($, true).catch(() => undefined)
}

/** Called from the plugin's one session.start hook (register.tsx). */
export async function startPane($: EngineInterface, options: PluginOptions) {
  await $.command.register({ name: 'flow', description: 'Show the Session flow pane: this chat\'s task and to-do, and all jobs of the project' })
  await $.command.register({ name: 'flow-tree', description: 'Show the Session flow pane (same as /flow)' })
  await startChatTab($).catch(() => undefined)
  await startJobs($, options)
}

/** The commands and the Bash call the pane opens on (prompt.submit is wired in register.tsx). */
export const registerPane = (on: Parameters<Register>[0]) => {
  for (const command of ['flow', 'flow-tree']) {
    on('command.run', { command }, async ($, e) => {
      const arg = String(e.args ?? '').trim().toLowerCase()
      const tab = ['task', 'chat', 'this chat'].includes(arg)
        ? 'task'
        : ['jobs', 'all', 'all jobs'].includes(arg)
          ? 'jobs'
          : arg === 'replay' || arg === 'settings'
            ? arg
            : undefined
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
    const tab = tabs.includes(saved) ? saved : 'task'
    const bar = tabLayout(tabs, width)
    const body =
      tab === 'task'
        ? await drawJobs($, e as never, ui, width, {
            todo: await todoDrawer($, ui, width - 2),
            details: moduleOn('inventory') ? await drawDetails($, e as never, ui, width) : null,
          })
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
                {t.id === tab ? (
                  <Text color={ACCENT} inverse bold>
                    {pill(bar.short ? t.short : t.label)}
                  </Text>
                ) : (
                  <Text dimColor>{pill(bar.short ? t.short : t.label)}</Text>
                )}
              </Button>
            ))}
          </Box>
          <Button key="pane-hide" plain dimColor onPress={() => undefined}>
            {CLOSE}
          </Button>
        </Box>
        <Text key="tabs-rule" dimColor wrap="truncate-end">{rule(width)}</Text>
        <Box key="tabs-gap" height={1} flexShrink={0} />
        {body as never}
      </Box>
    )
  })
}
