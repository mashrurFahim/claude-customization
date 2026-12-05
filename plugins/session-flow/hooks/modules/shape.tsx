import type { EngineInterface } from 'claude-code'

import type { SlotEvent, SlotUi } from '../band/slots'
import { loadModules, moduleOn } from '../core/config'
import { log } from '../core/log'
import { flow } from '../core/state'

// The 'offers' slot of the band (module: shape, OFF by default). Replaces the brain-dump mod.
//   Long prompt (152 words) · shape it into a brief?   [Shape] [Not now]
// While the draft in the prompt box has 120+ words, the band offers Shape. Nothing calls a model
// until the person presses it (or types /shape <text>). Then, on Haiku 5.5:
//   A. one small read for real gaps or conflicts: up to 3 questions, asked in the question dialog;
//   B. the brief itself, in 4 parts (THE JOB, THE WHY, THE GUARDRAILS, DONE MEANS).
// The brief replaces the draft in the prompt box; the person reads it and presses Enter.
// A failure leaves the draft as it was and says why (toast + flow.log).
// Switch: `flow.py config modules.shape true`, or /shape on | off.

export const MIN_WORDS = 120
const MODEL = 'haiku'
const HEADINGS = ['THE JOB', 'THE WHY', 'THE GUARDRAILS', 'DONE MEANS'] as const
const MAX_QUESTIONS = 3
const SKIPPED = 'skipped, no answer'
const DONE_TOAST = 'Shaped into a brief. Check it, then press Enter.'
// The dialog's chip holds 12 characters at most.
const askHeader = (i: number, n: number) => `Shape ${i} of ${n}`

const SYSTEM = `You rewrite a person's loose prompt (often a spoken brain dump) into a clear brief for an AI assistant.

Output exactly this shape and nothing else, no preamble, no code fences:

THE JOB
<one or two lines: what to make or do>

THE WHY
<who it is for and what it is used for>

THE GUARDRAILS
- <rules, limits, things to avoid, sources to use>

DONE MEANS
- <how we know it is finished and right>

Rules:
- Keep every fact, name, number, date, link, file and tool from the dump. Drop only filler and repeats.
- Add no new facts, numbers, names or requirements that are not in the dump.
- Where the dump says nothing for a part, write "unknown: ask me" for that part.
- The prompt may carry <answers>: follow-up questions the person answered. Treat each answer as their own words and use it in the part it belongs to. Where an answer says it was skipped, write that point as "unknown: ask me" in the part it belongs to.
- Write in the person's voice (I, we, my), as if they wrote the brief themselves.
- Plain, short English. Short lines and bullets.
- Never use em dashes or en dashes.`

const GAPS_SYSTEM = `You read a person's loose prompt (often a spoken brain dump) before it is turned into a brief for an AI assistant.
Find only real gaps: two instructions in the dump that contradict each other, or a must-know fact that is missing and would change the work (for example who it is for, the deadline, the format, or which source to use).

Return JSON only, no prose, no code fences, in exactly this shape:
{"questions":[{"q":"<short question ending in a question mark>","options":["<option>","<option>"]}]}

Rules:
- 0 to 3 questions. When the dump is clear, return {"questions":[]}. Fewer is better.
- Never ask about something the dump already answers, and never ask about style or nice-to-haves.
- For a conflict, name both sides in the question and offer each side as an option.
- Each question has 2 or 3 short options (1 to 5 words), taken from the dump where possible. No "Other" option; the person can type their own.
- Plain, short English. Never use em dashes or en dashes.`

export type Gap = { q: string; options: string[] }
export type QA = { q: string; a: string | null }

/** The draft's state: long enough for the offer, the offer put aside, what is running now. */
let long = false
let dismissed = false
let stage = ''

export const countWords = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

/** A draft worth offering: 120+ words, not a slash command, not already a brief. */
export const isLong = (text: string) => {
  const t = text.trim()
  if (!t || t.startsWith('/') || t.includes('THE JOB')) return false
  return countWords(t) >= MIN_WORDS
}

const stripFences = (raw: string) =>
  raw
    .trim()
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/\n?```$/, '')
    .trim()

/** No em or en dashes, even when the model slips. */
export const houseStyle = (raw: string) => raw.replace(/\s*[—–]\s*/g, ', ')

/** The brief from the reply: no fences, nothing before THE JOB. */
export const tidy = (raw: string) => {
  const t = houseStyle(stripFences(raw))
  const start = t.indexOf('THE JOB')
  return start > 0 ? t.slice(start) : t
}

export const hasAllHeadings = (text: string) => HEADINGS.every(h => text.includes(h))

const failWhy = (r: { reason: string; error?: string; status?: number | null }) =>
  r.reason === 'api-error'
    ? `the model call failed (${r.error}${r.status ? ` ${r.status}` : ''})`
    : r.reason === 'aborted'
      ? 'the model call timed out'
      : 'the model gave no text'

/** Step A's reply as questions. Throws on anything that is not the JSON asked for. */
export const parseGaps = (raw: string): Gap[] => {
  const t = stripFences(raw)
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a < 0 || b <= a) throw new Error('no JSON object in the reply')
  const json = JSON.parse(t.slice(a, b + 1)) as { questions?: unknown }
  if (!Array.isArray(json.questions)) throw new Error('no questions list in the reply')
  const out: Gap[] = []
  for (const item of json.questions) {
    if (out.length >= MAX_QUESTIONS) break
    const { q, options } = (item ?? {}) as { q?: unknown; options?: unknown }
    if (typeof q !== 'string' || !q.trim() || !Array.isArray(options)) continue
    const opts: string[] = []
    for (const o of options) {
      const label = typeof o === 'string' ? houseStyle(o.trim()) : ''
      if (!label || /^other$/i.test(label) || opts.includes(label)) continue
      if (opts.length < 3) opts.push(label)
    }
    if (opts.length < 2) continue
    let question = houseStyle(q.trim())
    if (!question.endsWith('?')) question = `${question}?`
    out.push({ q: question, options: opts })
  }
  return out
}

export const briefPrompt = (dump: string, qa: QA[]) => {
  let p = `Here is the brain dump. Rewrite it into the brief.\n\n<dump>\n${dump}\n</dump>`
  if (qa.length) {
    const lines = qa.map(x => `Q: ${x.q}\nA: ${x.a ?? SKIPPED}`).join('\n\n')
    p += `\n\nI asked the person these follow-up questions first. Use their answers in the brief. For a skipped one, write that point as "unknown: ask me" in the part it belongs to.\n\n<answers>\n${lines}\n</answers>`
  }
  return p
}

function redraw($: EngineInterface) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // The next draw catches up.
  }
}

async function note($: EngineInterface, line: string) {
  await flow($, ['log', `shape: ${line}`]).catch(() => undefined)
}

function setStage($: EngineInterface, text: string) {
  stage = text
  try {
    $.ui.status(text || undefined)
  } catch {
    // The band shows it too.
  }
  redraw($)
}

/** Step A. Never throws: a failed call or bad JSON means zero questions, logged. */
async function findGaps($: EngineInterface, dump: string): Promise<Gap[]> {
  try {
    const r = await $.model.complete({
      model: MODEL,
      system: GAPS_SYSTEM,
      prompt: `Here is the brain dump. Return the JSON.\n\n<dump>\n${dump}\n</dump>`,
      maxTokens: 800,
      timeoutMs: 45_000,
    })
    if (!r.isAnswered) {
      await note($, `gap check failed: ${failWhy(r)}; going on with 0 questions`)
      return []
    }
    try {
      return parseGaps(r.text)
    } catch (err) {
      await note($, `gap check reply unreadable (${err instanceof Error ? err.message : String(err)}); going on with 0 questions`)
      return []
    }
  } catch (err) {
    await note($, `gap check threw: ${String(err)}; going on with 0 questions`)
    return []
  }
}

/** Asks each gap in the question dialog. Dismissing one skips it. */
async function askGaps($: EngineInterface, gaps: Gap[]): Promise<QA[]> {
  const out: QA[] = []
  for (const [i, g] of gaps.entries()) {
    setStage($, `Shaping: question ${i + 1} of ${gaps.length}`)
    let a: string | null = null
    try {
      a = (await $.ui.ask(g.q, { options: g.options, header: askHeader(i + 1, gaps.length) })).trim() || null
    } catch {
      a = null
    }
    out.push({ q: g.q, a })
  }
  return out
}

/** Step B: the brief, with the answers. */
async function writeBrief($: EngineInterface, dump: string, qa: QA[]): Promise<string> {
  const r = await $.model.complete({
    model: MODEL,
    system: SYSTEM,
    prompt: briefPrompt(dump, qa),
    maxTokens: 2000,
    timeoutMs: 60_000,
  })
  if (!r.isAnswered) throw new Error(failWhy(r))
  const brief = tidy(r.text)
  if (!hasAllHeadings(brief)) throw new Error('the brief came back without all four parts')
  return brief
}

/** Shapes `text` and puts the brief in the prompt box. Returns the line to show. */
export async function shapeText($: EngineInterface, text: string) {
  if (stage) return 'Already shaping a prompt.'
  const dump = text.trim()
  if (!dump) return 'Nothing to shape: the prompt box is empty.'
  const started = await $.clock.now()
  let qa: QA[] = []
  let brief = ''
  try {
    setStage($, 'Shaping: reading for gaps')
    qa = await askGaps($, await findGaps($, dump))
    setStage($, 'Shaping: writing the brief')
    brief = await writeBrief($, dump, qa)
  } catch (err) {
    setStage($, '')
    const why = err instanceof Error ? err.message : String(err)
    await note($, `failed (${qa.length} questions): ${why}`)
    return `Could not shape it: ${why}. Your prompt is unchanged.`
  }
  setStage($, '')
  const secs = (((await $.clock.now()) - started) / 1000).toFixed(1)
  const skipped = qa.filter(x => x.a === null).length
  await note($, `shaped in ${secs}s: ${qa.length} questions, ${qa.length - skipped} answered, ${skipped} skipped`)
  const filled = await $.prompt.fill({ text: brief, mode: 'replace' }).catch(() => null)
  if (!filled?.isFilled) {
    const why = filled?.refusal ? `the prompt box refused it (${filled.refusal})` : 'the prompt box did not take it'
    await note($, `prompt.fill: ${why}`)
    return `Could not shape it: ${why}.`
  }
  long = false
  redraw($)
  return DONE_TOAST
}

/** The Shape button: shapes the draft as it stands now and says how it went. */
export async function shapeDraft($: EngineInterface) {
  const box = await $.prompt.read().catch(() => ({ text: '', cursor: 0 }))
  const out = await shapeText($, box.text)
  try {
    $.ui.toast(out)
  } catch {
    // flow.log has it.
  }
}

/** Each change of the draft (prompt.edit, prompt.change): redraw only when the offer appears or goes. */
export function draft($: EngineInterface, text: string) {
  if (!moduleOn('shape')) return
  const was = long && !dismissed
  long = isLong(text)
  if (!long) dismissed = false
  if (was !== (long && !dismissed)) redraw($)
}

/** Not now: hidden until the draft is short again (sent, cleared or cut). */
export function dismiss($: EngineInterface) {
  dismissed = true
  redraw($)
}

/** The band slot: the offer, or what the shaping is doing now. The draft is read as it stands. */
export async function slot($: EngineInterface, e: SlotEvent, ui: SlotUi) {
  if (!moduleOn('shape') || e.props.isWorking) return null
  const { Box, Text, Button } = ui
  if (stage) return <Text dimColor>{`${stage}…`}</Text>
  if (dismissed) return null
  const box = await $.prompt.read().catch(() => ({ text: '', cursor: 0 }))
  long = isLong(box.text)
  if (!long) return null
  return (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
      <Text dimColor>{`Long prompt (${countWords(box.text)} words) · shape it into a brief?`}</Text>
      <Box flexDirection="row" gap={1}>
        <Button key="shape-go" label="Shape" variant="primary" onPress={() => undefined} />
        <Button key="shape-skip" plain dimColor onPress={() => undefined}>
          Not now
        </Button>
      </Box>
    </Box>
  )
}

export async function start($: EngineInterface) {
  await $.command.register({
    name: 'shape',
    description: 'Shape a long prompt into a 4-part brief on Haiku (job, why, guardrails, done means). /shape <text>, or /shape on | off',
    argumentHint: '[on | off | <text>]',
    immediate: true,
  })
}

/** /shape on | off | <text>. */
export async function command($: EngineInterface, args: string) {
  const a = args.trim()
  if (a === 'on' || a === 'off') {
    const r = await flow($, ['config', 'modules.shape', a === 'on' ? 'true' : 'false'])
    if (r.exitCode !== 0) {
      log($, `shape switch: ${r.stderr.trim()}`)
      return `Could not switch Shape ${a}: ${r.stderr.trim() || 'see flow.log'}`
    }
    await loadModules($)
    redraw($)
    return a === 'on'
      ? `Shape is on: a prompt of ${MIN_WORDS}+ words gets a Shape button above the box. Nothing runs until you press it.`
      : 'Shape is off.'
  }
  if (!moduleOn('shape')) return 'Shape is off. Type /shape on (or flow.py config modules.shape true) to turn it on.'
  if (!a) return `Shape is on. Type ${MIN_WORDS}+ words in the box and press Shape above it, or type /shape <text>. /shape off turns it off.`
  return shapeText($, a)
}
