import type { EngineInterface } from 'claude-code'

// The band's slots. Each module exports one function, `slot($, e, ui)`, that returns its
// line (or lines) or null; band.tsx calls them in this order and stacks the ones that
// answered. The engine follows `$` only into functions declared or imported by name, so the
// order is written out in band.tsx rather than collected at run time.
//   1 flow step · 2 progress · 3 context meter · 4 offers (reflect, shape, replay)

export type SlotEvent = { surface: string; props: Record<string, unknown> }
/** The resolved UI elements (Box, Text, Button, and Svg on the desktop). */
export type SlotUi = ReturnType<EngineInterface['ui']['resolve']>
/** One drawn slot. */
export type Drawn = { id: string; el: unknown }

/** Keeps the slots that have something to show, in the order given. */
export const drawn = (parts: [id: string, el: unknown][]): Drawn[] => parts.filter(([, el]) => !!el).map(([id, el]) => ({ id, el }))
