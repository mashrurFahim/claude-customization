import type { EngineInterface } from 'claude-code'

import { copyText, runFlow } from './platform'
import type { FlowCtx } from './platform'

// What the modules share inside one chat: the flow context, the surface the band was last
// drawn on, and the model picker's labels. A plugin has one hooks module, so plain
// module variables are the shared state.

export const shared: { ctx: FlowCtx; surface: string } = {
  ctx: { sid: '', claudeDir: '', flowPy: '', python: '' },
  surface: 'terminal',
}

export { ACCENT } from './palette'

export function flow($: EngineInterface, args: string[]) {
  return runFlow($, shared.ctx, args)
}
export function copy($: EngineInterface, text: string) {
  return copyText($, text, shared.surface)
}

// The model router's picker (band and pane). flow.py suggests; these only show and change.
export const MODEL_NAMES: Record<string, string> = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5' }
export const PICK_MODELS = ['opus', 'sonnet', 'haiku'] as const
export const EFFORTS = ['low', 'medium', 'high'] as const

/** 'Sonnet 5.5 · medium'; '' with no model (Claude Code's default). */
export const pickText = (model?: string, effort?: string) =>
  model ? `${MODEL_NAMES[model] ?? model}${effort ? ` · ${effort}` : ''}` : ''

/** The next effort in the picker's cycle: low → medium → high → low. */
export const nextEffort = (effort?: string) => {
  const i = EFFORTS.indexOf((effort ?? '') as (typeof EFFORTS)[number])
  return EFFORTS[(i + 1) % EFFORTS.length] ?? 'medium'
}

/** 'opus' -> 'Opus': a picker button's label. */
export const modelLabel = (m: string) => m.charAt(0).toUpperCase() + m.slice(1)
