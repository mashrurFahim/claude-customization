import { expect, mock, test } from 'claude-code/testing'

import { briefPrompt, houseStyle, isLong, parseGaps, tidy } from './shape'

// The Shape offer (modules/shape.tsx): a 120+ word draft gets a Shape button in the band; a model
// runs only on the press (or /shape <text>), on Haiku; the brief replaces the draft. No brain-dump
// mod is loaded: these run the plugin alone.

type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]
// Typed loosely: the AskUserQuestion matcher's full type is too deep for tsc.
type LooseOn = (event: string, match: object, hook: (_$: unknown, e: { questions: { question: string }[] }) => Promise<unknown>) => void

const CONFIG = '/home/u/.claude/session-flow/config.json'
const ON = (): Record<string, string> => ({ [CONFIG]: JSON.stringify({ modules: { shape: true } }) })

const BRIEF = `THE JOB
Write a one-page summary of the Q3 churn numbers for Ben.

THE WHY
For Ben, for the Monday team call.

THE GUARDRAILS
- Use the Stripe export from 3 October.

DONE MEANS
- Ben reads it in two minutes and knows the top three reasons.`

const filler =
  'so basically I was thinking about the churn thing and um we need something for Ben for Monday and it should use the Stripe export from the third of October and keep it short like under three hundred words and I want the top three reasons people leave and honestly I keep going back and forth on how much detail to put in because Ben does not like long docs'
const LONG = `${filler} ${filler} ${filler}`.split(/\s+/).slice(0, 150).join(' ')
const SHORT = LONG.split(' ').slice(0, 20).join(' ')

type Opts = { files?: Record<string, string>; draft?: string; gaps?: string; fail?: boolean; answer?: string }

function rig(on: On, o: Opts = {}) {
  const files: Record<string, string> = o.files ?? ON()
  const box = { text: o.draft ?? LONG }
  const models: { model?: string; system?: string; prompt?: unknown }[] = []
  const filled: string[] = []
  const toasts: string[] = []
  const asked: string[] = []
  const run: string[][] = []
  on('session.id', () => ({ value: 'sess-shape-1' }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }))
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(2)
    run.push(args)
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[1] === '--version') return ok('Python 3.12.0')
    const i = args.indexOf('config')
    if (i >= 0 && args[i + 1] === 'modules.shape') files[CONFIG] = JSON.stringify({ modules: { shape: args[i + 2] === 'true' } })
    return ok()
  })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text))
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.log', () => ({ value: undefined }))
  on('tool.register', () => ({ value: { tool: 'x' } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.read', () => ({ value: { text: box.text, cursor: box.text.length } }) as never)
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    box.text = e.text
    return { isFilled: true, text: e.text, cursor: e.text.length } as never
  })
  ;(on as unknown as LooseOn)('tool.call', { tool: 'AskUserQuestion' }, async (_$, e) => {
    const q = e.questions[0]?.question ?? ''
    asked.push(q)
    return { result: { questions: e.questions, answers: { [q]: o.answer ?? 'Monday' } } }
  })
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('model.complete', (_, e) => {
    models.push(e as never)
    if (o.fail) return { value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: {} } } as never
    const gaps = String((e as { system?: string }).system ?? '').includes('Return JSON only')
    return { value: { isAnswered: true, text: gaps ? (o.gaps ?? '{"questions":[]}') : BRIEF, usage: {} } } as never
  })
  mock.clock(on, { now: 100_000_000 })
  return { box, models, filled, toasts, asked, run, files }
}

const BAND = (isWorking = false) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

const start = ($: any) => $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
const texts = async (v: any) => ((await v.findAll({ type: 'Text' })) as { text: string }[]).map(t => t.text).join(' ')
const shapeCmd = ($: any, args: string) => $.command.run({ command: 'shape', name: 'shape', args })

test('the rules: 120+ words, not a slash command, not already a brief', async () => {
  expect(isLong(LONG)).toBe(true)
  expect(isLong(SHORT)).toBe(false)
  expect(isLong(`/shape ${LONG}`)).toBe(false)
  expect(isLong(`THE JOB\n${LONG}`)).toBe(false)
  expect(houseStyle('a — b – c')).toBe('a, b, c')
  expect(tidy('```\nSure:\nTHE JOB\nx\n```')).toBe('THE JOB\nx')
  expect(parseGaps('{"questions":[{"q":"When","options":["Mon","Tue","Other"]},{"q":"x","options":["one"]}]}')).toEqual([{ q: 'When?', options: ['Mon', 'Tue'] }])
  expect(() => parseGaps('no json')).toThrow()
  expect(briefPrompt('d', [{ q: 'When?', a: null }])).toContain('A: skipped, no answer')
})

test('off by default: no offer, no model call, /shape says how to turn it on', async ($, on) => {
  const r = rig(on, { files: {} })
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await v.find({ key: 'shape-go' })).toBeUndefined()
  await v.unmount()
  expect(JSON.stringify(await shapeCmd($, LONG))).toContain('Shape is off')
  expect(r.models.length).toBe(0)
})

test('a long draft gets the offer and no model call; a short one gets nothing; hidden while working', async ($, on) => {
  const r = rig(on)
  await start($)
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('Long prompt (150 words)')
  expect(await v.find({ key: 'shape-go' })).toBeDefined()
  await v.unmount()
  const w = await $.ui.mount(BAND(true))
  expect(await w.find({ key: 'shape-go' })).toBeUndefined()
  await w.unmount()
  r.box.text = SHORT
  const s = await $.ui.mount(BAND())
  expect(await s.find({ key: 'shape-go' })).toBeUndefined()
  await s.unmount()
  expect(r.models.length).toBe(0)
})

test('Shape: gap check and brief on Haiku, questions asked, the brief replaces the draft', async ($, on) => {
  const r = rig(on, { gaps: '{"questions":[{"q":"Which day is the call?","options":["Monday","Tuesday"]}]}' })
  await start($)
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'shape-go' })
  await v.unmount()
  expect(r.models.length).toBe(2)
  expect(r.models.every(m => m.model === 'haiku')).toBe(true)
  expect(r.asked).toEqual(['Which day is the call?'])
  expect(String(r.models[1]?.prompt)).toContain('A: Monday')
  expect(r.filled.length).toBe(1)
  for (const h of ['THE JOB', 'THE WHY', 'THE GUARDRAILS', 'DONE MEANS']) expect(r.filled[0]).toContain(h)
  expect(r.toasts.join(' ')).toContain('Shaped into a brief')
  // The box now holds the brief: no offer.
  const after = await $.ui.mount(BAND())
  expect(await after.find({ key: 'shape-go' })).toBeUndefined()
  await after.unmount()
})

test('a failed model call leaves the draft as it was and says why', async ($, on) => {
  const r = rig(on, { fail: true })
  await start($)
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'shape-go' })
  await v.unmount()
  expect(r.filled.length).toBe(0)
  expect(r.box.text).toBe(LONG)
  expect(r.toasts.join(' ')).toContain('overloaded')
  expect(r.run.some(a => a.includes('log') && a.some(x => x.includes('overloaded')))).toBe(true)
})

test('Not now hides the offer', async ($, on) => {
  rig(on)
  await start($)
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'shape-skip' })
  await v.unmount()
  const w = await $.ui.mount(BAND())
  expect(await w.find({ key: 'shape-go' })).toBeUndefined()
  await w.unmount()
})

test('/shape on|off switches the module through flow.py; /shape <text> shapes that text', async ($, on) => {
  const r = rig(on, { files: {} })
  await start($)
  expect(JSON.stringify(await shapeCmd($, 'on'))).toContain('Shape is on')
  expect(r.run.some(a => a.join(' ').includes('config modules.shape true'))).toBe(true)
  const out = JSON.stringify(await shapeCmd($, 'please write the churn summary for Ben'))
  expect(out).toContain('Shaped into a brief')
  expect(r.filled[0]).toContain('THE JOB')
  expect(JSON.stringify(await shapeCmd($, 'off'))).toContain('Shape is off')
  expect(r.run.some(a => a.join(' ').includes('config modules.shape false'))).toBe(true)
})
