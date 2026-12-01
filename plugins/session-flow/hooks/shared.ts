import type { EngineInterface } from 'claude-code'

// What the band (register.tsx) and the job tree pane (pane.tsx) both need: where flow.py
// is, which Python runs it, and a way to run it with this chat's session id and config dir.

export type Ran = { exitCode: number; stdout: string; stderr: string }

export type FlowCtx = { sid: string; claudeDir: string; flowPy: string; python: string }

async function findPython($: EngineInterface) {
  for (const p of ['python3', 'python']) {
    const r = await $.process.run([p, '--version'], { timeoutMs: 5000 }).catch(() => ({ exitCode: 1, stdout: '', stderr: '' }))
    if (r.exitCode === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return p
  }
  return ''
}

/** Works out this chat's flow context. Call it at session.start. */
export async function flowContext($: EngineInterface): Promise<FlowCtx> {
  const sid = await $.session.id()
  const home = ((await $.env.get('HOME').catch(() => undefined)) ?? (await $.env.get('USERPROFILE').catch(() => undefined)) ?? '').replace(/[\\/]+$/, '')
  const set = ((await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) ?? '').trim()
  const claudeDir = (set || `${home}/.claude`).replace(/[\\/]+$/, '')
  const flowPy = `${$.plugin.root}/skills/session-flow/scripts/flow.py`
  return { sid, claudeDir, flowPy, python: await findPython($) }
}

/** Runs `flow.py <args>`. Never throws. */
export async function flow($: EngineInterface, ctx: FlowCtx, args: string[], timeoutMs = 30_000): Promise<Ran> {
  if (!ctx.python) return { exitCode: 127, stdout: '', stderr: 'Python 3 was not found' }
  const base = await $.process.hookEnv().catch(() => ({}) as Record<string, string>)
  const env = { ...base, CLAUDE_CONFIG_DIR: ctx.claudeDir, CLAUDE_CODE_SESSION_ID: ctx.sid }
  const r = await $.process
    .run([ctx.python, ctx.flowPy, ...args], { env, timeoutMs })
    .catch(err => ({ exitCode: 1, stdout: '', stderr: String(err) }))
  return { exitCode: r.exitCode ?? 1, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') }
}

/** Opens a URL or file with the system's default handler. */
export async function openUrl($: EngineInterface, url: string) {
  const os = (await $.env.get('OS').catch(() => undefined)) ?? ''
  const linux = !os && !(await $.fs.exists('/System/Library').catch(() => false))
  const cmd = os === 'Windows_NT' ? ['cmd', '/c', 'start', '""', url] : linux ? ['xdg-open', url] : ['open', url]
  const r = await $.process.run(cmd, { timeoutMs: 10_000 }).catch(() => ({ exitCode: 1 }))
  return r.exitCode === 0
}

export function lastLines(text: string, n = 2) {
  return text.trim().split('\n').slice(-n).join(' ').trim()
}

/** Copies text with the engine's clipboard, which works on any platform. */
export async function copy($: EngineInterface, text: string, surface: string) {
  const r = await $.ui.copy({ text, surface: surface as never }).catch(() => ({ isCopied: false as const }))
  return r.isCopied
}

/** A shell-quoted argument ('it'\''s'). */
export const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
