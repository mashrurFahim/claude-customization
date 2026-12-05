import type { EngineInterface } from 'claude-code'

// The cross-OS helpers every module shares: where the config dir is, which Python runs
// flow.py, how to run it, and how to open a URL or copy text. Written for this plugin.

export type Ran = { exitCode: number; stdout: string; stderr: string }
export type FlowCtx = { sid: string; claudeDir: string; flowPy: string; python: string }

const trimSlash = (p: string) => p.replace(/[\\/]+$/, '')

// $.env.get takes a literal name (the engine lists the variables a module reads).
const val = (v: string | undefined) => (v ?? '').trim()

/** The user's home folder (HOME, else USERPROFILE on Windows). */
export async function homeDir($: EngineInterface) {
  return trimSlash(val(await $.env.get('HOME').catch(() => undefined)) || val(await $.env.get('USERPROFILE').catch(() => undefined)))
}

/** Claude's config folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
export async function configDir($: EngineInterface) {
  return trimSlash(val(await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)) || `${await homeDir($)}/.claude`)
}

/** 'windows', 'mac' or 'linux'. */
export async function osKind($: EngineInterface): Promise<'windows' | 'mac' | 'linux'> {
  if (val(await $.env.get('OS').catch(() => undefined)) === 'Windows_NT') return 'windows'
  return (await $.fs.exists('/System/Library').catch(() => false)) ? 'mac' : 'linux'
}

async function findPython($: EngineInterface) {
  for (const p of ['python3', 'python']) {
    const r = await $.process.run([p, '--version'], { timeoutMs: 5000 }).catch(() => ({ exitCode: 1, stdout: '', stderr: '' }))
    if (r.exitCode === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return p
  }
  return ''
}

/** Works out this chat's flow context. Call it at session.start. */
export async function flowContext($: EngineInterface): Promise<FlowCtx> {
  return {
    sid: await $.session.id(),
    claudeDir: await configDir($),
    flowPy: `${$.plugin.root}/skills/session-flow/scripts/flow.py`,
    python: await findPython($),
  }
}

/** Runs `flow.py <args>` with this chat's session id and config dir. Never throws. */
export async function runFlow($: EngineInterface, ctx: FlowCtx, args: string[], timeoutMs = 30_000): Promise<Ran> {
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
  const os = await osKind($)
  const cmd = os === 'windows' ? ['cmd', '/c', 'start', '""', url] : os === 'linux' ? ['xdg-open', url] : ['open', url]
  const r = await $.process.run(cmd, { timeoutMs: 10_000 }).catch(() => ({ exitCode: 1 }))
  return r.exitCode === 0
}

/** The clipboard of the engine, which works on any platform. */
export async function copyText($: EngineInterface, text: string, surface: string) {
  const r = await $.ui.copy({ text, surface: surface as never }).catch(() => ({ isCopied: false as const }))
  return r.isCopied
}

export function lastLines(text: string, n = 2) {
  return text.trim().split('\n').slice(-n).join(' ').trim()
}

/** A shell-quoted argument ('it'\''s'). */
export const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
