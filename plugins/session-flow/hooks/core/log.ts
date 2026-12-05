import type { EngineInterface } from 'claude-code'

/** One line in Claude Code's log, tagged. Never throws: a log line is only a hint. */
export function log($: EngineInterface, line: string) {
  try {
    $.ui.log(`session-flow: ${line}`)
  } catch {
    // Nothing to do when logging itself fails.
  }
}
