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
  /** start: the model and effort the chat starts with (`flow model` changes them), and
   *  whether that is the user's pick or the router's suggestion. */
  model?: string
  effort?: string
  how?: 'picked' | 'suggested' | ''
  /** Set by the band or by `flow open-step`: done, or the last outcome to show. */
  done?: boolean
  status?: string
}

export type FlowVerdict = 'running' | 'waiting' | 'token-limit' | 'handover' | 'finished' | 'deleted' | 'pending'

/** One chat that worked on a note, oldest first; earlier ones are 'handover'. */
export type FlowSession = { id: string; iterm: string; verdict: FlowVerdict }

/** The model a chat on a note starts with: the user's pick, else the router's suggestion
 *  ('' model: Claude Code's default). suggested is e.g. 'Sonnet 5.5 · low', why 'docs, M'. */
export type FlowModel = { model: string; effort: string; how: 'picked' | 'suggested' | ''; suggested: string; why: string }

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
  model: FlowModel
  /** The next subtask of a waiting note, none running: Start chat may open it. */
  startable: boolean
  children: FlowNode[]
}

export type FlowProject = { name: string; path: string; jobs: FlowNode[] }

/** The whole `flow.py tree --json` answer. */
export type FlowTree = { generatedAt: string; projects: FlowProject[] }


/** One connector call in the Task tab's chat details. */
export type CallRow = { tool: string; summary: string; cli: boolean; at: number }
/** One connector (an MCP server or a CLI in Bash): its calls, newest last; seq orders the rows. */
export type ConnectorRow = { key: string; name: string; count: number; seq: number; cli: boolean; mcp: boolean; calls: CallRow[] }
/** A context file: auto = loaded at start (CLAUDE.md, memory), else read by a tool. */
export type FileRow = { path: string; auto: boolean; seq: number }
/** A skill: uses counted, always = loaded with the chat. */
export type SkillRow = { name: string; count: number; seq: number; always: boolean }
export type ChatInventory = { connectors: ConnectorRow[]; files: FileRow[]; skills: SkillRow[] }
/** One line of a Replay diff: + added, - removed, ' ' context, ~ a gap. */
export type ReplayLine = { op: '+' | '-' | ' ' | '~'; t: string }
/** One Replay step: one Edit, Write, or one edit of a MultiEdit. */
export type ReplayStep = { tool: string; file: string; diff: ReplayLine[]; note: string }
/** One subagent of this chat, as the Helpers section draws it. */
export type HelperRow = {
  id: string
  description: string
  type: string
  model: string
  effort: string
  phase: 'working' | 'done' | 'failed'
  /** The last step, in words ("Reading pane.tsx"). */
  live: string
  count: number
  tokens: number
  turnTokens: number
  hasUsage: boolean
  startedAt: number
  endedAt: number
}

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
      /** The progress bar: what it draws now (the plan or the subtasks); null: nothing. */
      progress: { title: string; steps: { text: string; status: 'pending' | 'in_progress' | 'completed' }[]; shown: boolean } | null
      /** The progress bar's shimmer frame counter. */
      shimmer: number
      /** The pane's To-do section: the whole plan, kept after the bar goes. */
      todo: { title: string; steps: { text: string; status: 'pending' | 'in_progress' | 'completed' }[] } | null
      /** The pane's tab ('jobs', 'chat', 'replay'; later 'settings'). */
      tab: string
      /** Hide was pressed: no auto-open in this chat until /flow. */
      paneHidden: boolean
      /** Task tab chat details: connectors, context files, skills. */
      inv: ChatInventory
      helpers: HelperRow[]
      /** /cost dollars of this chat; null where the host keeps no cost ledger. */
      cost: number | null
      /** Folded section ids of the Task tab (chat details start folded; 'todo' when the to-do list is folded). */
      folded: string[]
      /** The first context file row shown (10-row window). */
      fileTop: number
      /** The connector whose calls are listed ('' for none). */
      openConn: string
      /** Replay: the last turn with edits, and the step shown. */
      replay: { steps: ReplayStep[]; at: number }
      /** Replay: the band's offer shows (set after a turn with edits). */
      replayOffer: boolean
    }
  }
}
