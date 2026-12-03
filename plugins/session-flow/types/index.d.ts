export type FlowStep = {
  id: string
  kind: 'start' | 'wake' | 'delete' | 'sidebar'
  title: string
  /** sidebar: the parent chat name, for Copy name. */
  name?: string
  /** sidebar: the one manual sidebar step, in words. */
  text?: string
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
  /** feature, fix, improve, enhance, refactor, docs, test, perf, style, build, ci, chore,
   *  revert or other; a note with none takes its parent's ('' for an old job). */
  type: string
  /** Task code: 'A1' for a job's root, 'A1|2|1' for subtask 2.1 ('' when unknown). */
  code: string
  /** The chat's name, as flow.py gives it: 'feat[A1|2]: <name>'. */
  title: string
  /** YYYY-MM-DD the note was made ('' when unknown). */
  started: string
  /** A job's root only: its section is removed from the pane (`flow.py hide`). */
  hidden: boolean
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
      /** The selected row: "<note path>|<session id>", "<note path>|@" for the note's own row,
       *  or "§<note path>" for a feature's section header. */
      sel: string
      /** A line in the action box: what the last press did. */
      said: string
      /** True while sections removed from the pane are listed again (to show them back). */
      hiddenOpen: boolean
    }
  }
}
