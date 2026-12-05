import type { Register } from 'claude-code'

import { installBand } from './band/band'
import { loadModules } from './core/config'
import { log } from './core/log'
import { flowContext } from './core/platform'
import { shared } from './core/state'
import { begin as startFlow, afterTurn as turnFlow } from './modules/flow'
import { handoffNow, keepWarm, start as startMeter, turn as turnMeter } from './modules/meter'
import { command as reflectCommand, press as reflectPress, start as startReflect, submit as reflectSubmit } from './modules/reflect'
import { start as startProgress, tool as toolProgress, turn as turnProgress } from './modules/progress'
import { start as startReplay, tool as toolReplay, turn as turnReplay } from './modules/replay'
import { command as shapeCommand, dismiss as shapeDismiss, draft as shapeDraftChanged, shapeDraft, start as startShape } from './modules/shape'
import { chatCommand, chatSpawn, chatStep, chatTool, chatTurn } from './pane/chat'
import { jobsPrompt } from './pane/jobs'
import { registerPane, startPane } from './pane/pane'

// Only wiring. The engine allows one handler per event without a matcher, and it follows `$`
// only into functions declared or imported here, so each module exports start/turn/tool
// functions and this file calls them in order. A module switched off in config.json
// (modules.<name>) is still called and does nothing.
export const register: Register = (on, options) => {
  installBand(on)
  registerPane(on)

  on('session.start', async ($, e, next) => {
    shared.ctx = await flowContext($)
    await loadModules($)
    await startFlow($, options).catch(err => log($, `flow: ${String(err)}`))
    await startProgress($).catch(err => log($, `progress: ${String(err)}`))
    await startMeter($).catch(err => log($, `meter: ${String(err)}`))
    await startShape($).catch(err => log($, `shape: ${String(err)}`))
    await startReflect($).catch(err => log($, `reflect: ${String(err)}`))
    await startReplay($).catch(err => log($, `replay: ${String(err)}`))
    await startPane($, options).catch(err => log($, `pane: ${String(err)}`))
    return next(e)
  })

  // flow.py writes the pending file during a turn: look right after it, not only on the timer.
  // A helper's turn ends only its row in the pane; the main chat's runs every module.
  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      await loadModules($) // a Settings change made in another chat
      await turnFlow($)
      await turnProgress($)
      await turnMeter($).catch(() => undefined)
      await turnReplay($).catch(err => log($, `replay: ${String(err)}`))
    }
    const r = await next(e)
    await chatTurn($, e).catch(err => log($, `this chat turn: ${String(err)}`))
    return r
  })

  // One unfiltered tool.call (Bash has its own, in the pane): Replay records an edit before it
  // runs (a Write's old text is read first); the plan and to-do tools feed the bar; then the
  // pane's Task tab (chat details) counts the call (connectors, files, skills, helper steps).
  on('tool.call', async ($, e, next) => {
    await toolReplay($, e)
    const r = await toolProgress($, e, next)
    await chatTool($, e, r).catch(err => log($, `this chat tool: ${String(err)}`))
    return r as never
  })

  // Helpers in the Task tab's chat details: a spawn adds a row, each model request moves it on.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    await chatSpawn($, e, r).catch(err => log($, `this chat spawn: ${String(err)}`))
    return r
  })
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (e.agentId) await chatStep($, e, r).catch(err => log($, `this chat step: ${String(err)}`))
    return r
  })

  // A typed slash command that is a skill counts as a use (commands with their own handler too).
  on('command.run', async ($, e, next) => {
    const r = await next(e)
    await chatCommand($, String(e.command ?? '')).catch(() => undefined)
    return r
  })

  // Meter: /handoff relays now, /keepwarm is manual; the band's buttons do the same.
  on('command.run', { command: 'handoff' }, async $ => ({ text: await handoffNow($) }))
  on('command.run', { command: 'keepwarm' }, async ($, e) => ({ text: await keepWarm($, e.args) }))
  on('ui.press', { plugin: 'session-flow', element: 'meter-handoff' }, async ($, e) => {
    $.ui.toast(await handoffNow($))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'meter-warm' }, async ($, e) => {
    $.ui.toast(await keepWarm($, 'off'))
    return { element: e.element }
  })

  // Shape (off by default): the draft's length decides the offer; a model runs only on Shape or /shape.
  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    if (r && typeof r.text === 'string') shapeDraftChanged($, r.text)
    return r
  })
  on('prompt.change', async ($, e, next) => {
    shapeDraftChanged($, e.text)
    return next(e)
  })
  on('command.run', { command: 'shape' }, async ($, e) => ({ text: await shapeCommand($, e.args) }))
  on('ui.press', { plugin: 'session-flow', element: 'shape-go' }, async ($, e) => {
    void shapeDraft($).catch(err => log($, `shape: ${String(err)}`))
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'shape-skip' }, async ($, e) => {
    shapeDismiss($)
    return { element: e.element }
  })

  // One prompt.submit: the pane (Task tab) opens on a flow message; Reflect (off by default) puts the
  // person's own prompt through a word filter, and a correction gets one Haiku draft in the
  // background, offered in the band once the turn is done.
  on('prompt.submit', async ($, e, next) => {
    await jobsPrompt($, String(e.text ?? ''))
    const kind = e.origin?.kind
    if (kind === 'composer' || kind === 'bridge') reflectSubmit($, String(e.text ?? ''))
    return next(e)
  })
  on('command.run', { command: 'reflect' }, async ($, e) => ({ text: await reflectCommand($, e.args) }))
  on('ui.press', { plugin: 'session-flow', element: 'reflect-claude' }, async ($, e) => {
    await reflectPress($, 'claude')
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'reflect-folder' }, async ($, e) => {
    await reflectPress($, 'folder')
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'reflect-skip' }, async ($, e) => {
    await reflectPress($, 'skip')
    return { element: e.element }
  })
  on('ui.press', { plugin: 'session-flow', element: 'reflect-open' }, async ($, e) => {
    await reflectPress($, 'open')
    return { element: e.element }
  })
}
