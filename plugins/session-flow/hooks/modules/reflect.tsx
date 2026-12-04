import type { EngineInterface, SessionMessage } from 'claude-code'

import type { SlotEvent, SlotUi } from '../band/slots'
import { loadModules, moduleOn, setting } from '../core/config'
import { log } from '../core/log'
import { configDir, homeDir, openUrl } from '../core/platform'
import { ACCENT, flow } from '../core/state'

// The reflect offer (module: reflect, OFF by default). Replaces the benAI reflect mod.
//   ● Save this as a rule?
//   "Never use em dashes in newsletter copy."
//   [Save to CLAUDE.md] [Save to folder] [Skip]
// A prompt that reads like a correction (a cheap word filter: no, don't, never, instead …) gets
// ONE background model call on Haiku 5.5 that drafts a general rule from it and the last reply,
// or answers NONE. No classify call: the draft's NONE does that job. The offer shows in the
// band's offers slot once the turn is done (the band hides it while working).
//   Save to CLAUDE.md: adds "- <rule> (added <date>)" under "## Rules from corrections" in the
//     global CLAUDE.md (<config dir>/CLAUDE.md), keeping every other line.
//   Save to folder: writes <slug>.md into reflect.folder (config.json); with none set it asks
//     once and stores the answer with `flow config reflect.folder`.
// Switch: `flow.py config modules.reflect true`, or /reflect on | off. /reflect <text> drafts a
// rule from that text. Events go to flow.log (no mods-logs, no switches.json, no store).

const MODEL = 'haiku'
const HEADING = '## Rules from corrections'
const DEFAULT_FOLDER = '~/Documents/rules'
const CANCEL = 'Cancel'
const SAVED_MS = 8000
import { BAD, GOOD } from '../core/palette'

// The cheap first pass: only prompts with one of these go on to the model.
const HINTS = [
  /\bno\b/i,
  /\bdon'?t\b/i,
  /\bdo not\b/i,
  /\bnever\b/i,
  /\bstop\b/i,
  /\binstead\b/i,
  /\bi said\b/i,
  /\bwrong\b/i,
  /\btoo (long|short|much|many|wordy|formal|casual)\b/i,
  /\bshorter\b/i,
  /\bnot like that\b/i,
  /\balways\b/i,
  /\buse\b.{1,40}\bnot\b/i,
  /\bremove\b/i,
  /\bavoid\b/i,
]

export type Offer = {
  phase: 'offer' | 'saved'
  rule: string
  slug: string
  correction: string
  /** saved: where it went (full and with ~). */
  path: string
  shortPath: string
  /** A line under the offer: why a save failed, or "Already saved". */
  note: string
}

/** The offer on show, or null. Bumped on every prompt, so a slow draft for an older one is dropped. */
let offer: Offer | null = null
let gen = 0
let savedAt = 0

/** True for a prompt worth one draft call: a hint word, not a slash command, not huge. */
export function looksLikeCorrection(text: string) {
  const t = text.trim()
  if (!t || t.startsWith('/') || t.length > 1500) return false
  return HINTS.some(re => re.test(t))
}

/** One plain line: no em or en dashes, a capital, a full stop. */
export function cleanRule(raw: string) {
  let r = raw
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-*"'`\s]+|["'`\s]+$/g, '')
  if (!r) return ''
  r = r[0]!.toUpperCase() + r.slice(1)
  if (!/[.!?]$/.test(r)) r += '.'
  return r
}

const STOP = new Set(['a', 'an', 'the', 'in', 'on', 'of', 'to', 'for', 'and', 'or', 'with', 'when', 'any', 'all', 'my', 'your'])

export function cleanSlug(raw: string, rule: string) {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .split('-')
      .filter(Boolean)
  let w = words(raw)
  if (w.length < 2) w = words(rule).filter(x => !STOP.has(x))
  return w.slice(0, 6).join('-').slice(0, 60) || 'rule'
}

export function draftPrompt(correction: string, lastReply: string) {
  return `A person corrected an AI assistant. Turn the correction into ONE general rule the assistant should follow in every future chat.

The assistant's last reply (first 1,500 characters):
<reply>
${lastReply}
</reply>

The person's message:
<correction>
${correction}
</correction>

Rules for the rule:
- One line, plain imperative English, under 20 words. Example: Never use em dashes in newsletter copy.
- General enough to apply next time, specific enough to act on. Name the kind of work it applies to when that matters.
- No em dashes or en dashes.

Also give a 3 to 6 word kebab-case slug for it, for example no-em-dashes-in-newsletters.

Reply with JSON only: {"rule": "...", "slug": "..."}
If the message is not a correction, or holds no lasting lesson (a one-off fix to this task only), reply {"rule": "NONE", "slug": ""}.`
}

/** The draft's reply as a rule and slug; null for NONE or nothing usable. */
export function parseDraft(text: string): { rule: string; slug: string } | null {
  const m = /\{[\s\S]*\}/.exec(text)
  let rule = ''
  let slug = ''
  if (m) {
    try {
      const j = JSON.parse(m[0]) as { rule?: unknown; slug?: unknown }
      rule = typeof j.rule === 'string' ? j.rule : ''
      slug = typeof j.slug === 'string' ? j.slug : ''
    } catch {
      // Fall through to the first line.
    }
  }
  if (!rule) rule = text.split('\n').find(l => l.trim()) ?? ''
  if (!rule || /^none\.?$/i.test(rule.trim())) return null
  const clean = cleanRule(rule)
  if (!clean || /^none\.?$/i.test(clean) || clean.startsWith('{')) return null
  return { rule: clean, slug: cleanSlug(slug, clean) }
}

/** Adds the rule under the heading (made at the end when missing), keeping every other line. */
export function withRule(old: string, line: string) {
  const lines = old.split('\n')
  const at = lines.findIndex(l => l.trim() === HEADING)
  if (at === -1) {
    const base = old.replace(/\s+$/, '')
    return `${base}${base ? '\n\n' : ''}${HEADING}\n\n${line}\n`
  }
  let end = lines.length
  for (let k = at + 1; k < lines.length; k += 1) {
    if (/^#{1,2}\s/.test(lines[k]!)) {
      end = k
      break
    }
  }
  let last = end
  while (last > at + 1 && !lines[last - 1]!.trim()) last -= 1
  const before = lines.slice(0, last)
  if (last === at + 1) before.push('')
  const after = lines.slice(end)
  const out = [...before, line, ...(after.length ? ['', ...after] : [])].join('\n')
  return out.endsWith('\n') ? out : `${out}\n`
}

export function ruleNote(o: { rule: string; correction: string }, date: string) {
  const title = o.rule.replace(/[.!?]+$/, '')
  const why = o.correction.replace(/\s+/g, ' ').trim().slice(0, 200).replace(/"/g, "'")
  return `---
type: rule
status: active
date: ${date}
source: correction in a Claude Code chat
tags: [rule]
---

# ${title}

${o.rule}

Why: "${why}"
`
}

function redraw($: EngineInterface) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next draw catches up.
  }
}

async function note($: EngineInterface, line: string) {
  await flow($, ['log', `reflect: ${line}`]).catch(() => undefined)
}

async function today($: EngineInterface) {
  const d = new Date(await $.clock.now())
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

async function tilde($: EngineInterface, p: string) {
  const home = await homeDir($)
  return home && p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p
}

async function expand($: EngineInterface, p: string) {
  let r = p.trim()
  const home = await homeDir($)
  if (r === '~') r = home
  else if (r.startsWith('~/')) r = `${home}${r.slice(1)}`
  return r.replace(/\/+$/, '')
}

function lastReply(messages: readonly SessionMessage[]) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]!
    if (m.role === 'assistant' && m.text.trim()) return m.text
  }
  return ''
}

/** The one Haiku call. Returns the draft, or null (NONE, a stale prompt, a failed call: logged). */
async function draft($: EngineInterface, text: string, reply: string, mine: number) {
  const r = await $.model.complete({ model: MODEL, prompt: draftPrompt(text, reply.slice(0, 1500)), maxTokens: 300, timeoutMs: 30_000 })
  if (!r.isAnswered) {
    await note($, `draft failed: ${r.reason}`)
    return null
  }
  if (mine !== gen) return null
  return parseDraft(r.text)
}

/** prompt.submit (the person's own prompt): a new prompt drops an unanswered offer; a correction gets a draft. */
export function submit($: EngineInterface, text: string) {
  if (!moduleOn('reflect')) return
  gen += 1
  if (offer?.phase === 'offer') {
    offer = null
    redraw($)
  }
  if (!looksLikeCorrection(text)) return
  void check($, text, gen).catch(err => note($, `check: ${String(err)}`))
}

async function check($: EngineInterface, text: string, mine: number) {
  const reply = lastReply(await $.session.messages())
  if (!reply) return
  const d = await draft($, text, reply, mine)
  if (!d || mine !== gen) return
  offer = { phase: 'offer', ...d, correction: text.trim(), path: '', shortPath: '', note: '' }
  redraw($)
}

async function saveClaudeMd($: EngineInterface, o: Offer) {
  const path = `${await configDir($)}/CLAUDE.md`
  const old = (await $.fs.exists(path)) ? String(await $.fs.read(path)) : ''
  if (old.split('\n').some(l => l.startsWith(`- ${o.rule} (added `))) return { path, note: 'Already saved' }
  const next = withRule(old, `- ${o.rule} (added ${await today($)})`)
  const kept = new Set(next.split('\n'))
  if (next.length < old.length || old.split('\n').some(l => l.trim() && !kept.has(l))) throw new Error('the new CLAUDE.md would lose lines; nothing written')
  await $.fs.write(path, next)
  if (String(await $.fs.read(path)) !== next) throw new Error('CLAUDE.md did not read back as written')
  return { path, note: '' }
}

/** reflect.folder from config.json; else ask once and store the answer with flow config. */
async function pickFolder($: EngineInterface) {
  const set = setting('reflect', 'folder')
  if (set.trim()) return expand($, set)
  let answer = ''
  try {
    // The dialog needs two options; any other path is typed under Other.
    answer = (await $.ui.ask('Which folder should rule notes go in?', { options: [DEFAULT_FOLDER, CANCEL], header: 'Rules folder' })).trim()
  } catch {
    return ''
  }
  if (!answer || answer === CANCEL || (!answer.startsWith('/') && !answer.startsWith('~'))) return ''
  const r = await flow($, ['config', 'reflect.folder', answer])
  if (r.exitCode !== 0) await note($, `could not store reflect.folder: ${r.stderr.trim()}`)
  await loadModules($)
  return expand($, answer)
}

async function saveFolder($: EngineInterface, o: Offer) {
  const dir = await pickFolder($)
  if (!dir) return null
  let path = `${dir}/${o.slug}.md`
  for (let k = 2; (await $.fs.exists(path)) && k < 100; k += 1) path = `${dir}/${o.slug}-${k}.md`
  const text = ruleNote(o, await today($))
  await $.fs.write(path, text)
  if (String(await $.fs.read(path)) !== text) throw new Error('the rule file did not read back as written')
  return { path, note: '' }
}

async function hideLater($: EngineInterface, at: number) {
  await $.clock.sleep(SAVED_MS)
  if (offer?.phase === 'saved' && savedAt === at) {
    offer = null
    redraw($)
  }
}

/** The band's buttons: 'claude' (CLAUDE.md), 'folder', 'skip', 'open' (the saved file). */
export async function press($: EngineInterface, what: 'claude' | 'folder' | 'skip' | 'open') {
  const o = offer
  if (what === 'skip') {
    offer = null
    redraw($)
    return
  }
  if (what === 'open') {
    if (o?.path && !(await openUrl($, o.path))) await note($, `could not open ${o.path}`)
    return
  }
  if (!o || o.phase !== 'offer') return
  try {
    const r = what === 'claude' ? await saveClaudeMd($, o) : await saveFolder($, o)
    if (!r) {
      offer = { ...o, note: 'No folder picked. Nothing saved.' }
    } else {
      savedAt = await $.clock.now()
      offer = { ...o, phase: 'saved', path: r.path, shortPath: await tilde($, r.path), note: r.note }
      await note($, `saved to ${r.path}${r.note ? ` (${r.note})` : ''}`)
      void hideLater($, savedAt).catch(() => undefined)
    }
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    await note($, `save failed: ${why}`)
    offer = { ...o, note: `Could not save: ${why.slice(0, 120)}` }
  }
  redraw($)
}

/** The band slot (offers): the rule offer, or the saved line for 8 s. Hidden while working. */
export async function slot(_$: EngineInterface, e: SlotEvent, ui: SlotUi) {
  if (!moduleOn('reflect') || e.props.isWorking || !offer) return null
  const { Box, Text, Button } = ui
  const noop = () => undefined
  if (offer.phase === 'saved') {
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Text wrap="truncate-middle">
          <Text color={GOOD}>✓</Text>
          <Text>{` ${offer.note ? `${offer.note} in` : 'Saved to'} `}</Text>
          <Text dimColor>{offer.shortPath}</Text>
        </Text>
        <Button key="reflect-open" label="Open" onPress={noop} />
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={ACCENT}>●</Text>
        <Text bold> Save this as a rule?</Text>
      </Text>
      <Text>{`"${offer.rule}"`}</Text>
      <Box flexDirection="row" gap={1}>
        <Button key="reflect-claude" label="Save to CLAUDE.md" variant="primary" onPress={noop} />
        <Button key="reflect-folder" label="Save to folder" variant="secondary" onPress={noop} />
        <Button key="reflect-skip" plain dimColor onPress={noop}>
          Skip
        </Button>
      </Box>
      {offer.note ? <Text color={BAD}>{offer.note}</Text> : null}
    </Box>
  )
}

export async function start($: EngineInterface) {
  await $.command.register({
    name: 'reflect',
    description: 'Offer to save a correction as a rule (Haiku). /reflect on | off, or /reflect <text> to draft a rule from that text',
    argumentHint: '[on | off | <text>]',
    immediate: true,
  })
}

/** /reflect on | off | <text>. */
export async function command($: EngineInterface, args: string) {
  const a = args.trim()
  if (a === 'on' || a === 'off') {
    const r = await flow($, ['config', 'modules.reflect', a === 'on' ? 'true' : 'false'])
    if (r.exitCode !== 0) {
      log($, `reflect switch: ${r.stderr.trim()}`)
      return `Could not switch Reflect ${a}: ${r.stderr.trim() || 'see flow.log'}`
    }
    await loadModules($)
    if (a === 'off') offer = null
    redraw($)
    return a === 'on'
      ? 'Reflect is on: a prompt that corrects me gets a "Save this as a rule?" offer above the box (one Haiku call per correction).'
      : 'Reflect is off.'
  }
  if (!moduleOn('reflect')) return 'Reflect is off. Type /reflect on (or flow.py config modules.reflect true) to turn it on.'
  if (!a) return 'Reflect is on. Corrections get a "Save this as a rule?" offer; /reflect <text> drafts a rule from that text; /reflect off turns it off.'
  gen += 1
  const mine = gen
  const reply = lastReply(await $.session.messages().catch(() => [] as SessionMessage[]))
  const d = await draft($, a, reply || '(none)', mine)
  if (!d) return 'No lasting rule in that text. Nothing to save.'
  offer = { phase: 'offer', ...d, correction: a, path: '', shortPath: '', note: '' }
  redraw($)
  return `Drafted: "${d.rule}" Save it with the buttons above the box.`
}
