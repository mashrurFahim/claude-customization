import type { EngineInterface } from 'claude-code'

import { configDir } from './platform'

// <config dir>/session-flow/config.json is flow.py's settings file. Modules read their
// on/off switches from its "modules" object ({"progress": false} hides the bar). A module
// not listed is on when its default says so. Nothing here writes the file: flow.py does
// (`flow.py config modules.progress false`).

export const MODULE_DEFAULTS: Record<string, boolean> = { flow: true, progress: true, meter: true, shape: false, inventory: true, replay: true, reflect: false }

let switches: Record<string, boolean> = {}
/** Other config.json objects the modules read (e.g. reflect.folder), as read at the last load. */
let settings: Record<string, unknown> = {}

/** Reads config.json again. Call at session start and now and then; a bad file keeps the defaults. */
export async function loadModules($: EngineInterface) {
  const file = `${await configDir($)}/session-flow/config.json`
  try {
    if (!(await $.fs.exists(file))) {
      switches = {}
      settings = {}
      return
    }
    const json = JSON.parse(String(await $.fs.read(file))) as Record<string, unknown>
    settings = json && typeof json === 'object' ? json : {}
    const m = settings.modules
    const next: Record<string, boolean> = {}
    if (m && typeof m === 'object') for (const [k, v] of Object.entries(m)) if (typeof v === 'boolean') next[k] = v
    switches = next
  } catch {
    switches = {}
    settings = {}
  }
}

/** True when the module is switched on (config.json), else its default. */
export const moduleOn = (name: string) => switches[name] ?? MODULE_DEFAULTS[name] ?? false

/** A string setting under an object in config.json (setting('reflect', 'folder')); '' when unset. */
export function setting(group: string, key: string) {
  const g = settings[group]
  const v = g && typeof g === 'object' ? (g as Record<string, unknown>)[key] : undefined
  return typeof v === 'string' ? v : ''
}

/** A top-level config.json value as written there (token_limit, router, opener); undefined when unset. */
export const value = (key: string): unknown => settings[key]
