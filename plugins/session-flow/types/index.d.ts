export type FlowStep = {
  id: string
  kind: 'start' | 'wake' | 'delete'
  title: string
  folder?: string
  prompt?: string
  session?: string
  note?: string
  at?: string
  /** Set by the band or by `flow open-step`: done, or the last outcome to show. */
  done?: boolean
  status?: string
}

export type FlowVerdict = 'running' | 'waiting' | 'token-limit' | 'handover' | 'finished' | 'deleted' | 'pending'

/** One chat that worked on a note, oldest first; earlier ones are 'handover'. */
export type FlowSession = { id: string; iterm: string; verdict: FlowVerdict }

/** One note, as `flow.py tree --json` prints it. */
export type FlowNode = {
  /** '' for a job's root, '1', '1.2' for subtasks. */
  label: string
  name: string
  /** Absolute path of its NOTE.md. */
  note: string
  folder: string
  status: string
  verdict: FlowVerdict
  /** Open subtasks it waits on. */
  waitingOn: number
  sessions: FlowSession[]
  /** Notes done, and notes in all, in this subtree. */
  done: number
  total: number
  /** The next subtask of a waiting note, none running: Start chat may open it. */
  startable: boolean
  children: FlowNode[]
}

export type FlowProject = { name: string; path: string; jobs: FlowNode[] }

/** The whole `flow.py tree --json` answer. */
export type FlowTree = { generatedAt: string; projects: FlowProject[] }

declare module 'claude-code' {
  interface PluginState {
    'session-flow': {
      steps: FlowStep[]
      /** The job tree pane: the last good `flow.py tree --json`; null before the first. */
      tree: FlowTree | null
      /** The selected row: "<note path>|<session id>", or "<note path>|@" for the note's own row. */
      sel: string
      /** A line in the action box: what the last press did. */
      said: string
      /** True while finished jobs are unfolded. */
      doneOpen: boolean
    }
  }
}
