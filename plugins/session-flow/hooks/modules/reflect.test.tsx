import { expect, mock, test } from 'claude-code/testing'

import { cleanRule, looksLikeCorrection, parseDraft, withRule } from './reflect'

// The reflect offer (modules/reflect.tsx): a prompt that reads like a correction gets one Haiku
// draft (no classify call), offered in the band after the turn: Save to CLAUDE.md / Save to
// folder / Skip. No benAI reflect mod is loaded and none of its files are read.

type On = Parameters<NonNullable<Parameters<typeof test>[2]>>[1]
// Typed loosely: the AskUserQuestion matcher's full type is too deep for tsc.
type LooseOn = (event: string, match: object, hook: (_$: unknown, e: { questions: { question: string }[] }) => Promise<unknown>) => void

const CONFIG = '/home/u/.claude/session-flow/config.json'
const CLAUDE_MD = '/home/u/.claude/CLAUDE.md'
const ON = (extra: object = {}): Record<string, string> => ({ [CONFIG]: JSON.stringify({ modules: { reflect: true }, ...extra }) })
const REPLY = 'Here is the newsletter intro — with a dash or two — as asked.'
const DRAFT = '{"rule": "Never use em dashes in newsletter copy", "slug": "no-em-dashes-in-newsletters"}'

type Opts = { files?: Record<string, string>; draft?: string; fail?: boolean; answer?: string }

function rig(on: On, o: Opts = {}) {
  const files: Record<string, string> = o.files ?? ON()
  const models: { model?: string; prompt?: unknown }[] = []
  const classified: string[] = []
  const asked: string[] = []
  const run: string[][] = []
  const reads: string[] = []
  const opened: string[][] = []
  on('session.id', () => ({ value: 'sess-reflect-1' }))
  on('session.cwd', () => ({ value: '/home/u/proj' }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'write the intro', toolUses: [] }, { role: 'assistant', text: REPLY, toolUses: [] }] }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.read', (_, e) => {
    reads.push(e.path)
    return { value: files[e.path] ?? '' }
  })
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined } as never
  })
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', (_, e) => {
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[1] === '--version') return ok('Python 3.12.0')
    if (e.argv[0] === 'open' || e.argv[0] === 'xdg-open') {
      opened.push([...e.argv])
      return ok()
    }
    const args = e.argv.slice(2)
    run.push(args)
    const i = args.indexOf('config')
    if (i >= 0) {
      const cfg = (files[CONFIG] ? JSON.parse(files[CONFIG]) : {}) as Record<string, Record<string, unknown>>
      const [top, sub] = String(args[i + 1]).split('.') as [string, string]
      const raw = String(args[i + 2])
      cfg[top] = { ...(cfg[top] ?? {}), [sub]: raw === 'true' ? true : raw === 'false' ? false : raw }
      files[CONFIG] = JSON.stringify(cfg)
    }
    return ok()
  })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.log', () => ({ value: undefined }))
  on('tool.register', () => ({ value: { tool: 'x' } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  ;(on as unknown as LooseOn)('tool.call', { tool: 'AskUserQuestion' }, async (_$, e) => {
    const q = e.questions[0]?.question ?? ''
    asked.push(q)
    return { result: { questions: e.questions, answers: { [q]: o.answer ?? '~/Documents/rules' } } }
  })
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('model.classify', (_, e) => {
    classified.push(String((e as { text?: string }).text))
    return { value: 'correction' } as never
  })
  on('model.complete', (_, e) => {
    models.push(e as never)
    if (o.fail) return { value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: {} } } as never
    return { value: { isAnswered: true, text: o.draft ?? DRAFT, usage: {} } } as never
  })
  mock.clock(on, { now: Date.UTC(2026, 11, 4, 12) })
  return { models, classified, asked, run, reads, opened, files }
}

const BAND = (isWorking = false) =>
  ({
    plugin: 'session-flow',
    component: 'AbovePrompt',
    surface: 'terminal',
    props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 20, bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 }, view: {} },
  }) as never

const start = ($: any) => $.session.start({ cwd: '/home/u/proj', surface: 'terminal', isInteractive: true })
const say = ($: any, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
const texts = async (v: any) => ((await v.findAll({ type: 'Text' })) as { text: string }[]).map(t => t.text).join(' ')
const reflectCmd = ($: any, args: string) => $.command.run({ command: 'reflect', name: 'reflect', args })
// The draft runs in the background after the prompt: let it settle.
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise(r => setTimeout(r, 0))
}

test('the rules: word filter, clean rule, NONE, CLAUDE.md section kept', async () => {
  expect(looksLikeCorrection("no, don't use em dashes")).toBe(true)
  expect(looksLikeCorrection('write the outro now')).toBe(false)
  expect(looksLikeCorrection('/reflect never')).toBe(false)
  expect(cleanRule('"never use dashes — ever"')).toBe('Never use dashes, ever.')
  expect(parseDraft('{"rule": "NONE", "slug": ""}')).toBeNull()
  expect(parseDraft(DRAFT)).toEqual({ rule: 'Never use em dashes in newsletter copy.', slug: 'no-em-dashes-in-newsletters' })
  const md = '# Me\n\n## Rules from corrections\n\n- Old rule.\n\n## Other\n\ntext\n'
  const out = withRule(md, '- New rule.')
  expect(out).toBe('# Me\n\n## Rules from corrections\n\n- Old rule.\n- New rule.\n\n## Other\n\ntext\n')
  expect(withRule('# Me\n', '- A.')).toBe('# Me\n\n## Rules from corrections\n\n- A.\n')
})

test('off by default: a correction calls no model, shows no offer; /reflect says how to turn it on', async ($, on) => {
  const r = rig(on, { files: {} })
  await start($)
  await say($, "no, don't use em dashes")
  await settle()
  const v = await $.ui.mount(BAND())
  expect(await v.find({ key: 'reflect-claude' })).toBeUndefined()
  await v.unmount()
  expect(JSON.stringify(await reflectCmd($, 'never use dashes'))).toContain('Reflect is off')
  expect(r.models.length).toBe(0)
})

test('a correction: one Haiku draft, no classify call, offer after the turn (not while working); a plain prompt calls nothing', async ($, on) => {
  const r = rig(on)
  await start($)
  await say($, 'write the outro now')
  await settle()
  expect(r.models.length).toBe(0)
  await say($, "no, don't use em dashes in the newsletter")
  await settle()
  expect(r.models.length).toBe(1)
  expect(r.models[0]?.model).toBe('haiku')
  expect(String(r.models[0]?.prompt)).toContain(REPLY)
  expect(r.classified.length).toBe(0)
  const w = await $.ui.mount(BAND(true))
  expect(await w.find({ key: 'reflect-claude' })).toBeUndefined()
  await w.unmount()
  const v = await $.ui.mount(BAND())
  expect(await texts(v)).toContain('Never use em dashes in newsletter copy.')
  expect(await v.find({ key: 'reflect-folder' })).toBeDefined()
  await v.unmount()
  // No benAI reflect files are read.
  expect(r.reads.some(p => /reflect|switches|mods-logs/.test(p))).toBe(false)
})

test('Save to CLAUDE.md adds the rule under the heading and keeps every line; twice says Already saved', async ($, on) => {
  const r = rig(on, { files: { ...ON(), [CLAUDE_MD]: '# Mine\n\n- keep me\n' } })
  await start($)
  await say($, "no, don't use em dashes")
  await settle()
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'reflect-claude' })
  await v.unmount()
  expect(r.files[CLAUDE_MD]).toBe('# Mine\n\n- keep me\n\n## Rules from corrections\n\n- Never use em dashes in newsletter copy. (added 2026-12-04)\n')
  const s = await $.ui.mount(BAND())
  expect(await texts(s)).toContain('~/.claude/CLAUDE.md')
  expect(await s.find({ key: 'reflect-open' })).toBeDefined()
  await s.press({ key: 'reflect-open' })
  await s.unmount()
  expect(r.opened.length).toBe(1)
  // The same rule again is not written twice.
  await say($, "no, don't use em dashes")
  await settle()
  const again = await $.ui.mount(BAND())
  await again.press({ key: 'reflect-claude' })
  expect(await texts(again)).toContain('Already saved')
  await again.unmount()
  expect(r.files[CLAUDE_MD]!.split('Never use em dashes').length).toBe(2)
})

test('Save to folder: asks once with no reflect.folder, stores it with flow config, writes the note; then uses it', async ($, on) => {
  const r = rig(on)
  await start($)
  await say($, "no, don't use em dashes")
  await settle()
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'reflect-folder' })
  await v.unmount()
  expect(r.asked).toEqual(['Which folder should rule notes go in?'])
  expect(r.run.some(a => a.join(' ').includes('config reflect.folder ~/Documents/rules'))).toBe(true)
  const note = r.files['/home/u/Documents/rules/no-em-dashes-in-newsletters.md']
  expect(note).toContain('# Never use em dashes in newsletter copy')
  expect(note).toContain("Why: \"no, don't use em dashes\"")
  await say($, "no, don't use em dashes")
  await settle()
  const w = await $.ui.mount(BAND())
  await w.press({ key: 'reflect-folder' })
  await w.unmount()
  expect(r.asked.length).toBe(1)
  expect(r.files['/home/u/Documents/rules/no-em-dashes-in-newsletters-2.md']).toBeDefined()
})

test('reflect.folder set: no question; Skip and a new prompt drop the offer; NONE and a failed call show nothing', async ($, on) => {
  const r = rig(on, { files: ON({ reflect: { folder: '/notes/rules/' } }) })
  await start($)
  await say($, "no, don't use em dashes")
  await settle()
  const v = await $.ui.mount(BAND())
  await v.press({ key: 'reflect-folder' })
  await v.unmount()
  expect(r.asked.length).toBe(0)
  expect(r.files['/notes/rules/no-em-dashes-in-newsletters.md']).toBeDefined()
  await say($, "no, don't use em dashes")
  await settle()
  const s = await $.ui.mount(BAND())
  await s.press({ key: 'reflect-skip' })
  expect(await s.find({ key: 'reflect-claude' })).toBeUndefined()
  await s.unmount()
  await say($, "no, don't use em dashes")
  await settle()
  await say($, 'thanks, carry on')
  const n = await $.ui.mount(BAND())
  expect(await n.find({ key: 'reflect-claude' })).toBeUndefined()
  await n.unmount()
})

test('a NONE draft or a failed call shows no offer; the failure is logged to flow.log', async ($, on) => {
  const r = rig(on, { fail: true })
  await start($)
  await say($, "no, don't use em dashes")
  await settle()
  const v = await $.ui.mount(BAND())
  expect(await v.find({ key: 'reflect-claude' })).toBeUndefined()
  await v.unmount()
  expect(r.run.some(a => a.includes('log') && a.some(x => x.includes('draft failed')))).toBe(true)
})

test('/reflect on|off switches the module through flow.py; /reflect <text> drafts that text', async ($, on) => {
  const r = rig(on, { files: {} })
  await start($)
  expect(JSON.stringify(await reflectCmd($, 'on'))).toContain('Reflect is on')
  expect(r.run.some(a => a.join(' ').includes('config modules.reflect true'))).toBe(true)
  const out = JSON.stringify(await reflectCmd($, 'never use em dashes in newsletters'))
  expect(out).toContain('Drafted')
  expect(r.models.length).toBe(1)
  const v = await $.ui.mount(BAND())
  expect(await v.find({ key: 'reflect-claude' })).toBeDefined()
  await v.unmount()
  expect(JSON.stringify(await reflectCmd($, 'off'))).toContain('Reflect is off')
  expect(r.run.some(a => a.join(' ').includes('config modules.reflect false'))).toBe(true)
  const w = await $.ui.mount(BAND())
  expect(await w.find({ key: 'reflect-claude' })).toBeUndefined()
  await w.unmount()
})

test('a NONE draft from /reflect says so', async ($, on) => {
  rig(on, { files: ON(), draft: '{"rule": "NONE", "slug": ""}' })
  await start($)
  expect(JSON.stringify(await reflectCmd($, 'just fix that one typo'))).toContain('No lasting rule')
})
