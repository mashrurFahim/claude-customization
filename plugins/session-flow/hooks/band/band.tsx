import type { Register } from 'claude-code'

import { shared } from '../core/state'
import { slot as flowSlot } from '../modules/flow'
import { slot as meterSlot } from '../modules/meter'
import { slot as progressSlot } from '../modules/progress'
import { slot as reflectSlot } from '../modules/reflect'
import { slot as replaySlot } from '../modules/replay'
import { slot as shapeSlot } from '../modules/shape'
import { drawn } from './slots'

// One AbovePrompt renderer for the whole plugin. Each module has a slot (modules/*.tsx
// `slot`); the band draws the ones that have something to show, in this order, under
// whatever Claude Code or another mod drew above. No survey, no band.
export const installBand = (on: Parameters<Register>[0]) => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    shared.surface = e.surface
    if (e.props.hasSurvey) return next(e)
    const ui = $.ui.resolve(e)
    const { Box } = ui
    const slots = drawn([
      ['flow', await flowSlot($, e, ui).catch(() => null)],
      ['progress', await progressSlot($, e, ui).catch(() => null)],
      ['meter', await meterSlot($, e, ui).catch(() => null)],
      ['reflect', await reflectSlot($, e, ui).catch(() => null)],
      ['shape', await shapeSlot($, e, ui).catch(() => null)],
      ['replay', await replaySlot($, e, ui).catch(() => null)],
    ])
    if (!slots.length) return next(e)
    const rest = await next(e)
    return (
      <Box flexDirection="column">
        {rest}
        {slots.map(d => (
          <Box key={d.id} flexDirection="column">
            {d.el as never}
          </Box>
        ))}
      </Box>
    )
  })
}
