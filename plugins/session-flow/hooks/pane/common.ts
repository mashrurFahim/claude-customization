// What the pane's tabs share: its id, the tab list, colours and text helpers.

export const PANE = 'session-flow-tree'
export const TITLE = 'Session flow'

export { ACCENT, INFO, GOOD, BAD, ON_COLOR } from '../core/palette'

/** The pane's tabs, in order. A tab with ready: false is a slot for a later subtask and is not drawn. */
export const TABS = [
  { id: 'task', label: 'Task', short: 'Task', ready: true },
  { id: 'jobs', label: 'All jobs', short: 'Jobs', ready: true },
  { id: 'replay', label: 'Replay', short: 'Replay', ready: true },
  { id: 'settings', label: 'Settings', short: 'Set', ready: true },
] as const
export type TabId = (typeof TABS)[number]['id']
/** Each tab is drawn as a pill, one space either side of its label; the active one filled. */
export const pill = (label: string) => ` ${label} `
/** The close mark at the bar's right end. */
export const CLOSE = '✕'
/** The tab bar fits `width` columns: full labels 2 apart, else 1 apart, else short labels 1 apart
 *  (the close mark stays, 2 columns from the last tab). */
export function tabLayout(ids: readonly string[], width: number): { gap: number; short: boolean } {
  const tabs = TABS.filter(t => ids.includes(t.id))
  const fits = (gap: number, short: boolean) =>
    tabs.reduce((n, t) => n + pill(short ? t.short : t.label).length, 0) + gap * Math.max(0, tabs.length - 1) + 2 + CLOSE.length <= width
  if (fits(2, false)) return { gap: 2, short: false }
  if (fits(1, false)) return { gap: 1, short: false }
  return { gap: 1, short: true }
}
/** A thin rule `width` columns long, used to part the pane's blocks. */
export const rule = (width: number) => '─'.repeat(Math.max(2, width))
export const READY_TABS: readonly TabId[] = TABS.filter(t => t.ready).map(t => t.id)

// The state the tabs share is kept under the keys 'tab' (the tab shown) and 'paneHidden' (Hide
// pressed: no auto-open in this chat until /flow). The engine reads an atom only in the file
// that declares it, so each file that needs one declares it with the same key.

export const str = (v: unknown) => (typeof v === 'string' ? v : '')
export const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
export const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : [])
export const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
export const clip = (s: string, n = 70) => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat
}

/** Words wrapped to `width` columns; a word longer than the width is cut into pieces. */
export function wrapLines(text: string, width: number): string[] {
  const w = Math.max(8, width)
  const lines: string[] = []
  let cur = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word
    while (rest.length > w) {
      if (cur) lines.push(cur)
      cur = ''
      lines.push(rest.slice(0, w))
      rest = rest.slice(w)
    }
    if (!rest) continue
    if (!cur) cur = rest
    else if (cur.length + 1 + rest.length <= w) cur += ` ${rest}`
    else {
      lines.push(cur)
      cur = rest
    }
  }
  if (cur || !lines.length) lines.push(cur)
  return lines
}
