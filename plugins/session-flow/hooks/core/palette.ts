// The plugin's one palette: band, pane, picker and the desktop progress bar all draw from it,
// so a colour means the same thing everywhere. Hex values read on light and dark terminals.
//   ACCENT  the plugin's own mark: titles, the current step, offers
//   INFO    links, buttons, a cold cache
//   GOOD    done, on, added lines
//   BAD     failed, at the limit, removed lines
export const ACCENT = '#d97757'
export const INFO = '#2563eb'
export const GOOD = '#16a34a'
export const BAD = '#dc2626'
export const ON_COLOR = '#ffffff'

// The desktop progress bar's fill, light to deep, around ACCENT.
export const BAR_LIGHT = '#f2b8a0'
export const BAR_MID = ACCENT
export const BAR_DEEP = '#b4532f'
// Its track and tick marks (light theme, then dark).
export const TRACK_LIGHT = '#f6e7e0'
export const TICK_LIGHT = '#ecc9b9'
export const TRACK_DARK = '#3a2a24'
export const TICK_DARK = '#5a3d31'
