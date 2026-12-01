export type FlowStep = {
  id: string
  kind: 'start' | 'wake' | 'delete'
  title: string
  folder?: string
  prompt?: string
  session?: string
  note?: string
  at?: string
  /** Set by the mod: done, or the last outcome to show. */
  done?: boolean
  status?: string
}

declare module 'claude-code' {
  interface PluginState {
    'session-flow-buttons': { steps: FlowStep[] }
  }
}
