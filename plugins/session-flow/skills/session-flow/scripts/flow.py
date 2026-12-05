#!/usr/bin/env python3
"""session-flow: one job per session, subtasks one at a time, notes roll up to the root.

Every "what runs next" decision is made here, never by Claude, so the order is always the same.

  flow.py new <project-root> <job name> --type <type> [--task TEXT]
        Start a job: <project>/.session-flow-note/<job>/NOTE.md. Prints the note path.
        Types: feature (feat), fix, improve, enhance, refactor, docs, test, perf, style, build,
        ci, chore, revert, other. The type is stored in the note's "type:" header, the job's
        task code (A1, A2, ... B1) in "code:"; its chat is named "feat[A1]: <job>".
  flow.py claim <note>
        The running session takes this note (records its session id and terminal tab) and
        prints what it needs from it: Task, Gist in, Handoff and Children's results.
  flow.py write <note> <section> [text]
        Write a section (text, or stdin) without reading the note: Result and Gist out are
        replaced; Task, Work and Handoff are added to.
  flow.py add <note> <subtask name> [--type <type>] [--task TEXT]
        Add the next subtask (a child note, status pending) under <note>. Prints its path.
        With no --type it takes the root's type (a feature's subtasks are "feat[A1.1]:").
        A done note takes any type but feature (a fix, an improvement ...); it stays done.
        --size S|M|L, --model opus|sonnet|haiku|<id> and --effort low..max: see `model`.
  flow.py model <note> [<model>] [<effort>] | model <note> suggested | model <note> --json
        Model router. Every note gets a suggested model and effort from its type and size
        ("suggested:" header; add/new print it). A pick ("model:", "effort:") overrides it
        until a chat opens on the note; start and relay open it with --model/--effort. With
        no words: show it. "suggested" drops the pick. The router never picks by itself.
  flow.py split <note> [--rollup auto|model]
        <note> waits; its first unfinished subtask starts in a new session. A done note
        does not wait (it stays done): its fix or improvement just starts. When the subtasks
        are done, flow.py rolls them up itself (auto, the default; the waiting chat is never
        woken), or with --rollup model a fresh roll-up chat (rollup_model, rollup_effort) does.
  flow.py finish <note>
        <note> is done (refused while a subtask is open, or with no Result). Its Result rolls
        up into the parent. Then the next subtask starts, or the parent is rolled up (by
        flow.py, or in a roll-up chat), or the job is complete. Under a done parent (a fix or improvement added later) the
        parent is not woken and stays done. The finished chat is kept, to resume later.
  flow.py relay <note>
        Token limit: a fresh session takes over the same note (refused while a subtask is
        open, or with no Handoff). Then this session is retired.
  flow.py retire [<session-id>]
        Exit the session, then move its chat to the trash (kept trash_days days).
  flow.py open-step <step-id> [--session <id>]
        Do a step the session-flow band shows (start or wake) with the terminal opener.
        Exit 0: done; exit 3: it must be done by hand (the command is printed).
  flow.py goto <note | session-id> [--desktop]
        Bring that chat's terminal tab to the front, or resume it in a new tab.
        --desktop (or when no tab can be used): print "OPEN claude://code/continue?..."
        when the desktop app knows the chat; else exit 3 with the resume command.
  flow.py start <note> [--terminal | --desktop]
        Start a pending subtask by hand (the job tree pane's Start chat). Only the next
        subtask of a waiting parent, with no session yet and no sibling running.
        Terminal: opens a tab (exit 0). Else prints "STEP {json}" with folder and first
        message and exits 3.
  flow.py status <note | project-root>
        Show the tree with each note's status.
  flow.py tree --json [<root> ...] [--cwd <dir>] [--pretty]
        Print every job under the roots (.session-flow-note folders, globs allowed) as JSON,
        with a verdict per note and per session. With no roots: config "roots", else the
        current folder's project. --cwd <dir> shows only the project <dir> belongs to.
  flow.py hide <job note> | unhide <job note>
        Remove a job's section from the job tree pane, or show it again. Only the pane
        changes: the notes and chats are kept (the list is .session-flow-note/.hidden).
  flow.py index <project-root>
        Rewrite .session-flow-note/INDEX.md.
  flow.py config [<key> [<value> | --unset]]
        Show all settings, show one, set one (JSON or plain text), or reset one to default.
  flow.py apply-userconfig '<json>'
        The plugin's install answers -> config.json (first time: only non-defaults; later:
        only answers that changed). Hand edits to config.json are kept otherwise.
  flow.py doctor
        Check this machine's setup and print fixes; also what opening a chat here costs and
        which plugins add most to it.
  flow.py hook-stop
        Stop hook: at the token limit, makes the session hand off (once).
  flow.py hook-title
        SessionStart / UserPromptSubmit hook: names a chat that owns a note "feat[A1]: <job>",
        "fix[A1.2]: <name>" and so on (hookSpecificOutput.sessionTitle). On UserPromptSubmit it
        also blocks, once, a prompt to a big chat whose cache went cold (cold_handoff), and
        relays with no model call when the user then sends "handoff".
  flow.py tokens <transcript.jsonl>
        Print the context size of a chat.
  flow.py reap
        Move every retired chat whose process has ended to the trash; empty old trash.

Settings: <CLAUDE_CONFIG_DIR or ~/.claude>/session-flow/config.json (see `flow.py config`).
Environment: FLOW_DRY=1 prints actions instead of opening, waking or retiring sessions.
FLOW_MANUAL=1 prints manual steps (as in the desktop app). FLOW_TOKENS overrides the limit (in thousands: 250 = 250K).
FLOW_LOCK_TIMEOUT sets how long to wait for the notes lock (seconds, default 30).
FLOW_DESKTOP_DIR overrides the desktop app's data folder (holding claude-code-sessions).
"""
import contextlib
import datetime as dt
import glob
import hashlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
import uuid

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

HOME = os.path.expanduser("~")
CONFIG = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
STATE = os.path.join(CONFIG, "session-flow")
TRASH = os.path.join(STATE, "trash")
PROMPTS = os.path.join(STATE, "prompts")
REAP_QUEUE = os.path.join(STATE, "retire.tsv")
MARKERS = os.path.join(STATE, "warned")
PENDING = os.path.join(STATE, "pending")
SETTINGS = os.path.join(STATE, "config.json")
NOTES_DIR = ".session-flow-note"     # hidden: notes are local working files
OLD_NOTES_DIR = "session-flow-note"  # the name before 1.1.0; moved to NOTES_DIR on first use
SELF = os.path.abspath(__file__)
IS_MAC = sys.platform == "darwin"
IS_WIN = os.name == "nt"

DRY = os.environ.get("FLOW_DRY") == "1"
FIELDS = ["job", "type", "code", "status", "rollup", "model", "effort", "suggested", "session", "handovers",
          "iterm", "folder", "started", "updated"]
# Task types, Git commit style (Conventional Commits, plus improve, enhance and other): the type
# is stored in the note header and prefixes session names. Common ones first.
TYPES = {"feature": "feat", "fix": "fix", "improve": "improve", "enhance": "enhance",
         "refactor": "refactor", "docs": "docs", "test": "test", "perf": "perf", "style": "style",
         "build": "build", "ci": "ci", "chore": "chore", "revert": "revert", "other": "other"}
TYPE_ALIASES = {"feat": "feature", "improvement": "improve", "enhancement": "enhance",
                "performance": "perf", "doc": "docs", "documentation": "docs", "tests": "test"}
TYPE_LIST = "|".join(TYPES)
# Task codes: each job root in a project gets one (A1..A9, B1..B9, ..., Z9, AA1, ...) in start
# order, kept once given ("code:" header). A subtask's code adds its position: A1.2.1.
# Codes are worked out from the root code and the folder position, never stored per subtask,
# so notes from before 1.17.0 (when codes used bars, A1.2.1) show with dots too.
CODE_RE = re.compile(r"^[A-Z]+[1-9]$")
# Subtasks nest at most this deep below a job: 1, 1.1, 1.1.1. Deeper work is done inside that
# chat as to-do items.
MAX_DEPTH = 3
SECTIONS = ["Task", "Gist in", "Work", "Result", "Gist out", "Children's results", "Handoff"]
OPENERS = ("auto", "iterm", "terminal", "tmux", "print")
EFFORTS = ("low", "medium", "high", "xhigh", "max")
ROLLUPS = ("auto", "model")
FORCE_TERMINAL = False  # open-step: the band says this chat is drawn in a terminal
NO_OFFER = False  # open-step: the step is already on the band; don't save it twice


def die(msg, code=1):
    print(f"flow: {msg}", file=sys.stderr)
    sys.exit(code)


def now():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M")


def slug(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:50].strip("-") or "job"


def sq(s):
    return "'" + s.replace("'", "'\\''") + "'"


def expand(p):
    return os.path.realpath(os.path.abspath(os.path.expanduser(p)))


def under(path, folder):
    """True when <path> is <folder> or inside it (both resolved)."""
    path, folder = expand(path), expand(folder).rstrip(os.sep) or os.sep
    return path == folder or path.startswith(folder.rstrip(os.sep) + os.sep)


def write_atomic(path, text):
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


# ---------- settings ----------

DEFAULTS = {
    "token_limit": 150,           # thousands of tokens of context before a session hands off
                                  # (150 = 150K; a value of 10000 or more is read as raw tokens)
    "cold_handoff": 100,          # thousands: a chat this big whose prompt cache has gone cold
                                  # gets a handoff offer before the next prompt is sent (0 = off)
    "rollup_model": "sonnet",     # model and effort of a model roll-up chat (split --rollup model)
    "rollup_effort": "low",
    "router": True,               # suggest a model and effort per note; off: chats start on the
                                  # default model unless one is picked with `flow model`
    "folder_limits": {},         # {"<folder>": thousands}: a different limit inside a folder
    "note_root": "git",           # where a chat's notes live: "git" (git root, else the folder),
                                  # "folder" (the chat's folder), or one fixed folder path
    "separation": {"enabled": False, "protected": []},  # protected folders: manual steps only
    "opener": "auto",             # auto | iterm | terminal | tmux | print
    "iterm_profile": "",          # iTerm2 profile for new tabs ("" = default profile)
    "launcher": "",               # optional external opener script (see SKILL.md)
    "auto_retire": False,         # no longer used: finished chats are always kept (old configs)
    "trash_days": 7,
    "roots": [],                  # .session-flow-note folders for `tree --json` (globs allowed)
    "project_folders": [],        # parent folders whose direct subfolders are projects
    "modules": {"flow": True, "progress": True, "meter": True, "shape": False, "inventory": True,
                "replay": True, "reflect": False},  # band/pane modules on or off (also the pane's Settings tab): {"progress": false} hides the bar;
                                  # flow = the band's flow steps (manual steps, wakes, model pick; off: shown in the chat only);
                                  # meter = the context meter and Hand off button (it is then the cold-chat offer);
                                  # shape = the Shape offer for a 120+ word prompt (Haiku, only on press; off by default);
                                  # inventory = the pane's This chat tab (to-do, helpers, connectors, files, skills, cost);
                                  # replay = the Replay offer after a turn with edits and the pane's Replay tab;
                                  # reflect = the "Save this as a rule?" offer after a correction (Haiku; off by default)
    "reflect": {"folder": ""},    # reflect.folder: where Save to folder writes rule notes ("" = ask once)
}
CONFIG_HELP = {
    "token_limit": "context size, in thousands of tokens, at which a session hands off (150 = 150K)",
    "cold_handoff": "thousands: offer a handoff when a chat this big has gone cold (0 = off)",
    "rollup_model": "model of a model roll-up chat: sonnet, opus, haiku or a full model id",
    "rollup_effort": "effort of a model roll-up chat: low, medium, high, xhigh or max",
    "router": "true: each note gets a suggested model and effort, used unless one is picked (flow model)",
    "folder_limits": 'per-folder token limits in thousands, e.g. {"~/big-repo": 400}',
    "note_root": '"git" (default), "folder", or a fixed folder for all notes',
    "separation": 'desktop-only folders: the protected list never gets terminal tabs, e.g. {"enabled": true, "protected": ["~/Work/Company"]}',
    "opener": "how new sessions open in the terminal: auto, iterm, terminal, tmux or print",
    "iterm_profile": "iTerm2 profile name for new tabs (empty = default profile)",
    "launcher": "path to an external opener script (open/focus interface); empty = built in",
    "auto_retire": "no longer used: finished chats are always kept, so they can be resumed",
    "trash_days": "days a retired chat stays in the trash",
    "roots": '.session-flow-note folders shown by tree --json, e.g. ["~/code/*/.session-flow-note"]',
    "project_folders": 'folders whose subfolders are projects, e.g. ["~/Work/Personal"]',
    "modules": 'modules on or off, e.g. {"progress": false} (flow: the band\'s flow steps; progress: the task bar; meter: the context meter; shape: the Shape offer for long prompts, off by default; inventory: the pane\'s This chat tab; replay: the last turn\'s edits; reflect: the save-a-rule offer, off by default)',
    "reflect": 'reflect module settings, e.g. {"folder": "~/Documents/rules"} (where Save to folder writes rule notes; empty = ask once)',
}
_CFG = None


def read_config_file():
    """(dict, error) from config.json. A missing file is no error."""
    try:
        with open(SETTINGS) as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return {}, "config.json is not a JSON object"
        return data, ""
    except FileNotFoundError:
        return {}, ""
    except (OSError, ValueError) as e:
        return {}, f"config.json can't be read: {e}"


def cfg():
    """Settings merged over DEFAULTS. A bad file or bad value falls back to the default."""
    global _CFG
    if _CFG is None:
        data, _ = read_config_file()
        out = json.loads(json.dumps(DEFAULTS))
        for k, v in data.items():
            if k not in DEFAULTS:
                out[k] = v
            elif valid(k, v):
                out[k] = dict(DEFAULTS[k], **v) if isinstance(DEFAULTS[k], dict) and k in ("separation", "modules") else v
        _CFG = out
    return _CFG


def valid(key, v):
    d = DEFAULTS.get(key)
    if key == "opener":
        return v in OPENERS
    if key == "separation":
        return (isinstance(v, dict) and isinstance(v.get("enabled", False), bool)
                and isinstance(v.get("protected", []), list))
    if key == "folder_limits":
        return isinstance(v, dict) and all(is_num(x) for x in v.values())
    if key == "modules":
        return isinstance(v, dict) and all(isinstance(x, bool) for x in v.values())
    if key == "reflect":
        return isinstance(v, dict) and all(isinstance(x, str) for x in v.values())
    if key == "token_limit":
        return is_num(v)
    if key == "cold_handoff":
        return v == 0 or is_num(v)
    if key == "rollup_effort":
        return v in EFFORTS
    if isinstance(d, bool):
        return isinstance(v, bool)
    if isinstance(d, int):
        return isinstance(v, int) and not isinstance(v, bool) and v > 0
    if isinstance(d, list):
        return isinstance(v, list) and all(isinstance(x, str) for x in v)
    if isinstance(d, str):
        return isinstance(v, str)
    return True


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0


RAW_FROM = 10_000  # a limit of this or more is raw tokens (old configs); below it, thousands


def to_tokens(v):
    """A limit as the user typed it -> tokens: 250 -> 250000; 10000 or more stays as is."""
    v = float(v)
    return int(v) if v >= RAW_FROM else int(round(v * 1000))


def k_str(tokens):
    """250000 -> '250K'."""
    k = tokens / 1000
    return f"{k:g}K"


def protected(folder):
    sep = cfg()["separation"]
    if not sep.get("enabled") or not folder:
        return False
    return any(under(folder, p) for p in sep.get("protected", []) if p)


def trash_days():
    return cfg()["trash_days"]


# ---------- locks ----------

_HELD = {}


@contextlib.contextmanager
def file_lock(path):
    """Exclusive lock on <path> across processes: flock on POSIX, a lock folder elsewhere.
    Re-entrant inside one process."""
    path = os.path.abspath(path)
    key = (path, threading.get_ident())
    if _HELD.get(key):
        _HELD[key] += 1
        try:
            yield
        finally:
            _HELD[key] -= 1
        return
    timeout = float(os.environ.get("FLOW_LOCK_TIMEOUT") or 30)
    deadline = time.time() + timeout
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd = None
    lockdir = path + ".d"
    if fcntl:
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o644)
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.time() > deadline:
                    os.close(fd)
                    die(f"another flow command holds {path}; try again", 75)
                time.sleep(0.05)
    else:
        while True:
            try:
                os.mkdir(lockdir)
                break
            except FileExistsError:
                try:
                    if time.time() - os.path.getmtime(lockdir) > 120:
                        os.rmdir(lockdir)  # left by a crashed run
                        continue
                except OSError:
                    pass
                if time.time() > deadline:
                    die(f"another flow command holds {lockdir}; try again", 75)
                time.sleep(0.05)
    _HELD[key] = 1
    try:
        yield
    finally:
        _HELD.pop(key, None)
        if fd is not None:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)
        else:
            with contextlib.suppress(OSError):
                os.rmdir(lockdir)


def notes_lock(path):
    """The lock for every note in one project's .session-flow-note folder."""
    p = os.path.abspath(path)
    d = p if os.path.isdir(p) else os.path.dirname(p)
    while True:
        if os.path.basename(d) in (NOTES_DIR, OLD_NOTES_DIR):
            return file_lock(os.path.join(d, ".flow.lock"))
        up = os.path.dirname(d)
        if up == d:
            break
        d = up
    base = os.path.join(p if os.path.isdir(p) else os.path.dirname(p), NOTES_DIR)
    return file_lock(os.path.join(base, ".flow.lock"))


def notes_dir(project):
    """<project>/.session-flow-note, after moving an old session-flow-note/ there."""
    project = os.path.abspath(project)
    new, old = os.path.join(project, NOTES_DIR), os.path.join(project, OLD_NOTES_DIR)
    if os.path.isdir(old) and not os.path.lexists(new):
        try:
            os.rename(old, new)
            log(f"migrate: moved {old} to {new}")
            retarget_gitignore(project)
        except OSError as e:
            log(f"migrate: could not move {old}: {e}")
            return old
    return new


def new_note_path(path):
    """A path inside an old session-flow-note/ folder, moved to its .session-flow-note/ place."""
    parts = os.path.abspath(path).split(os.sep)
    if OLD_NOTES_DIR not in parts:
        return path
    i = len(parts) - 1 - parts[::-1].index(OLD_NOTES_DIR)
    base = notes_dir(os.sep.join(parts[:i]) or os.sep)
    return os.path.join(base, *parts[i + 1:])


# ---------- notes ----------

class Note:
    def __init__(self, path):
        path = os.path.abspath(path)
        if not os.path.exists(path):
            path = new_note_path(path)
        if os.path.isdir(path):
            path = os.path.join(path, "NOTE.md")
        if not os.path.isfile(path):
            die(f"no note at {path}", 2)
        self.path = path
        self.dir = os.path.dirname(path)
        with open(path) as f:
            text = f.read()
        m = re.match(r"---\r?\n(.*?)\r?\n---\r?\n(.*)", text, re.S)
        if not m:
            die(f"{path} has no front matter", 2)
        self.meta = {}
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                self.meta[k.strip()] = v.strip()
        self.body = m.group(2)

    def __getitem__(self, k):
        return self.meta.get(k, "")

    def set(self, **kw):
        self.meta.update({k: str(v) for k, v in kw.items()})
        self.meta["updated"] = now()

    def save(self):
        if not self.meta.get("code"):
            # Keep a code another Note object gave this root since it was read.
            disk = read_meta(self.path) or {}
            if disk.get("code"):
                self.meta["code"] = disk["code"]
        keys = FIELDS + [k for k in self.meta if k not in FIELDS]
        head = "\n".join(f"{k}: {self.meta.get(k, '')}" for k in keys)
        write_atomic(self.path, f"---\n{head}\n---\n{self.body}")

    def section(self, name):
        m = re.search(rf"^## {re.escape(name)}\n(.*?)(?=^## |\Z)", self.body, re.S | re.M)
        if not m:
            return ""
        text = re.sub(r"<!--.*?-->", "", m.group(1), flags=re.S)
        return text.strip()

    def append(self, name, text):
        pat = rf"(^## {re.escape(name)}\n)(.*?)(?=^## |\Z)"
        m = re.search(pat, self.body, re.S | re.M)
        if not m:
            self.body = self.body.rstrip() + f"\n\n## {name}\n{text.strip()}\n"
            return
        old = m.group(2).rstrip()
        new = (old + "\n\n" if old else "") + text.strip() + "\n\n"
        self.body = self.body[: m.start(2)] + new + self.body[m.end(2):]

    def replace(self, name, text):
        pat = rf"(^## {re.escape(name)}\n)(.*?)(?=^## |\Z)"
        m = re.search(pat, self.body, re.S | re.M)
        if not m:
            self.append(name, text)
            return
        self.body = self.body[: m.start(2)] + text.strip() + "\n\n" + self.body[m.end(2):]

    @property
    def name(self):
        return self["job"]

    def parent(self):
        p = os.path.join(os.path.dirname(self.dir), "NOTE.md")
        return Note(p) if os.path.isfile(p) else None

    def children(self):
        out = []
        for d in os.listdir(self.dir):
            if re.match(r"^\d+-", d) and os.path.isfile(os.path.join(self.dir, d, "NOTE.md")):
                out.append((int(d.split("-", 1)[0]), Note(os.path.join(self.dir, d))))
        return [n for _, n in sorted(out, key=lambda t: t[0])]

    def open_children(self):
        return [c for c in self.children() if c["status"] != "done"]

    def root(self):
        n = self
        while n.parent():
            n = n.parent()
        return n

    def label(self):
        """1.2.1-style position, '' for the root."""
        parts, n = [], self
        while n.parent():
            parts.append(os.path.basename(n.dir).split("-", 1)[0])
            n = n.parent()
        return ".".join(reversed(parts))

    def project(self):
        return os.path.dirname(os.path.dirname(self.root().dir))

    def where(self):
        return self["folder"] or self.project()

    def title(self):
        return f"{self.code() or self.label() or 'root'} {self.name}"

    def ttype(self):
        """Its own type, else its parent's (a note made before types, or by hand)."""
        n = self
        while n is not None:
            t = task_type(n["type"])
            if t:
                return t
            n = n.parent()
        return ""

    def code(self):
        """Its task code: 'A1' for a job's root, 'A1.2.1' for subtask 2.1. A root with no code
        yet (made before codes) gets one now, with the other roots of its project."""
        r = self.root()
        rc = r["code"]
        if not CODE_RE.match(rc):
            with contextlib.suppress(Exception, SystemExit):
                ensure_codes(os.path.dirname(r.dir))
                rc = (read_meta(r.path) or {}).get("code", "")
            if not CODE_RE.match(rc or ""):
                rc = ""
            if r is self:
                self.meta["code"] = rc
        return full_code(rc, self.label())

    def session_name(self):
        """The chat's display name: 'feat[A1]: <job>', 'fix[A1.2]: <name>' and so on
        ('[A1] <job>' for an older note with no type)."""
        return chat_name(self.ttype(), self.code(), self.name)


def task_type(value):
    """A --type value -> one of TYPES (aliases allowed), or '' when it is not one of them."""
    v = (value or "").strip().lower()
    v = TYPE_ALIASES.get(v, v)
    return v if v in TYPES else ""


def code_for(i):
    """0 -> A1, 8 -> A9, 9 -> B1, ..., 233 -> Z9, 234 -> AA1."""
    letters, n = "", i // 9
    while True:
        letters = chr(65 + n % 26) + letters
        n = n // 26 - 1
        if n < 0:
            break
    return f"{letters}{i % 9 + 1}"


def code_index(code):
    """The inverse of code_for, or -1 for a bad code."""
    if not CODE_RE.match(code or ""):
        return -1
    n = 0
    for ch in code[:-1]:
        n = n * 26 + (ord(ch) - 64)
    return (n - 1) * 9 + int(code[-1]) - 1


def full_code(root_code, label):
    """'A1' + '2.1' -> 'A1.2.1' ('' when the root has no code)."""
    if not root_code:
        return ""
    return f"{root_code}.{label}" if label else root_code


def chat_name(ttype, code, name):
    """'feat[A1.2]: <name>'; with no type '[A1.2] <name>'; with neither just the name."""
    pre, tag = TYPES.get(ttype, ""), f"[{code}]" if code else ""
    return f"{pre}{tag}: {name}" if pre else f"{tag} {name}".strip()


def section_title(code, name, started):
    """A feature's section in the pane and in the desktop sidebar step."""
    t = f"[{code}] {name}" if code else name
    return f"{t} · {started[:10]}" if started else t


# ---------- model router: it suggests, the user picks ----------
# Each note gets a suggested model and effort from its type and size ("suggested:" header).
# A pick (`flow add --model/--effort`, `flow model`, the band or the pane) goes in "model:" and
# "effort:" and wins. A chat flow.py opens on the note (start, relay) starts with the pick, else
# the suggestion. Opus is always suggested at medium effort: a bigger task gets Opus instead of
# Sonnet, never a higher Opus effort (high is the user's pick to make).

MODELS = {"opus": "Opus 5.5", "sonnet": "Sonnet 5.5", "haiku": "Haiku 5.5"}
SIZES = ("S", "M", "L")
_BUILD = (("sonnet", "medium"), ("opus", "medium"), ("opus", "medium"))
ROUTES = {  # type -> (S, M, L)
    **{t: _BUILD for t in ("feature", "enhance", "improve", "fix", "refactor", "perf", "other", "")},  # BUILDING
    **{t: (("haiku", "medium"), ("sonnet", "low"), ("sonnet", "medium")) for t in ("docs", "style", "chore")},
    **{t: (("sonnet", "low"), ("sonnet", "medium"), ("opus", "medium")) for t in ("test", "ci", "build")},
    "revert": (("haiku", "low"), ("sonnet", "low"), ("sonnet", "medium")),
}
DESIGN_ROUTE = ("opus", "medium")  # a design, architecture or audit step, of a building type
DESIGN_WORDS = re.compile(r"\b(design|architecture|architect|audit)\b", re.I)
BIG_WORDS = re.compile(r"\b(design|architect\w*|debug\w*|security|secure|investigat\w*|unclear|audit|"
                       r"migrat\w*|root cause|race condition|several modules)\b", re.I)
SMALL_WORDS = re.compile(r"\b(rename|typo|one[- ]line|a few lines|tiny|small|bump|wording|spelling|"
                         r"comment)\b", re.I)


DESIGN_REF = re.compile(r"\bdesign(?:\s+doc(?:ument)?s?)?\s*:?\s*(?=\S*[/\\])|"
                        r"\b(?:the|a|its|this|per)\s+design(?:\s+doc(?:ument)?s?)?\b|\bdesign\s+doc(?:ument)?s?\b",
                        re.I)  # 'Design: docs/x.md', 'the design doc': a design to read, not a design job
PARTS = re.compile(r"\((\d{1,2})\)")
DONE_WHEN = re.compile(r"\bdone when\b", re.I)
PATHLIKE = re.compile(r"\S*[/\\]\S*|\S+\.[A-Za-z0-9]{1,5}\b")


def plain_words(task):
    """The Task without paths, file names and references to a written design, so
    'Design: docs/all-in-one-design.md (read it first)' is no 'design' job."""
    return PATHLIKE.sub(" ", DESIGN_REF.sub(" ", task or ""))


def specified(task):
    """A Task that names the files to work on and says when it is done: the thinking is done,
    what is left is building it. flow add's Tasks are written this way by the parent chat."""
    return bool(PATHLIKE.search(task or "")) and bool(DONE_WHEN.search(task or ""))


BUILDING = ("feature", "enhance", "improve", "fix", "refactor", "perf", "other", "")


def guess_size(task, ttype=""):
    """S, M or L by the work the Task asks for, not by how long it is: a long Task is usually
    a well specified one. L: words that mark hard work (debug, security, migrate ...) or 4+
    numbered parts; S: words that mark small work; else M. A building type (feature, fix ...)
    is never guessed S from shortness: terse is not small."""
    words = plain_words(task)
    n = len(words.strip())
    if BIG_WORDS.search(words) or len(set(PARTS.findall(task or ""))) >= 4:
        return "L"
    if SMALL_WORDS.search(words):
        return "S"
    if ttype in BUILDING or not n:
        return "M"
    return "S" if n < 160 else "M"


def suggest(ttype, task, size=""):
    """(model, effort, size, why) the router suggests for a note. A building Task of size M that
    is specified (files named, 'done when') goes to Sonnet: the planning was done by whoever
    wrote it; a vague one stays on Opus."""
    size = size if size in SIZES else guess_size(task, ttype)
    label = TYPES.get(ttype, ttype) or "task"
    if ttype in BUILDING and DESIGN_WORDS.search(plain_words(task)):
        model, effort = DESIGN_ROUTE
        return model, effort, size, f"{label}, design, {size}"
    if ttype in BUILDING and size == "M" and specified(task):
        return "sonnet", "medium", size, f"{label}, M, specified"
    model, effort = ROUTES.get(ttype, _BUILD)[SIZES.index(size)]
    return model, effort, size, f"{label}, {size}"


def model_name(model):
    """'sonnet' -> 'Sonnet 5.5'; a full id stays as it is."""
    return MODELS.get(model, model)


def pick_text(model, effort):
    """'Sonnet 5.5 · medium' ('' with no model)."""
    if not model:
        return ""
    return f"{model_name(model)} · {effort}" if effort else model_name(model)


def pick_flags(meta):
    """' --model sonnet --effort medium' for a note's pick or suggestion ('' with none)."""
    model, effort, _ = note_pick(meta)
    return (f" --model {sq(model)}" if model else "") + (f" --effort {sq(effort)}" if effort else "")


def valid_model(v):
    return v in MODELS or bool(re.match(r"^claude-[a-z0-9][a-z0-9.\-]*$", v or ""))


def suggested_header(model, effort, why):
    """The 'suggested:' header value (ASCII): 'sonnet/medium (docs, S)'."""
    return f"{model}/{effort} ({why})"


def parse_suggested(value):
    """'sonnet/medium (docs, S)' -> ('sonnet', 'medium', 'docs, S'); ('', '', '') when empty."""
    m = re.match(r"^\s*([^/\s]+)/(\S+)\s*(?:\((.*)\))?\s*$", value or "")
    return (m.group(1), m.group(2), m.group(3) or "") if m else ("", "", "")


def note_pick(meta):
    """(model, effort, how) a chat on this note starts with: how is 'picked', 'suggested' or ''
    (no flag: Claude Code's default model). A picked model with no effort keeps the suggested
    effort when it is the same model, else medium."""
    sm, se, _ = parse_suggested(meta.get("suggested", "")) if cfg()["router"] else ("", "", "")
    model, effort = meta.get("model", ""), meta.get("effort", "")
    if model or effort:
        model = model or sm
        effort = effort or (se if model == sm else "medium" if model else "")
        return model, effort, "picked"
    if sm:
        return sm, se, "suggested"
    return "", "", ""


def pick_line(meta, path=""):
    """One line that says what a note's chat starts with and how to change it."""
    model, effort, how = note_pick(meta)
    _, _, why = parse_suggested(meta.get("suggested", ""))
    change = f" Change: flow model {sq(path)} opus|sonnet|haiku [low|medium|high]" if path else ""
    if how == "picked":
        sug = parse_suggested(meta.get("suggested", ""))
        extra = f"; suggested {pick_text(sug[0], sug[1])}" if sug[0] else ""
        return f"Model: {pick_text(model, effort)} (picked{extra}).{change}"
    if how == "suggested":
        return f"Suggested: {pick_text(model, effort)} ({why}).{change}"
    return f"Model: Claude Code's default (router off, no pick).{change}"


def ensure_codes(base):
    """Give every job root in one .session-flow-note folder a code. A code is kept once given;
    roots with none (new, or made before codes) get the next codes, in start order."""
    if not os.path.isdir(base):
        return
    with notes_lock(base):
        used, missing = [], []
        for e in os.scandir(base):
            p = os.path.join(e.path, "NOTE.md")
            if not e.is_dir() or not os.path.isfile(p):
                continue
            meta = read_meta(p)
            if meta is None:
                continue
            i = code_index(meta.get("code", ""))
            if i >= 0:
                used.append(i)
            else:
                missing.append((meta.get("started", ""), e.name, p))
        nxt = max(used) + 1 if used else 0
        for _, _, p in sorted(missing):
            with contextlib.suppress(Exception, SystemExit):
                n = Note(p)
                n.meta["code"] = code_for(nxt)
                n.save()
                nxt += 1


def new_note_text(job, folder, task="", status="pending", ttype="", model="", effort="", suggested=""):
    meta = {"job": job, "type": ttype, "code": "", "status": status, "rollup": "", "model": model,
            "effort": effort, "suggested": suggested, "session": "", "handovers": "",
            "iterm": "", "folder": folder, "started": now(), "updated": now()}
    head = "\n".join(f"{k}: {meta[k]}" for k in FIELDS)
    # No hint comments: every chat that reads a note pays for them (the skill explains the sections).
    body = f"# {job}\n\n" + "".join(f"## {s}\n{task.strip() if s == 'Task' else ''}\n\n" for s in SECTIONS)
    body = re.sub(r"\n{3,}", "\n\n", body)
    return f"---\n{head}\n---\n{body}"


def git_root(cwd):
    try:
        r = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"],
                           capture_output=True, text=True, timeout=5)
        if r.returncode == 0 and r.stdout.strip():
            return os.path.normpath(r.stdout.strip())
    except Exception:
        pass
    return ""


def project_root(cwd):
    return git_root(cwd) or cwd


def notes_home(folder):
    """The folder whose .session-flow-note/ holds the notes for work in <folder> (note_root)."""
    nr = cfg()["note_root"] or "git"
    if nr == "git":
        return project_root(folder)
    if nr == "folder":
        return os.path.abspath(folder)
    return expand(nr)


def note_bases(cwd):
    """Every .session-flow-note folder a chat in <cwd> may own a note in, nearest first."""
    out = []
    cands = [notes_home(cwd), cwd_project(cwd)[0]]
    d = expand(cwd)
    while True:
        cands.append(d)
        up = os.path.dirname(d)
        if up == d:
            break
        d = up
    for c in cands:
        b = notes_dir(c)
        if os.path.isdir(b) and b not in out:
            out.append(b)
    return out


def find_note_for_session(cwd, sid):
    if not sid:
        return None
    for base in note_bases(cwd):
        for d, _, files in os.walk(base):
            if "NOTE.md" not in files:
                continue
            p = os.path.join(d, "NOTE.md")
            try:
                with open(p) as f:
                    head = f.read(800)
            except (OSError, UnicodeDecodeError):
                continue
            if re.search(rf"^session: {re.escape(sid)}\s*$", head, re.M):
                return Note(p)
    return None


def retarget_gitignore(project):
    """After a move: a .gitignore line 'session-flow-note/' becomes '.session-flow-note/'."""
    try:
        top = git_root(project)
        if not top:
            return
        gi = os.path.join(top, ".gitignore")
        if not os.path.exists(gi):
            return
        rel = os.path.relpath(os.path.realpath(project), os.path.realpath(top)).replace(os.sep, "/")
        pre = "" if rel == "." else rel + "/"
        olds = {pre + OLD_NOTES_DIR + "/", "/" + pre + OLD_NOTES_DIR + "/"}
        lines = open(gi).read().split("\n")
        news = {s.replace(OLD_NOTES_DIR + "/", NOTES_DIR + "/") for s in olds}
        have_new = any(line.strip() in news for line in lines)
        out, changed = [], False
        for line in lines:
            if line.strip() in olds:
                changed = True
                if have_new:
                    continue
                line = line.replace(OLD_NOTES_DIR + "/", NOTES_DIR + "/")
                have_new = True
            out.append(line)
        lines = out
        if changed:
            write_atomic(gi, "\n".join(lines))
            log(f"gitignore: renamed the notes line in {gi}")
    except Exception:
        pass


def ensure_gitignored(project):
    """Notes are local to this machine: add .session-flow-note/ to the repo's .gitignore.
    Only inside a git work tree; does nothing when a rule (any .gitignore, global
    excludes or .git/info/exclude) already ignores the folder."""
    try:
        top = git_root(project)
        if not top:
            return
        retarget_gitignore(project)
        r = subprocess.run(["git", "-C", project, "check-ignore", "-q", "--no-index",
                            NOTES_DIR + "/"], capture_output=True, timeout=5)
        if r.returncode == 0:
            return
        gi = os.path.join(top, ".gitignore")
        text = open(gi).read() if os.path.exists(gi) else ""
        rel = os.path.relpath(os.path.realpath(os.path.join(project, NOTES_DIR)),
                              os.path.realpath(top)).replace(os.sep, "/")
        line = rel + "/"
        with open(gi, "a") as f:
            if text and not text.endswith("\n"):
                f.write("\n")
            f.write(("\n" if text else "") + "# session-flow notes are local to this machine\n" + line + "\n")
        log(f"gitignore: added {line} to {gi}")
    except Exception:
        pass


# ---------- index ----------

def write_index(project):
    base = notes_dir(project)
    if not os.path.isdir(base):
        return
    open_jobs, done_jobs = [], []
    with contextlib.suppress(Exception, SystemExit):
        ensure_codes(base)
    for d in sorted(os.listdir(base)):
        p = os.path.join(base, d, "NOTE.md")
        if not os.path.isfile(p):
            continue
        n = Note(p)
        working = [x for x in walk(n) if x["status"] in ("working", "waiting")]
        where = working[-1] if working else n
        code = n.code()
        line = f"- **{code + ' ' if code else ''}{n.name}** ({n['started'][:10]}): [{d}/NOTE.md]({d}/NOTE.md)"
        if n["status"] == "done":
            done_jobs.append(line + f", done {n['updated'][:10]}")
        else:
            pos = where.label() or "root"
            open_jobs.append(line + f", now at {pos} {where.name} ({where['status']})")
    title = os.path.basename(os.path.abspath(project)) or project
    text = (f"# Session flow: {title}\n\nOne line per job. Open a job's NOTE.md for everything about it.\n\n"
            "## Open\n" + ("\n".join(open_jobs) or "Nothing open.") +
            "\n\n## Done\n" + ("\n".join(done_jobs) or "Nothing yet.") + "\n")
    write_atomic(os.path.join(base, "INDEX.md"), text)


def walk(n):
    yield n
    for c in n.children():
        yield from walk(c)


def tree(n, depth=0):
    mark = {"done": "x", "working": ">", "waiting": "~", "pending": " "}.get(n["status"], "?")
    print(f"{'  ' * depth}[{mark}] {n.session_name()} ({n['status']})")
    for c in n.children():
        tree(c, depth + 1)


# ---------- openers: terminal tabs ----------
#
# A tab is stored in a note's `iterm` field as a ref: a bare id is an iTerm2 session id
# (older notes), "terminal:<tty>" a Terminal.app tab, "tmux:<pane id>" a tmux pane.

def run(argv, input=None, label=None, env=None):
    """Run a command (or, under FLOW_DRY, print it). Returns (exit code, stdout)."""
    if DRY:
        print("DRY run: " + (label or shlex.join(argv)))
        return 0, "dry"
    try:
        r = subprocess.run(argv, input=input, capture_output=True, text=True, timeout=30, env=env)
        return r.returncode, r.stdout.strip()
    except (OSError, subprocess.SubprocessError) as e:
        return 127, str(e)


def clean_env():
    """This environment minus the calling chat's own markers. osascript can launch iTerm2 or
    Terminal.app, and an app it launches inherits this environment: a new chat there would see
    CLAUDE_CODE_CHILD_SESSION and CLAUDE_PID and act as a child (no transcript saved)."""
    return {k: v for k, v in os.environ.items()
            if not (k.startswith("CLAUDE_CODE_") or k in ("CLAUDECODE", "CLAUDE_PID", "CLAUDE_EFFORT"))}


def osa(name, *args):
    code, out = run(["osascript", "-", *args], input=OSA[name],
                    label=f"osascript {name} {shlex.join(args)}", env=clean_env())
    return out if code == 0 else ""


OSA = {
    "iterm-new": '''on run argv
  set cmd to item 1 of argv
  set prof to item 2 of argv
  set tabTitle to item 3 of argv
  tell application "iTerm2"
    activate
    if (count of windows) is 0 then
      try
        set w to (create window with profile prof)
      on error
        set w to (create window with default profile)
      end try
    else
      set w to current window
      try
        tell w to create tab with profile prof
      on error
        tell w to create tab with default profile
      end try
    end if
    set s to current session of w
    tell s
      if tabTitle is not "" then set name to tabTitle
      write text cmd
    end tell
    return id of s
  end tell
end run''',
    "iterm-write": '''on run argv
  set target to item 1 of argv
  set msg to item 2 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (id of s as text) is target then
            tell s to write text msg
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
    "iterm-close": '''on run argv
  set target to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (id of s as text) is target then
            tell s to close
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
    "iterm-focus": '''on run argv
  set target to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if (id of s as text) is target then
            select w
            tell t to select
            tell s to select
            activate
            return "ok"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
    "terminal-new": '''on run argv
  set cmd to item 1 of argv
  tell application "Terminal"
    activate
    set t to do script cmd
    return tty of t
  end tell
end run''',
    "terminal-write": '''on run argv
  set target to item 1 of argv
  set msg to item 2 of argv
  tell application "Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if (tty of t) is target then
          do script msg in t
          return "ok"
        end if
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
    "terminal-close": '''on run argv
  set target to item 1 of argv
  tell application "Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if (tty of t) is target then
          if (count of tabs of w) is 1 then close w
          return "ok"
        end if
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
    "terminal-focus": '''on run argv
  set target to item 1 of argv
  tell application "Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if (tty of t) is target then
          set selected of t to true
          set index of w to 1
          activate
          return "ok"
        end if
      end repeat
    end repeat
  end tell
  return "missing"
end run''',
}


def iterm_installed():
    return any(os.path.isdir(p) for p in ("/Applications/iTerm.app",
                                         os.path.join(HOME, "Applications", "iTerm.app")))


def launcher():
    p = os.path.expanduser(cfg().get("launcher") or "")
    return p if p and os.path.isfile(p) and os.access(p, os.X_OK) else ""


def opener():
    """The opener new sessions use: config "opener", or auto-detected from where this chat runs."""
    o = cfg()["opener"]
    if o != "auto":
        return o
    if launcher():
        return "launcher"
    env = os.environ
    if env.get("TMUX"):
        return "tmux"
    if IS_MAC:
        if env.get("ITERM_SESSION_ID") or env.get("TERM_PROGRAM") == "iTerm.app":
            return "iterm"
        if env.get("TERM_PROGRAM") == "Apple_Terminal":
            return "terminal"
        return "iterm" if iterm_installed() else "terminal"
    return "print"


def own_tty():
    """The tty of the terminal this chat runs in (walks up the process tree), or ''."""
    if IS_WIN:
        return ""
    pid = os.getpid()
    for _ in range(12):
        try:
            r = subprocess.run(["ps", "-o", "tty=,ppid=", "-p", str(pid)],
                               capture_output=True, text=True, timeout=5)
            parts = r.stdout.split()
        except Exception:
            return ""
        if len(parts) < 2:
            return ""
        tty, ppid = parts[0], parts[1]
        if tty not in ("?", "??", "-"):
            return tty if tty.startswith("/dev/") else "/dev/" + tty
        if ppid in ("0", "1"):
            return ""
        pid = int(ppid)
    return ""


def current_tab():
    """A ref for the terminal tab this chat runs in, or '' when unknown."""
    env = os.environ
    if env.get("TMUX_PANE"):
        return "tmux:" + env["TMUX_PANE"]
    it = env.get("ITERM_SESSION_ID", "")
    if it:
        return it.split(":", 1)[1] if ":" in it else it
    if env.get("TERM_PROGRAM") == "Apple_Terminal":
        t = own_tty()
        return "terminal:" + t if t else ""
    return ""


def tab_kind(ref):
    if not ref:
        return "", ""
    for k in ("terminal", "tmux"):
        if ref.startswith(k + ":"):
            return k, ref[len(k) + 1:]
    return "iterm", ref


def open_tab(folder, cmd, title=""):
    """Open a new tab in <folder> running <cmd> with the current opener. Returns its ref, or ''."""
    o = opener()
    full = f"cd {sq(folder)} && {cmd}"
    if o == "iterm":
        return osa("iterm-new", full, cfg()["iterm_profile"], title)
    if o == "terminal":
        t = osa("terminal-new", full)
        return "terminal:" + t if t else ""
    if o == "tmux":
        code, pane = run(["tmux", "new-window", "-P", "-F", "#{pane_id}", "-c", folder,
                          "-n", (title or "claude")[:30]])
        if code != 0 or not pane:
            return ""
        run(["tmux", "send-keys", "-t", pane, "-l", full])
        run(["tmux", "send-keys", "-t", pane, "Enter"])
        return "tmux:" + pane
    return ""


def write_tab(ref, text):
    kind, tid = tab_kind(ref)
    text = text.replace("\n", " ")
    if kind == "iterm" and IS_MAC:
        return osa("iterm-write", tid, text) in ("ok", "dry")
    if kind == "terminal" and IS_MAC:
        return osa("terminal-write", tid, text) in ("ok", "dry")
    if kind == "tmux" and tab_alive(ref):
        a, _ = run(["tmux", "send-keys", "-t", tid, "-l", text])
        b, _ = run(["tmux", "send-keys", "-t", tid, "Enter"])
        return a == 0 and b == 0
    return False


def close_tab(ref):
    kind, tid = tab_kind(ref)
    if kind == "iterm" and IS_MAC:
        osa("iterm-close", tid)
    elif kind == "terminal" and IS_MAC:
        osa("terminal-close", tid)
    elif kind == "tmux":
        run(["tmux", "kill-pane", "-t", tid])


def focus_tab(ref):
    kind, tid = tab_kind(ref)
    if kind == "iterm" and IS_MAC:
        return osa("iterm-focus", tid) in ("ok", "dry")
    if kind == "terminal" and IS_MAC:
        return osa("terminal-focus", tid) in ("ok", "dry")
    if kind == "tmux" and tab_alive(ref):
        a, _ = run(["tmux", "select-window", "-t", tid])
        b, _ = run(["tmux", "select-pane", "-t", tid])
        return a == 0 and b == 0
    return False


def tab_alive(ref):
    kind, tid = tab_kind(ref)
    if kind == "tmux":
        if DRY:
            return True
        code, out = run(["tmux", "display-message", "-p", "-t", tid, "#{pane_id}"])
        return code == 0 and out == tid
    return bool(ref)


def claude_cmd(prompt_file, session_id="", resume="", name="", model="", effort=""):
    flag = f"--resume {resume}" if resume else f"--session-id {session_id}"
    if name:
        flag += f" --name {sq(name)}"
    if model:
        flag += f" --model {sq(model)}"
    if effort:
        flag += f" --effort {sq(effort)}"
    return f"claude {flag} \"$(cat {sq(prompt_file)})\""


# ---------- sessions: open, wake, retire ----------

def mode(folder=""):
    """terminal: flow.py opens and wakes tabs itself. manual: it prints a step for the user."""
    if os.environ.get("FLOW_MANUAL") == "1":
        return "manual"
    if os.environ.get("CLAUDE_CODE_ENTRYPOINT") != "cli" and not FORCE_TERMINAL:
        return "manual"
    if protected(folder):
        return "manual"
    if opener() == "print" or IS_WIN:
        return "manual"
    return "terminal"


def start_prompt(note, why):
    lines = {
        "start": "Start this subtask.",
        "wake": "All your subtasks are done and their results are in your note under "
                "\"Children's results\". Roll them up and finish.",
        "relay": "The previous session hit the token limit. Continue from the Handoff section.",
        "rollup": "All your subtasks are done and their results are in your note under "
                  "\"Children's results\". This is a fresh roll-up chat: do the joining work the "
                  "Task needs, then write Result and Gist out and finish.",
    }
    return f"Run the session-flow skill. Your note: {note.path}\n{lines[why]}"


def save_prompt(name, prompt):
    os.makedirs(PROMPTS, exist_ok=True)
    pf = os.path.join(PROMPTS, f"{name}.md")
    with open(pf, "w") as f:
        f.write(prompt + "\n")
    return pf


def open_session(note, why, parent_sid="", model="", effort=""):
    """Start a new session on <note>. Returns True when it was opened automatically.
    With no model given, the note's pick (else its suggestion) is used: start and relay."""
    how = ""
    if not model and not effort:
        model, effort, how = note_pick(note.meta)
        if model:
            print(f"MODEL {note.title()}: {pick_text(model, effort)} ({how})")
    prompt = start_prompt(note, why)
    folder = note.where()
    name = note.session_name()
    title = name[:40]
    if DRY:
        print(f"DRY open ({why}): {note.path}")
    if mode(folder) == "terminal":
        sid = str(uuid.uuid4())
        pf = save_prompt(sid, prompt) if not DRY else os.path.join(PROMPTS, f"{sid}.md")
        ref, how = "", opener()
        if how == "launcher":
            code, out = run([launcher(), "open", folder, pf, sid, parent_sid, title])
            ref = out.splitlines()[-1] if code == 0 and out else ""
            if code == 3:
                how = ""  # the launcher keeps this folder out of the terminal
        else:
            ref = open_tab(folder, claude_cmd(pf, session_id=sid, name=name, model=model, effort=effort), title)
        if ref:
            if not DRY:
                note.set(session=sid, iterm=ref)
                note.save()
                print(f"OPENED {note.title()} in a new {how} tab ({sid})")
            return True
        if how:
            print(f"flow: the {how} opener could not open a tab; falling back to a manual step",
                  file=sys.stderr)
    step = {"kind": "start", "title": note.title(), "name": name, "folder": folder,
            "prompt": prompt, "note": note.path}
    if model:
        step.update(model=model, effort=effort, how=how)
    offer(step)
    one = prompt.replace("\n", " ")
    pick = (f" --model {sq(model)}" if model else "") + (f" --effort {sq(effort)}" if effort else "")
    print("MANUAL STEP for the user: start a new Claude chat in\n"
          f"  {folder}\nand send this as the first message:\n  {one}\n"
          + (f"(Pick {model_name(model)} · {effort or 'default'} effort in the model menu.)\n" if model else "")
          + f"(In a terminal: cd {sq(folder)} && claude --name {sq(name)}{pick} {sq(one)}\n"
          " In the desktop app, the session-flow band above the prompt has a button for this.)")
    return False


def offer(step):
    """Leave a step for the session-flow band: a button for it above this chat's prompt."""
    me = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if DRY or not me or NO_OFFER:
        return
    os.makedirs(PENDING, exist_ok=True)
    p = os.path.join(PENDING, f"{me}.json")
    with file_lock(p + ".lock"):
        try:
            with open(p) as f:
                data = json.load(f)
            if not isinstance(data.get("steps"), list):
                raise ValueError
        except Exception:
            data = {"steps": []}
        step = dict(step, id=f"{step['kind']}-{len(data['steps']) + 1}", at=now())
        data["steps"].append(step)
        write_atomic(p, json.dumps(data, indent=1))


def wake(parent):
    prompt = start_prompt(parent, "wake")
    folder = parent.where()
    if DRY:
        print(f"DRY wake: {parent.path}")
    if mode(folder) == "terminal":
        ref, sid = parent["iterm"], parent["session"]
        if ref and sid and (DRY or pid_of(sid)):
            if write_tab(ref, prompt):
                print(f"WOKE {parent.title()} in its tab")
                return
        if sid:
            pf = save_prompt(f"wake-{sid}", prompt) if not DRY else os.path.join(PROMPTS, f"wake-{sid}.md")
            how = opener()
            if how == "launcher":
                how = "iterm"  # the launcher only opens new chats; resume with iTerm2 directly
                tab = osa("iterm-new", f"cd {sq(folder)} && {claude_cmd(pf, resume=sid, name=parent.session_name())}",
                          cfg()["iterm_profile"], "")
            else:
                tab = open_tab(folder, claude_cmd(pf, resume=sid, name=parent.session_name()))
            if tab:
                if not DRY:
                    parent.set(iterm=tab)
                    parent.save()
                print(f"WOKE {parent.title()} (resumed in a new {how} tab)")
                return
    offer({"kind": "wake", "title": parent.title(), "session": parent["session"],
           "folder": folder, "prompt": prompt, "note": parent.path})
    one = prompt.replace("\n", " ")
    resume = (f"\n(If that chat is closed, in a terminal: cd {sq(folder)} && claude --resume "
              f"{parent['session']} {sq(one)})") if parent["session"] else ""
    print("MANUAL STEP for the user: go back to the chat for "
          f"\"{parent.name}\" and send:\n  {one}{resume}\n"
          "(In the desktop app, the session-flow band above the prompt wakes it for you, "
          "or has a button for it.)")


def pid_alive(pid):
    if IS_WIN:
        try:
            import ctypes
            h = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))
            if h:
                ctypes.windll.kernel32.CloseHandle(h)
                return True
            return False
        except Exception:
            return True
    try:
        os.kill(int(pid), 0)
        return True
    except PermissionError:
        return True
    except (OSError, ValueError):
        return False


def pid_of(sid):
    d = os.path.join(CONFIG, "sessions")
    if not sid or not os.path.isdir(d):
        return None
    for f in os.listdir(d):
        if not f.endswith(".json"):
            continue
        try:
            with open(os.path.join(d, f)) as fh:
                data = json.load(fh)
        except Exception:
            continue
        if data.get("sessionId") == sid:
            try:
                pid = int(data.get("pid") or f[:-5])
            except ValueError:
                return None
            return pid if pid_alive(pid) else None
    return None


def find_chat(sid):
    base = os.path.join(CONFIG, "projects")
    if not os.path.isdir(base):
        return None
    for d in os.listdir(base):
        p = os.path.join(base, d, f"{sid}.jsonl")
        if os.path.isfile(p):
            return p
    return None


def detach(*args):
    kw = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "stdin": subprocess.DEVNULL}
    if IS_WIN:
        kw["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
    subprocess.Popen([sys.executable, SELF, *args], **kw)


def retire(sid, tab="", auto_exit=False):
    """Retire a session: its history goes to the trash once its process ends. Only for a relayed
    chat or one the user asked to delete; a finished chat is never retired (see keep_step).
    With auto_exit, the terminal tab gets /exit typed into it and is closed."""
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", sid or ""):
        die(f"bad session id: {sid!r}", 2)
    term = mode() == "terminal"
    # A CLI chat is told to /exit even when no tab can be automated (print opener, Linux without tmux).
    cli = term or os.environ.get("CLAUDE_CODE_ENTRYPOINT") == "cli"
    if DRY:
        print(f"DRY retire: {sid}")
        if not (term and tab and auto_exit):
            print(retire_step(cli))
        return
    os.makedirs(STATE, exist_ok=True)
    with file_lock(REAP_QUEUE + ".lock"):
        with open(REAP_QUEUE, "a") as f:
            f.write(f"{sid}\t{tab}\t{now()}\n")
    if term and tab and auto_exit:
        # Detached: let this turn end, type /exit into the tab, wait for the process, close the tab.
        detach("_exit-tab", sid, tab)
        print("RETIRING: this chat exits in a few seconds; its history goes to the trash (kept "
              f"{trash_days()} days).")
    else:
        # Detached: wait until the user ends this chat, then move it to the trash.
        detach("_reap-wait", sid)
        if not cli:
            offer({"kind": "delete", "title": "this chat"})
        print(retire_step(cli))


def keep_step():
    """A finished chat is kept, so it can be resumed later; only the user removes it."""
    cli = mode() == "terminal" or os.environ.get("CLAUDE_CODE_ENTRYPOINT") == "cli"
    how = "Type /exit to close it when you like" if cli else "You can close it when you like"
    return ("KEPT: this chat's work is saved in its note, and the chat is kept so you can resume "
            f"it later. {how}; it is never moved to the trash.")


def retire_step(term):
    if term:
        return ("MANUAL STEP for the user: this chat's work is saved in its note. Type /exit to "
                f"close this chat; its history then goes to the trash (kept {trash_days()} days).")
    return ("MANUAL STEP for the user: this chat's work is saved in its note. "
            "You can delete this chat now.")


def exit_tab(sid, tab):
    time.sleep(6)
    if pid_of(sid):
        write_tab(tab, "/exit")
        for _ in range(60):
            if not pid_of(sid):
                break
            time.sleep(1)
    if not pid_of(sid):
        time.sleep(1)
        close_tab(tab)
    reap()


def reap_wait(sid):
    for _ in range(3600):
        if not pid_of(sid):
            break
        time.sleep(2)
    reap()


def reap():
    if os.path.isfile(REAP_QUEUE):
        with file_lock(REAP_QUEUE + ".lock"):
            keep = []
            with open(REAP_QUEUE) as fh:
                lines = fh.readlines()
            for line in lines:
                parts = line.rstrip("\n").split("\t")
                if not parts or not parts[0]:
                    continue
                sid = parts[0]
                if pid_of(sid):
                    keep.append(line)
                    continue
                src = find_chat(sid)
                if src:
                    dest = os.path.join(TRASH, dt.date.today().isoformat(),
                                        os.path.basename(os.path.dirname(src)))
                    os.makedirs(dest, exist_ok=True)
                    shutil.move(src, os.path.join(dest, os.path.basename(src)))
                    side = src[:-6]  # the chat's own folder, if any
                    if os.path.isdir(side):
                        shutil.move(side, os.path.join(dest, os.path.basename(side)))
                    log(f"trashed {sid} from {os.path.basename(os.path.dirname(src))}")
            write_atomic(REAP_QUEUE, "".join(keep))
    # Empty trash older than trash_days.
    if os.path.isdir(TRASH):
        cutoff = dt.date.today() - dt.timedelta(days=trash_days())
        for d in os.listdir(TRASH):
            try:
                if dt.date.fromisoformat(d) < cutoff:
                    shutil.rmtree(os.path.join(TRASH, d))
                    log(f"emptied trash {d}")
            except ValueError:
                pass


def log(msg):
    try:
        os.makedirs(STATE, exist_ok=True)
        with open(os.path.join(STATE, "flow.log"), "a") as f:
            f.write(f"{now()} {msg}\n")
    except OSError:
        pass


# ---------- tokens ----------

def limit(cwd=""):
    """Tokens: FLOW_TOKENS, else the deepest folder_limits entry for cwd, else token_limit.
    Each is typed in thousands (250 = 250K); 10000 or more is read as raw tokens."""
    env = os.environ.get("FLOW_TOKENS", "").strip().upper().rstrip("K")
    if env:
        try:
            if float(env) > 0:
                return to_tokens(env)
        except ValueError:
            pass
    c = cfg()
    best, best_len = None, -1
    for folder, n in (c.get("folder_limits") or {}).items():
        f = expand(folder)
        if cwd and under(cwd, f) and len(f) > best_len:
            best, best_len = n, len(f)
    return to_tokens(best if best is not None else c["token_limit"])


def context_tokens(transcript):
    """Context size after the last model call: its input, cache reads and cache writes."""
    try:
        size = os.path.getsize(transcript)
        with open(transcript, "rb") as f:
            f.seek(max(0, size - 2_000_000))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return 0
    for line in reversed(lines):
        if '"usage"' not in line:
            continue
        try:
            d = json.loads(line)
        except ValueError:
            continue
        if d.get("isSidechain"):
            continue
        u = (d.get("message") or {}).get("usage")
        if u:
            return (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                    + u.get("cache_creation_input_tokens", 0))
    return 0


def last_turn(transcript):
    """(context tokens, time of the last model call as epoch seconds, cache TTL in seconds,
    the last reply's text) of a chat's main thread; (0, 0, 0, "") when unknown."""
    try:
        size = os.path.getsize(transcript)
        with open(transcript, "rb") as f:
            f.seek(max(0, size - 2_000_000))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return 0, 0, 0, ""
    tokens, when, ttl, text = 0, 0.0, 0, ""
    for line in reversed(lines):
        if '"usage"' not in line and not (tokens and not text and '"assistant"' in line):
            continue
        try:
            d = json.loads(line)
        except ValueError:
            continue
        if d.get("isSidechain") or d.get("type") != "assistant":
            continue
        m = d.get("message") or {}
        u = m.get("usage") or {}
        if not tokens and u:
            tokens = (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                      + u.get("cache_creation_input_tokens", 0))
            with contextlib.suppress(Exception):
                when = dt.datetime.fromisoformat(d["timestamp"].replace("Z", "+00:00")).timestamp()
        cc = u.get("cache_creation") or {}
        if not ttl and (cc.get("ephemeral_1h_input_tokens") or cc.get("ephemeral_5m_input_tokens")):
            ttl = 3600 if cc.get("ephemeral_1h_input_tokens") else 300
        if not text:
            parts = [b.get("text", "") for b in m.get("content") or []
                     if isinstance(b, dict) and b.get("type") == "text"]
            text = "\n".join(x for x in parts if x).strip()
        if tokens and ttl and text:
            break
    return tokens, when, ttl or 300, text


COLD = os.path.join(STATE, "cold")


def cold_check(data):
    """UserPromptSubmit: a big chat whose prompt cache has gone cold would re-write all of its
    context for the next message. Block that message once and offer a handoff instead; the word
    'handoff' then relays to a fresh chat with no model call. Returns hook JSON or None."""
    lim = cfg().get("cold_handoff") or 0
    sid = data.get("session_id", "")
    prompt = (data.get("prompt") or "").strip()
    if not lim or not re.fullmatch(r"[0-9a-fA-F-]{36}", sid or "") or prompt.startswith("/") \
            or NOTE_IN_PROMPT.search(prompt):
        return None
    if prompt.lower() != "handoff" and cfg()["modules"].get("meter", True):
        return None  # the band's context meter offers Hand off for a cold chat: one offer, not two
    tokens, when, ttl, last = last_turn(data.get("transcript_path", ""))
    if tokens < to_tokens(lim) or not when or time.time() - when < ttl:
        return None
    cwd = data.get("cwd") or os.getcwd()
    note = find_note_for_session(cwd, sid)
    if note is None or note["status"] in ("done", "waiting") or note.open_children():
        return None
    marker = os.path.join(COLD, sid)
    stamp = str(int(when))
    k, idle = f"{tokens // 1000}K", int((time.time() - when) // 60)
    if prompt.lower() == "handoff":
        quote = "\n".join("> " + x for x in last[:1500].splitlines())
        handoff = (f"Cold handoff by flow.py at {now()}: the previous chat ({k}) had been idle "
                   f"{idle} min, so its cache was cold and it was not re-read. Continue from Work "
                   "and Result above; the user sends the next message here."
                   + (f" The previous chat's last reply:\n{quote}" if quote else ""))
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), notes_lock(note.path):
            n = Note(note.path)
            n.append("Handoff", handoff)
            n.save()
            relay_note(n, me=sid)
        return {"decision": "block",
                "reason": "session-flow: handed off to a fresh chat that continues this note. "
                          "Send your message there.\n" + buf.getvalue().strip()}
    with contextlib.suppress(OSError):
        if open(marker).read().strip() == stamp:
            return None  # warned once for this cold spell: the user sent it again on purpose
    os.makedirs(COLD, exist_ok=True)
    write_atomic(marker, stamp)
    return {"decision": "block",
            "reason": f"session-flow: this chat is at {k} and its prompt cache went cold "
                      f"{idle} min ago, so this message would re-write all {k} into the cache. "
                      "Send it again to go on here anyway, or send just: handoff  (a fresh chat "
                      "takes over this note, with no model call; then send your message there)."}


def hook_stop():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return
    if data.get("stop_hook_active"):
        return
    sid = data.get("session_id", "")
    cwd = data.get("cwd") or os.getcwd()
    tokens = context_tokens(data.get("transcript_path", ""))
    lim = limit(cwd)
    if tokens < lim or not sid:
        return
    marker = os.path.join(MARKERS, sid)
    if os.path.exists(marker):
        return
    note = find_note_for_session(cwd, sid)
    if note and note.open_children():
        return  # live branches: this session waits for its subtasks, no handoff
    if note and note["status"] == "done":
        return  # finished: nothing to hand off
    os.makedirs(MARKERS, exist_ok=True)
    open(marker, "w").close()
    k = f"{tokens // 1000}K"
    py = "python" if IS_WIN else "python3"
    if note:
        reason = (f"session-flow: this chat is at {k} tokens (limit {k_str(lim)}). Hand off now, "
                  f"as the session-flow skill says under 'Token limit': write the Handoff section "
                  f"of {note.path}, then run: {py} \"{SELF}\" relay \"{note.path}\"")
    else:
        reason = (f"session-flow: this chat is at {k} tokens (limit {k_str(lim)}) and is not in a "
                  f"session-flow job. Follow the session-flow skill's 'Token limit' step for a chat "
                  f"with no note: start a job for it, write its Handoff, then relay.")
    print(json.dumps({"decision": "block", "reason": reason}))


TITLED = os.path.join(STATE, "titled")
NOTE_IN_PROMPT = re.compile(r"Run the session-flow skill\. Your note: (\S+NOTE\.md)")


def hook_title():
    """SessionStart / UserPromptSubmit hook: name a chat that owns a note 'feat[A1]: <job>' (or
    fix[A1.2]:, docs[B1]: ...). On UserPromptSubmit only when the prompt names the note, or once per chat, so a
    name the user gives the chat later is kept."""
    try:
        data = json.load(sys.stdin)
    except Exception:
        return
    event = data.get("hook_event_name") or "SessionStart"
    if event == "UserPromptSubmit":
        block = None
        try:
            block = cold_check(data)
        except (Exception, SystemExit) as e:
            log(f"cold-check error: {e!r}")
        if block:
            print(json.dumps(block))
            return
    sid = data.get("session_id", "")
    cwd = data.get("cwd") or os.getcwd()
    note, named = None, False
    m = NOTE_IN_PROMPT.search(data.get("prompt") or "")
    if m and os.path.isfile(m.group(1)):
        with contextlib.suppress(Exception, SystemExit):
            note, named = Note(m.group(1)), True
    if note is None:
        note = find_note_for_session(cwd, sid)
    if note is None:
        return
    marker = os.path.join(TITLED, sid) if re.fullmatch(r"[0-9a-fA-F-]{36}", sid or "") else ""
    if event == "UserPromptSubmit" and not named and (not marker or os.path.exists(marker)):
        return
    if marker:
        os.makedirs(TITLED, exist_ok=True)
        open(marker, "w").close()
    print(json.dumps({"hookSpecificOutput": {"hookEventName": event,
                                             "sessionTitle": note.session_name()}}))


def safe_title_hook():
    """A title hook must never fail the chat: any error means no title this time."""
    try:
        hook_title()
    except (Exception, SystemExit) as e:
        log(f"hook-title error: {e!r}")


def safe_hook():
    """A Stop hook must never fail the chat: any error means no handoff this time."""
    try:
        hook_stop()
    except (Exception, SystemExit) as e:
        log(f"hook-stop error: {e!r}")


# ---------- commands ----------

def opt(args, name):
    if name in args:
        i = args.index(name)
        if i + 1 >= len(args):
            die(f"{name} needs a value", 2)
        return args[i + 1]
    return ""


def model_opts(args, ttype, task):
    """--size, --model and --effort of new/add -> header fields {model, effort, suggested}."""
    size, model, effort = opt(args, "--size").upper(), opt(args, "--model").lower(), opt(args, "--effort").lower()
    if size and size not in SIZES:
        die("--size must be S, M or L", 2)
    if model and not valid_model(model):
        die("--model must be opus, sonnet, haiku or a full model id (claude-...)", 2)
    if effort and effort not in EFFORTS:
        die(f"--effort must be one of {', '.join(EFFORTS)}", 2)
    sug = ""
    if cfg()["router"]:
        m, e, _, why = suggest(ttype, task, size)
        sug = suggested_header(m, e, why)
    return {"model": model, "effort": effort, "suggested": sug}


def cmd_new(args):
    if len(args) < 2:
        die(f"usage: new <project-root> <job name> --type {TYPE_LIST} [--task TEXT] "
            "[--size S|M|L] [--model M] [--effort E]", 2)
    folder, job = os.path.abspath(args[0]), args[1]
    task = opt(args, "--task")
    ttype = task_type(opt(args, "--type"))
    if not ttype:
        die(f"new needs --type: one of {', '.join(TYPES)} (ask the user which one it is)", 2)
    mo = model_opts(args, ttype, task)
    if not os.path.isdir(folder):
        die(f"no such folder: {folder}", 2)
    nr = cfg()["note_root"]
    project = folder if nr in ("git", "folder", "") else notes_home(folder)
    os.makedirs(project, exist_ok=True)
    base = notes_dir(project)
    os.makedirs(base, exist_ok=True)
    ensure_gitignored(project)
    with notes_lock(base):
        d, i = os.path.join(base, slug(job)), 2
        while os.path.exists(d):
            d = os.path.join(base, f"{slug(job)}-{i}")
            i += 1
        os.makedirs(d)
        p = os.path.join(d, "NOTE.md")
        write_atomic(p, new_note_text(job, folder, task, status="working", ttype=ttype, **mo))
        ensure_codes(base)
        claim(Note(p))
        write_index(project)
    print(p)
    # stderr, so `p=$(flow new ...)` still gets only the path. This chat keeps its own model;
    # the pick is for chats flow.py opens on this note (a relay).
    print(pick_line(mo, p) + " (This chat keeps its model; a relay starts with this.)", file=sys.stderr)


def claim(n):
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    tab = current_tab()
    kw = {"session": sid} if sid else {}
    if tab:
        kw["iterm"] = tab
    if n["status"] in ("pending", ""):
        kw["status"] = "working"
    n.set(**kw)
    n.save()
    if sid and in_desktop():
        with contextlib.suppress(Exception):
            offer_sidebar(n, sid)


def in_desktop():
    """True when this chat runs in the desktop app (FLOW_MANUAL=1 acts as it)."""
    if os.environ.get("FLOW_MANUAL") == "1":
        return True
    ep = os.environ.get("CLAUDE_CODE_ENTRYPOINT", "")
    return bool(ep) and ep != "cli" and not ep.startswith("sdk")


def sidebar_step(n):
    """The one sidebar step for the chat that owns <n> in the desktop app, or None.
    A plugin can't nest chats, so the band asks the user to: a child session is nested
    under its parent's chat. The feature's dated section is shown in the job tree pane
    only, so the step does not name it. A job's own root (mother session, standalone fix
    or improvement) gets no step: None."""
    parent = n.parent()
    if parent is None:
        return None
    under_ = parent.session_name()
    return {"kind": "sidebar", "title": n.title(), "name": under_, "note": n.path,
            "text": f'In the sidebar, nest this chat under "{under_}".'}


def offer_sidebar(n, sid):
    """Leave the sidebar step on this chat's band once (Done dismisses it for good)."""
    step = sidebar_step(n)
    if DRY or NO_OFFER or not step:
        return
    os.makedirs(PENDING, exist_ok=True)
    p = pending_file(sid)
    with file_lock(p + ".lock"):
        try:
            with open(p) as f:
                data = json.load(f)
            if not isinstance(data.get("steps"), list):
                raise ValueError
        except Exception:
            data = {"steps": []}
        sid_ = "sidebar-" + hashlib.sha1(n.path.encode()).hexdigest()[:10]
        if any(isinstance(s, dict) and s.get("id") == sid_ for s in data["steps"]):
            return
        data["steps"].append(dict(step, id=sid_, at=now()))
        write_atomic(p, json.dumps(data, indent=1))


def cmd_claim(args):
    if not args:
        die("usage: claim <note>", 2)
    with notes_lock(args[0]):
        n = Note(args[0])
        if n["status"] == "done":
            die("this note is already done: nothing to do", 1)
        claim(n)
        write_index(n.project())
    print(f"CLAIMED {n.title()} ({n['status']})")
    if n["status"] == "waiting":
        oc = n.open_children()
        if oc:
            print(f"Waiting on subtasks: {', '.join((c.label() + ' ' + c.name) for c in oc)}")
    # What the chat needs from its note, so it doesn't have to read the whole file.
    parts = [("Task", n.section("Task")), ("Gist in", n.section("Gist in")),
             ("Handoff", n.section("Handoff"))]
    if n.children():
        parts.append(("Children's results", n.section("Children's results")))
    for name, text in parts:
        if text:
            print(f"\n## {name}\n{text}")


def cmd_add(args):
    if len(args) < 2:
        die(f"usage: add <note> <subtask name> [--type {TYPE_LIST}] [--task TEXT] "
            "[--size S|M|L] [--model M] [--effort E]", 2)
    task = opt(args, "--task")
    raw = opt(args, "--type")
    ttype = task_type(raw)
    if raw and not ttype:
        die(f"--type must be one of {', '.join(TYPES)}", 2)
    with notes_lock(args[0]):
        n, name = Note(args[0]), args[1]
        if n["status"] == "done" and ttype in ("", "feature"):
            # A finished note never reopens: it only takes a fix, an improvement or another
            # non-feature type, which runs, rolls its Result up into it, and leaves it done
            # (and its ancestors untouched).
            die("that note is done: it takes only a fix, an improvement or another non-feature type "
                "(add --type fix, --type improve, --type docs ...)", 1)
        # No --type: a subtask is part of its job, so it takes the root's type
        # (a feature's subtasks are 'feat:'). Older roots with no type give no prefix.
        lab = n.label()
        if lab and len(lab.split(".")) >= MAX_DEPTH:
            die(f"{n.code() or lab} is already at the deepest level ({MAX_DEPTH} below the job: 1, 1.1, 1.1.1). "
                "No subtask goes below it: do this work inside that note's chat as to-do items "
                "(or, if it is a fix to finished work, add it on the parent note).", 1)
        ttype = ttype or n.root().ttype()
        mo = model_opts(args, ttype, task)
        nums = [int(os.path.basename(c.dir).split("-", 1)[0]) for c in n.children()]
        num = (max(nums) + 1) if nums else 1
        d = os.path.join(n.dir, f"{num}-{slug(name)}")
        os.makedirs(d)
        p = os.path.join(d, "NOTE.md")
        write_atomic(p, new_note_text(name, n.where(), task, ttype=ttype, **mo))
        n.set()
        n.save()
    print(p)
    print(pick_line(mo, p), file=sys.stderr)  # stderr: `c=$(flow add ...)` gets only the path


def cmd_model(args):
    """Show or change the model and effort a note's next chat starts with."""
    usage = ("usage: model <note> [opus|sonnet|haiku|claude-...] [low|medium|high|xhigh|max] "
             "| model <note> suggested | model <note> --json")
    if not args:
        die(usage, 2)
    as_json = "--json" in args
    words = [a.lower() for a in args[1:] if a != "--json"]
    with notes_lock(args[0]):
        n = Note(args[0])
        if words:
            if n["status"] == "done":
                die("this note is done: no chat will open on it", 1)
            if words in (["suggested"], ["--clear"], ["clear"]):
                n.set(model="", effort="")
            else:
                model = next((w for w in words if valid_model(w)), "")
                effort = next((w for w in words if w in EFFORTS), "")
                bad = [w for w in words if w not in (model, effort)]
                if bad or not (model or effort):
                    die(f"not a model or effort: {' '.join(bad) or '(none)'}\n{usage}", 2)
                if model:
                    n.set(model=model)
                if effort:
                    n.set(effort=effort)
                elif model and model != n["model"]:
                    n.set(effort="")  # a new model alone: its own suggested or medium effort
            n.save()
            log(f"model {n.title()}: {n['model'] or '-'} {n['effort'] or '-'}")
    model, effort, how = note_pick(n.meta)
    if as_json:
        sm, se, why = parse_suggested(n["suggested"])
        print(json.dumps({"model": model, "effort": effort, "how": how, "text": pick_text(model, effort),
                          "suggested": {"model": sm, "effort": se, "why": why,
                                        "text": pick_text(sm, se)}}))
        return
    print(f"{n.title()}: {pick_line(n.meta)}")
    if words and n["status"] in ("working", "waiting") and n["session"]:
        print("Its chat is already open and keeps its model; the next chat on this note "
              "(a relay or a roll-up of its own) starts with this.")


def cmd_split(args):
    if not args:
        die("usage: split <note> [--rollup auto|model]", 2)
    rollup = opt(args, "--rollup")
    if rollup and rollup not in ROLLUPS:
        die("--rollup must be auto (flow.py rolls up, the default) or model (a fresh roll-up chat)", 2)
    with notes_lock(args[0]):
        n = Note(args[0])
        if rollup:
            n.set(rollup=rollup)
        nxt = next((c for c in n.children() if c["status"] != "done"), None)
        if not nxt:
            die("no open subtasks: add one first with: flow.py add <note> <name>", 1)
        if any(c["status"] in ("working", "waiting") for c in n.children()):
            die("a subtask is already running; only one runs at a time", 1)
        done = n["status"] == "done"
        if not done:
            n.set(status="waiting")
            n.save()
        write_index(n.project())
        open_session(nxt, "start", n["session"])
    if done:
        print(f"STARTED: {nxt.title()} runs on {n.title()}, which stays done (it is not "
              "woken; the result rolls up into its note).")
        return
    how = ("a fresh roll-up chat joins them" if n["rollup"] == "model"
           else "flow.py rolls them up into this note by itself")
    print(f"WAITING: {n.title()} now waits for its subtasks; when they are done, {how}. "
          "This chat is not woken: stop here. A later follow-up typed here becomes a new subtask "
          "(flow add + flow split).")


def first_line(text):
    for line in text.splitlines():
        line = line.strip().lstrip("-*# ").strip()
        if line:
            return line[:200]
    return ""


def auto_result(n):
    """The Result flow.py writes for a parent it rolls up by itself: one line per subtask;
    the full texts are already under Children's results."""
    lines = [f"- {c.label()} {c.name}: {first_line(c.section('Result')) or '(no result)'}"
             for c in n.children()]
    return ("Rolled up by flow.py from its subtasks (each one's full Result is under "
            "Children's results):\n" + "\n".join(lines))


def finish_note(n):
    """Mark <n> done (checks done by the caller), roll its Result up into the parent, then go
    on: start the next subtask, roll the parent up (by flow.py, or in a fresh roll-up chat when
    its rollup is "model"), or report the job complete. Never wakes a parent's old chat."""
    n.set(status="done")
    n.save()
    p = n.parent()
    if p is None:
        write_index(n.project())
        print(f"JOB COMPLETE: {n.name}. The whole job is in {n.path}")
        return
    lab = n.label()
    p.append("Children's results", f"### {lab} {n.name}\n{n.section('Result')}")
    p.set()
    p.save()
    nxt = next((c for c in p.children() if c["status"] != "done"), None)
    write_index(n.project())
    if nxt:
        gist = n.section("Gist out")
        if gist:
            nxt.append("Gist in", f"From {lab} {n.name}:\n{gist}")
            nxt.save()
        open_session(nxt, "start", p["session"])
    elif p["status"] == "done":
        # A fix or improvement on a finished note: it stays done, its chat is not woken.
        print(f"ROLLED UP into {p.title()}, which stays done (not woken).")
    elif p["rollup"] == "model":
        # Joining work needs a model: a fresh, small chat on the parent's note, not the
        # parent's old (big, often cold) chat.
        old = p["session"]
        if old:
            prev = [x for x in p["handovers"].split(",") if x.strip()]
            if old not in prev:
                p.set(handovers=",".join(prev + [old]))
        p.set(status="working")
        p.save()
        c = cfg()
        print(f"ROLL-UP CHAT for {p.title()} ({c['rollup_model']} · {c['rollup_effort']}):")
        gp = p.parent()
        open_session(p, "rollup", gp["session"] if gp else old,
                     model=c["rollup_model"], effort=c["rollup_effort"])
        write_index(p.project())
    else:
        # Default: flow.py rolls the parent up itself, with no model call.
        if not p.section("Result"):
            p.append("Result", auto_result(p))
        if not p.section("Gist out"):
            gist = n.section("Gist out")
            if gist:
                p.append("Gist out", gist)
        p.save()
        print(f"ROLLED UP {p.title()} by flow.py (no chat woken)")
        finish_note(p)


def cmd_finish(args):
    if not args:
        die("usage: finish <note>", 2)
    no_retire = "--no-retire" in args
    with notes_lock(args[0]):
        n = Note(args[0])
        if n["status"] == "done":
            die("already done", 1)
        oc = n.open_children()
        if oc:
            die("refused: these subtasks are not done yet: "
                + ", ".join(f"{c.label()} {c.name} ({c['status']})" for c in oc), 1)
        if not n.section("Result"):
            die("refused: write the Result section of the note first", 1)
        me = n["session"]
        finish_note(n)
    if not no_retire and me and me == os.environ.get("CLAUDE_CODE_SESSION_ID"):
        print(keep_step())


REPLACED = ("Result", "Gist out")  # flow write replaces these; every other section is added to


def cmd_write(args):
    """Write a section of a note without the chat reading the whole note first."""
    if len(args) < 2:
        die("usage: write <note> <section> [text]   (no text: read it from stdin)", 2)
    name = args[1]
    if name not in SECTIONS or name in ("Gist in", "Children's results"):
        die("section must be one of: Task, Work, Result, Gist out, Handoff", 2)
    text = " ".join(args[2:]) if len(args) > 2 and args[2] != "-" else sys.stdin.read()
    if not text.strip():
        die("nothing to write", 2)
    with notes_lock(args[0]):
        n = Note(args[0])
        (n.replace if name in REPLACED else n.append)(name, text)
        n.set()
        n.save()
    print(f"WROTE {name} of {n.title()}")


RELAY_MARK = "<!-- relayed from"


def fresh_handoff(n):
    """True when the Handoff has text after the last relay mark (or was never relayed)."""
    m = re.search(r"^## Handoff\n(.*?)(?=^## |\Z)", n.body, re.S | re.M)
    text = m.group(1) if m else ""
    i = text.rfind(RELAY_MARK)
    if i < 0:
        return True
    return bool(re.sub(r"<!--.*?-->", "", text[i:], flags=re.S).strip())


def cmd_relay(args):
    if not args:
        die("usage: relay <note>", 2)
    no_retire = "--no-retire" in args
    with notes_lock(args[0]):
        relay_note(Note(args[0]), me="" if no_retire else os.environ.get("CLAUDE_CODE_SESSION_ID", ""))


def find_transcript(sid):
    """The chat's transcript: <config dir>/projects/*/<sid>.jsonl, or ''."""
    if os.environ.get("FLOW_TRANSCRIPT"):  # tests
        return os.environ["FLOW_TRANSCRIPT"]
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", sid or ""):
        return ""
    hits = glob.glob(os.path.join(CONFIG, "projects", "*", f"{sid}.jsonl"))
    return hits[0] if hits else ""


def cmd_meter(args):
    """JSON for the band's context meter: tokens, last model call (epoch ms), cache TTL (s),
    the hand-off limit and the cold-chat size (tokens), and whether the chat owns a note."""
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    cwd = opt(args, "--cwd") or os.getcwd()
    tokens, when, ttl, _ = last_turn(find_transcript(sid))
    note = find_note_for_session(cwd, sid)
    print(json.dumps({"tokens": tokens, "when": int(when * 1000), "ttl": ttl, "limit": limit(cwd),
                      "cold": to_tokens(cfg().get("cold_handoff") or 0),
                      "note": bool(note), "closed": bool(note and (note["status"] == "done" or note.open_children()))}))


def cmd_log(args):
    """Append a line to flow.log (the band's keep-warm pings use it)."""
    log(" ".join(args)[:300])


def cmd_handoff(args):
    """Hand this chat off now, with no model call: the same path as the token-limit relay.
    Writes a Handoff section into the chat's note (a chat with no note gets one first), then
    relays. The Stop hook's model-written Handoff and `relay` are unchanged."""
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    cwd = opt(args, "--cwd") or os.getcwd()
    if not sid:
        die("handoff: no CLAUDE_CODE_SESSION_ID (run it from the chat's band or /handoff)", 2)
    note = find_note_for_session(cwd, sid)
    if note is None:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            cmd_new([project_root(cwd), f"Chat {sid[:8]}", "--type", "other", "--task",
                     "A chat that was handed off without a job; continue its work from the Handoff."])
        note = find_note_for_session(cwd, sid)
        if note is None:
            die("handoff: could not create a note for this chat", 1)
    if note["status"] == "done" or note.open_children():
        die("handoff refused: this note is done or has open subtasks (live branches); the chat stays", 1)
    tokens, when, ttl, last = last_turn(find_transcript(sid))
    why = (f"idle {int((time.time() - when) // 60)} min, its cache cold" if when and time.time() - when >= ttl
           else "handed off by the user")
    quote = "\n".join("> " + x for x in last[:1500].splitlines())
    handoff = (f"Handoff by flow.py at {now()} (no model call): the previous chat ({tokens // 1000}K, {why}) "
               "is retired. Continue from Work and Result above; the user sends the next message here."
               + (f" The previous chat's last reply:\n{quote}" if quote else ""))
    log(f"handoff {sid[:8]} {tokens // 1000}K ({why})")
    with notes_lock(note.path):
        n = Note(note.path)
        n.append("Handoff", handoff)
        n.save()
        relay_note(n, me=sid)


def relay_note(n, me=""):
    """Hand <n> over to a fresh session; retire the old chat when it is <me> (this chat)."""
    if n["status"] == "done":
        die("this note is done: nothing to relay", 1)
    if n.open_children():
        die("refused: this session has open subtasks (live branches); it stays", 1)
    if not n.section("Handoff"):
        die("refused: write the Handoff section of the note first", 1)
    if not fresh_handoff(n):
        die("refused: the Handoff is still the previous session's; add this session's own "
            "Handoff (where the work stands now, the next step) below it, then relay again", 1)
    old, old_tab = n["session"], n["iterm"]
    kw = {"status": "working"}
    if old:
        prev = [x for x in n["handovers"].split(",") if x.strip()]
        if old not in prev:
            kw["handovers"] = ",".join(prev + [old])
    n.set(**kw)
    n.append("Handoff", f"{RELAY_MARK} {old or '?'} at {now()} -->")
    n.save()
    if old:
        log(f"relay {n.title()}: handed over from {old}")
    p = n.parent()
    open_session(n, "relay", p["session"] if p else old)
    write_index(n.project())
    if old and old == me:
        retire(old, old_tab, auto_exit=True)


def cmd_retire(args):
    me = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    sid = args[0] if args else me
    retire(sid, current_tab() if sid == me else "", auto_exit=True)


def desktop_dirs():
    """Where the desktop app keeps its Claude Code chats, on this platform."""
    if IS_MAC:
        base = os.path.join(HOME, "Library", "Application Support", "Claude")
    elif IS_WIN:
        base = os.path.join(os.environ.get("APPDATA", ""), "Claude")
    else:
        base = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config"), "Claude")
    return [os.path.join(os.environ.get("FLOW_DESKTOP_DIR") or base, "claude-code-sessions")]


def desktop_session(sid):
    """The desktop app's id (local_<uuid>) for CLI session <sid>, or '' when it has none."""
    import glob
    best, best_t = "", -1
    for d in desktop_dirs():
        for f in glob.glob(os.path.join(glob.escape(d), "*", "*", "local_*.json")):
            try:
                with open(f) as fh:
                    data = json.load(fh)
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict) or sid not in (data.get("cliSessionId"),
                                                         data.get("lastAssistantCliSessionId")):
                continue
            t = data.get("lastActivityAt") or 0
            if isinstance(t, (int, float)) and t > best_t and not data.get("isArchived"):
                best, best_t = str(data.get("sessionId") or os.path.basename(f)[:-5]), t
    return best


def startable(n, parent=None):
    """'' when note <n> may be started by hand now, else why not."""
    if n["status"] != "pending":
        return f"it is {n['status'] or 'not pending'}"
    if n["session"]:
        return "a chat was already opened for it"
    parent = parent or n.parent()
    if not parent:
        return "it is a job's root note"
    if parent["status"] not in ("waiting", "done"):
        return "its parent is not waiting on subtasks (split it first)"
    kids = parent.children()
    if any(c["status"] in ("working", "waiting") for c in kids):
        return "another subtask is running; only one runs at a time"
    nxt = next((c for c in kids if c["status"] != "done"), None)
    if not nxt or nxt.path != n.path:
        return "an earlier subtask is not done yet"
    return ""


def cmd_start(args):
    """The job tree pane's Start chat: start the next pending subtask by hand."""
    global FORCE_TERMINAL, NO_OFFER
    if not args or args[0].startswith("--"):
        die("usage: start <note> [--terminal | --desktop]", 2)
    desk = "--desktop" in args
    FORCE_TERMINAL = "--terminal" in args
    NO_OFFER = True
    with notes_lock(args[0]):
        n = Note(args[0])
        why = startable(n)
        if why:
            die(f"can't start {n.title()}: {why}", 1)
        folder = n.where()
        if not desk and mode(folder) == "terminal":
            parent = n.parent()
            with contextlib.redirect_stdout(io.StringIO()) as out:
                ok = open_session(n, "start", parent["session"] if parent else "")
            if ok:
                print(out.getvalue(), end="")
                return
        prompt = start_prompt(n, "start")
    model, effort, how = note_pick(n.meta)
    step = {"title": n.title(), "name": n.session_name(), "folder": folder, "prompt": prompt}
    if model:
        step.update(model=model, effort=effort, how=how)
    print("STEP " + json.dumps(step))
    one = prompt.replace("\n", " ")
    print(f"MANUAL STEP for the user: start a new Claude chat in {folder} and send: {one}\n"
          + (f"(Pick {pick_text(model, effort)} in the model menu.)\n" if model else "")
          + f"(In a terminal: cd {sq(folder)} && claude --name {sq(n.session_name())}{pick_flags(n.meta)} {sq(one)})")
    sys.exit(3)


def cmd_goto(args):
    """Focus a chat's tab, or resume it in a new tab (terminal); else print how to resume it."""
    if not args:
        die("usage: goto <note | session-id>", 2)
    desk = "--desktop" in args
    args = [x for x in args if x != "--desktop"]
    if not args:
        die("usage: goto <note | session-id> [--desktop]", 2)
    a = args[0]
    if re.fullmatch(r"[0-9a-fA-F-]{36}", a):
        sid, ref, folder = a, "", os.getcwd()
        n = find_note_for_session(os.getcwd(), sid)
        if n:
            ref, folder = n["iterm"], n.where()
    else:
        n = Note(a)
        sid, ref, folder = n["session"], n["iterm"], n.where()
    if not sid:
        die("that note has no session yet: start it with split or finish", 1)
    term = not desk and os.environ.get("FLOW_MANUAL") != "1" and not protected(folder) \
        and opener() != "print" and not IS_WIN
    if term and ref and pid_of(sid) and focus_tab(ref):
        print(f"FOCUSED {sid}")
        return
    if term and opener() != "launcher" and not pid_of(sid):
        tab = open_tab(folder, f"claude --resume {sid}")
        if tab:
            if n and not DRY:
                with notes_lock(n.path):
                    m = Note(n.path)
                    m.set(iterm=tab)
                    m.save()
            print(f"RESUMED {sid} in a new {opener()} tab")
            return
    local = desktop_session(sid)
    if local:
        print(f"OPEN claude://code/continue?session={local}")
        return
    print(f"MANUAL STEP for the user: open that chat: cd {sq(folder)} && claude --resume {sid}")
    sys.exit(3)


def pending_file(sid):
    return os.path.join(PENDING, f"{sid}.json")


def mark_step(sid, step_id, **change):
    """Update one step in a chat's pending file (the band reads it)."""
    p = pending_file(sid)
    with file_lock(p + ".lock"):
        try:
            with open(p) as f:
                data = json.load(f)
        except Exception:
            return
        for s in data.get("steps", []):
            if isinstance(s, dict) and s.get("id") == step_id:
                s.update(change)
        write_atomic(p, json.dumps(data, indent=1))


def cmd_open_step(args):
    """The band's Start / Wake button in a terminal: one opener, the same as split and finish."""
    global FORCE_TERMINAL, NO_OFFER
    if not args:
        die("usage: open-step <step-id> [--session <id>]", 2)
    step_id = args[0]
    sid = opt(args, "--session") or os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if not sid:
        die("no session id: pass --session <id>", 2)
    try:
        with open(pending_file(sid)) as f:
            steps = json.load(f).get("steps", [])
    except (OSError, ValueError):
        die(f"no saved steps for session {sid}", 1)
    step = next((s for s in steps if isinstance(s, dict) and s.get("id") == step_id), None)
    if not step:
        die(f"no step {step_id!r} for session {sid}", 1)
    kind, note_path = step.get("kind"), step.get("note", "")
    if kind not in ("start", "wake") or not note_path or not os.path.isfile(note_path):
        die(f"step {step_id} can't be opened (kind {kind!r}, note {note_path or 'none'})", 1)
    FORCE_TERMINAL = NO_OFFER = True
    one = (step.get("prompt") or "").replace("\n", " ")
    folder = step.get("folder") or os.getcwd()
    with notes_lock(note_path):
        n = Note(note_path)
        folder = n.where()
        if kind == "start" and n["status"] != "pending":
            if not DRY:
                mark_step(sid, step_id, done=True, status=f"already started ({n['status']})")
            print(f"ALREADY {n.title()} is {n['status']}; nothing to open")
            return
        if kind == "wake" and n["status"] != "waiting":
            if not DRY:
                mark_step(sid, step_id, done=True, status=f"already {n['status']}")
            print(f"ALREADY {n.title()} is {n['status']}; nothing to wake")
            return
        if mode(folder) != "terminal":
            cmd = (f"cd {sq(folder)} && claude --resume {n['session']} {sq(one)}"
                   if kind == "wake" and n["session"]
                   else f"cd {sq(folder)} && claude --name {sq(n.session_name())}{pick_flags(n.meta)} {sq(one)}")
            print(f"MANUAL STEP for the user: run this in a terminal:\n  {cmd}")
            sys.exit(3)
        if kind == "start":
            ok = open_session(n, "start", step.get("session") or "")
        else:
            wake_out = io.StringIO()
            with contextlib.redirect_stdout(wake_out):
                wake(n)
            out = wake_out.getvalue()
            ok = "WOKE" in out
            print(out, end="")
    if not ok:
        sys.exit(3)
    if not DRY:
        mark_step(sid, step_id, done=True, status="opened" if kind == "start" else "woken")


def cmd_status(args):
    p = os.path.abspath(args[0] if args else os.getcwd())
    if os.path.isfile(p) or os.path.isfile(os.path.join(p, "NOTE.md")):
        tree(Note(p).root())
        return
    base = notes_dir(p)
    if not os.path.isdir(base):
        print("no session-flow jobs here")
        return
    for d in sorted(os.listdir(base)):
        q = os.path.join(base, d, "NOTE.md")
        if os.path.isfile(q):
            tree(Note(q))


def cmd_config(args):
    data, err = read_config_file()
    if err:
        print(f"flow: {err}; using defaults", file=sys.stderr)
    if not args:
        c = cfg()
        for k in DEFAULTS:
            mark = "" if k in data else "  (default)"
            print(f"{k} = {json.dumps(c[k])}{mark}")
            print(f"    {CONFIG_HELP[k]}")
        for k in data:
            if k not in DEFAULTS:
                print(f"{k} = {json.dumps(data[k])}  (unknown key)")
        print(f"\nfile: {SETTINGS}")
        print(f"opener now: {opener()}   mode now: {mode(os.getcwd())}")
        return
    key = args[0]
    top, _, sub = key.partition(".")
    if top not in DEFAULTS:
        die(f"unknown setting {top!r}; known: {', '.join(DEFAULTS)}", 2)
    if len(args) == 1:
        v = cfg()[top]
        print(json.dumps(v[sub] if sub and isinstance(v, dict) else v))
        return
    if err:
        die(f"fix or remove {SETTINGS} first", 1)
    if args[1] == "--unset":
        if sub:
            data.setdefault(top, {}).pop(sub, None)
        else:
            data.pop(top, None)
    else:
        raw = args[1]
        try:
            val = json.loads(raw)
        except ValueError:
            val = raw
        if sub:
            cur = dict(cfg()[top]) if isinstance(cfg()[top], dict) else {}
            cur[sub] = val
            val = cur
        if isinstance(DEFAULTS[top], str) and not isinstance(val, str):
            val = raw
        if not valid(top, val):
            die(f"bad value for {top}: {json.dumps(val)} ({CONFIG_HELP[top]})", 2)
        data[top] = val
    os.makedirs(STATE, exist_ok=True)
    with file_lock(SETTINGS + ".lock"):
        write_atomic(SETTINGS, json.dumps(data, indent=2) + "\n")
    global _CFG
    _CFG = None
    print(f"{top} = {json.dumps(cfg()[top])}")


# The plugin's install questions (userConfig) -> config.json keys.
USERCONFIG = {
    "separation": "separation.enabled",
    "protected_folders": "separation.protected",
    "opener": "opener",
    "auto_retire": "auto_retire",
    "trash_days": "trash_days",
    "token_limit": "token_limit",
    "cold_handoff": "cold_handoff",
    "router": "router",
}
APPLIED = os.path.join(STATE, "userconfig-applied.json")


def userconfig_values(raw):
    """Plugin option values -> {config key: value}, skipping fields that are absent or bad."""
    out = {}
    for field, key in USERCONFIG.items():
        if field not in raw:
            continue
        v = raw[field]
        if field == "protected_folders":
            items = v if isinstance(v, list) else re.split(r"[,;\n]", str(v or ""))
            v = [x.strip() for x in items if isinstance(x, str) and x.strip()]
        elif field in ("trash_days", "token_limit", "cold_handoff") and isinstance(v, float) and v.is_integer():
            v = int(v)
        out[key] = v
    return out


def default_of(key):
    top, _, sub = key.partition(".")
    d = DEFAULTS[top]
    return d.get(sub) if sub else d


def cmd_apply_userconfig(args):
    """Write the plugin's install answers into config.json, without undoing hand edits:
    the first time only answers that differ from the defaults are written; after that only
    answers that changed since the last time. Prints each key it set."""
    if not args:
        die("usage: apply-userconfig '<json of the plugin options>'", 2)
    try:
        raw = json.loads(args[0])
        if not isinstance(raw, dict):
            raise ValueError
    except ValueError:
        die("apply-userconfig: give a JSON object", 2)
    want = userconfig_values(raw)
    os.makedirs(STATE, exist_ok=True)
    with file_lock(SETTINGS + ".lock"):
        try:
            with open(APPLIED) as f:
                last = json.load(f)
            if not isinstance(last, dict):
                last = None
        except (OSError, ValueError):
            last = None
        data, err = read_config_file()
        if err:
            die(f"fix or remove {SETTINGS} first", 1)
        changed = []
        for key, v in want.items():
            if (v == default_of(key)) if last is None else (key in last and last[key] == v):
                continue
            top, _, sub = key.partition(".")
            if sub:
                cur = data.get(top) if isinstance(data.get(top), dict) else dict(DEFAULTS[top])
                val = dict(cur, **{sub: v})
            else:
                val = v
            if not valid(top, val):
                print(f"flow: skipped {key}: bad value {json.dumps(v)}", file=sys.stderr)
                continue
            data[top] = val
            changed.append(key)
        if changed:
            write_atomic(SETTINGS, json.dumps(data, indent=2) + "\n")
        write_atomic(APPLIED, json.dumps(want, indent=1) + "\n")
    global _CFG
    _CFG = None
    for key in changed:
        print(f"SET {key} = {json.dumps(want[key])}")


def stop_hooks():
    """Every Stop hook command that runs flow.py hook-stop, from settings and installed plugins."""
    found = []
    for name in ("settings.json", "settings.local.json"):
        try:
            with open(os.path.join(CONFIG, name)) as f:
                s = json.load(f)
        except Exception:
            continue
        for group in (s.get("hooks") or {}).get("Stop") or []:
            for h in group.get("hooks") or []:
                if "hook-stop" in str(h.get("command", "")):
                    found.append(f"{name}: {h.get('command')}")
    try:
        with open(os.path.join(CONFIG, "plugins", "installed_plugins.json")) as f:
            plugins = json.load(f).get("plugins") or {}
        for key, entries in plugins.items():
            if key.split("@")[0] != "session-flow":
                continue
            for e in entries if isinstance(entries, list) else [entries]:
                path = (e or {}).get("installPath", "")
                hj = os.path.join(path, "hooks", "hooks.json")
                if os.path.isfile(hj) and "hook-stop" in open(hj).read():
                    found.append(f"plugin {key}")
    except Exception:
        pass
    return found


def first_context(transcript):
    """Context size of a chat's first model request: the fixed cost of opening a chat."""
    try:
        with open(transcript, encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"usage"' not in line:
                    continue
                with contextlib.suppress(ValueError):
                    d = json.loads(line)
                    u = (d.get("message") or {}).get("usage")
                    if u and not d.get("isSidechain"):
                        return (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                                + u.get("cache_creation_input_tokens", 0))
    except OSError:
        pass
    return 0


def listing_chars(path):
    """Characters of a skill's, agent's or command's name and description: what every chat
    carries in its skill and agent lists."""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            text = f.read(6000)
    except OSError:
        return 0
    m = re.match(r"---\r?\n(.*?)\r?\n---", text, re.S)
    if not m:
        return 0
    d = re.search(r"^description:(.*?)(?=^[A-Za-z_-]+:|\Z)", m.group(1), re.S | re.M)
    return len(os.path.basename(os.path.dirname(path))) + (len(d.group(1).strip()) if d else 0)


def plugin_weights():
    """[(estimated tokens, plugin, summary)] for every enabled plugin, biggest first."""
    import glob
    enabled = {}
    for name in ("settings.json", "settings.local.json"):
        with contextlib.suppress(Exception):
            with open(os.path.join(CONFIG, name)) as f:
                enabled.update(json.load(f).get("enabledPlugins") or {})
    with contextlib.suppress(Exception):
        with open(os.path.join(os.getcwd(), ".claude", "settings.json")) as f:
            enabled.update(json.load(f).get("enabledPlugins") or {})
    try:
        with open(os.path.join(CONFIG, "plugins", "installed_plugins.json")) as f:
            installed = json.load(f).get("plugins") or {}
    except Exception:
        installed = {}
    out = []
    for key, on in enabled.items():
        if not on or key not in installed:
            continue
        e = installed[key]
        path = ((e[0] if isinstance(e, list) and e else e) or {}).get("installPath", "")
        if not os.path.isdir(path):
            continue
        manifest = {}
        with contextlib.suppress(Exception):
            with open(os.path.join(path, ".claude-plugin", "plugin.json")) as f:
                manifest = json.load(f)

        def files(field, default, pattern):
            dirs = manifest.get(field) or [default]
            dirs = [dirs] if isinstance(dirs, str) else dirs
            found = set()
            for d in dirs:
                if not isinstance(d, str):
                    continue
                full = os.path.join(path, d)
                found.update([full] if os.path.isfile(full) else glob.glob(os.path.join(full, pattern)))
            return sorted(found)
        skills = files("skills", "skills", os.path.join("*", "SKILL.md"))
        agents = files("agents", "agents", "*.md")
        cmds = files("commands", "commands", "*.md")
        chars = sum(listing_chars(x) for x in skills + agents + cmds)
        mcp = os.path.isfile(os.path.join(path, ".mcp.json")) or bool(manifest.get("mcpServers"))
        bits = [f"{len(skills)} skills"] if skills else []
        bits += [f"{len(agents)} agents"] if agents else []
        bits += [f"{len(cmds)} commands"] if cmds else []
        bits += ["MCP servers (their tools add more)"] if mcp else []
        out.append((chars // 4, key.split("@")[0], ", ".join(bits) or "hooks only"))
    return sorted(out, reverse=True)


def context_report(cwd):
    """What opening a chat here costs, and which plugins add the most to it."""
    import glob
    key = os.path.abspath(cwd).replace("/", "-").replace(".", "-")
    chats = sorted(glob.glob(os.path.join(CONFIG, "projects", key, "*.jsonl")), key=os.path.getmtime)
    first = 0
    for t in reversed(chats[-5:]):
        first = first_context(t)
        if first:
            break
    if first:
        print(f"info  opening context of a chat here: {first // 1000}K (paid again by every new "
              "chat, and re-read on every request)")
    weights = plugin_weights()
    for est, name, what in [w for w in weights if w[0] >= 100][:6]:
        print(f"info    plugin {name}: ~{est / 1000:.1f}K of skill/agent lists; {what}")
    if first > 30_000 and weights:
        print("info  to open chats cheaper, turn off plugins this project does not use: /plugin, "
              'or "enabledPlugins": {"<name>@<marketplace>": false} in <project>/.claude/settings.json')


# The benAI mods whose features session-flow now has (design doc 3d). With both on, two
# progress bars, two handoff offers and two panes show.
BENAI_MARKET = "benai-mods"
BENAI_PORTED = {"helper-desk": "progress bar and Helpers", "chat-inventory": "This chat tab",
                "handoff": "context meter and Hand off", "cache-clock": "context meter",
                "brain-dump": "Shape offer", "reflect": "Reflect offer",
                "replay-theater": "Replay tab", "mods": "Settings tab"}


def benai_installed():
    """benAI mods that are installed and not turned off: [name, ...], from Claude Code's
    plugins/installed_plugins.json and the enabledPlugins in settings.json."""
    names = set()
    with contextlib.suppress(OSError, ValueError, AttributeError):
        with open(os.path.join(CONFIG, "plugins", "installed_plugins.json")) as f:
            names |= {k for k in (json.load(f).get("plugins") or {})}
    enabled = {}
    with contextlib.suppress(OSError, ValueError, AttributeError):
        with open(os.path.join(CONFIG, "settings.json")) as f:
            enabled = json.load(f).get("enabledPlugins") or {}
    names |= {k for k, v in enabled.items() if v}
    out = []
    for key in sorted(names):
        name, _, market = key.partition("@")
        if market == BENAI_MARKET and enabled.get(key) is not False:
            out.append(name)
    return out


def cmd_doctor(args):
    problems = 0
    warns = 0

    def ok(msg, fix=""):
        print(f"ok    {msg}")

    def warn(msg, fix=""):
        nonlocal warns
        warns += 1
        print(f"warn  {msg}" + (f"\n      fix: {fix}" if fix else ""))

    def fail(msg, fix=""):
        nonlocal problems
        problems += 1
        print(f"FAIL  {msg}" + (f"\n      fix: {fix}" if fix else ""))

    v = sys.version_info
    (ok if v >= (3, 8) else fail)(f"python {v.major}.{v.minor}", "install Python 3.8 or newer")
    data, err = read_config_file()
    if err:
        fail(err, f"fix the JSON in {SETTINGS} or delete it to use the defaults")
    else:
        bad = [k for k, val in data.items() if k in DEFAULTS and not valid(k, val)]
        unknown = [k for k in data if k not in DEFAULTS]
        if bad:
            fail(f"bad values (defaults used instead): {', '.join(bad)}",
                 f"python3 {sq(SELF)} config <key> --unset   (see `config` for each key)")
        if unknown:
            warn(f"unknown settings ignored: {', '.join(unknown)}")
        if not bad:
            ok(f"settings: {SETTINGS if data else 'defaults (no config.json yet)'}")
    lim = limit()
    folders = {f: k_str(to_tokens(n)) for f, n in (cfg().get("folder_limits") or {}).items()}
    extra = "".join(f", {f}: {k}" for f, k in folders.items())
    src = " (FLOW_TOKENS)" if os.environ.get("FLOW_TOKENS") else ""
    (ok if lim >= 20_000 else warn)(
        f"token limit: {k_str(lim)}{src}{extra}",
        f"a limit this small hands off almost at once; set it in thousands: python3 {sq(SELF)} config token_limit 250")
    try:
        os.makedirs(STATE, exist_ok=True)
        probe = os.path.join(STATE, f".probe-{os.getpid()}")
        open(probe, "w").close()
        os.remove(probe)
        ok(f"state folder writable: {STATE}")
    except OSError as e:
        fail(f"state folder not writable: {e}", f"check permissions on {STATE}")
    hooks = stop_hooks()
    if not hooks:
        warn("no Stop hook runs flow.py hook-stop, so long chats won't hand off by themselves",
             "install the session-flow plugin, or add to the \"hooks\" in "
             f"{os.path.join(CONFIG, 'settings.json')}:\n"
             f'      "Stop": [{{"hooks": [{{"type": "command", "command": "python3 \\"{SELF}\\" hook-stop", "timeout": 10}}]}}]')
    elif len(hooks) > 1:
        warn("the Stop hook is installed more than once: " + "; ".join(hooks),
             "keep one (the plugin's, or one settings.json entry)")
    else:
        ok(f"Stop hook: {hooks[0]}")
    benai = benai_installed()
    overlap = [n for n in benai if n in BENAI_PORTED]
    if overlap:
        warn("benAI mods still installed, which session-flow now covers (two bars, offers or panes "
             "would show): " + ", ".join(f"{n} ({BENAI_PORTED[n]})" for n in overlap),
             "uninstall them with /plugin, or: " + "; ".join(f"claude plugin uninstall {n}@{BENAI_MARKET}" for n in overlap))
    elif benai:
        ok(f"benAI mods: only {', '.join(benai)} (not covered by session-flow)")
    o = opener()
    if o == "iterm":
        if not IS_MAC:
            fail("opener iterm needs macOS", f"python3 {sq(SELF)} config opener auto")
        elif not iterm_installed():
            warn("opener iterm, but iTerm2 is not in /Applications", f"python3 {sq(SELF)} config opener auto")
        else:
            ok("opener: iTerm2" + (f" (profile {cfg()['iterm_profile']})" if cfg()["iterm_profile"] else ""))
    elif o == "terminal":
        (ok if IS_MAC and shutil.which("osascript") else fail)(
            "opener: Terminal.app", f"python3 {sq(SELF)} config opener auto")
    elif o == "tmux":
        (ok if shutil.which("tmux") else fail)("opener: tmux", "install tmux, or: "
                                               f"python3 {sq(SELF)} config opener print")
    elif o == "launcher":
        ok(f"opener: launcher script {launcher()}")
    else:
        ok("opener: print (new sessions are shown as a command to run)")
    if cfg().get("launcher") and not launcher():
        warn(f"launcher {cfg()['launcher']} is not an executable file (ignored)")
    sep = cfg()["separation"]
    if sep.get("enabled"):
        missing = [p for p in sep.get("protected", []) if not os.path.isdir(os.path.expanduser(p))]
        if missing:
            warn(f"desktop-only folders not found: {', '.join(missing)}")
        ok(f"desktop-only folders on: {len(sep.get('protected', []))} folder(s) get manual steps only, never terminal tabs")
    else:
        ok("desktop-only folders off")
    for name, val in (("roots", cfg()["roots"]), ("project_folders", cfg()["project_folders"])):
        import glob
        gone = [r for r in val if not glob.glob(os.path.expanduser(r))]
        if gone:
            warn(f"{name} entries match nothing: {', '.join(gone)}")
    cwd = os.getcwd()
    top = git_root(cwd)
    if top:
        home = notes_home(cwd)
        notes_dir(home)
        r = subprocess.run(["git", "-C", home, "check-ignore", "-q", "--no-index", NOTES_DIR + "/"],
                           capture_output=True)
        if r.returncode == 0:
            ok(f"notes are gitignored in {top}")
        elif os.path.isdir(os.path.join(home, NOTES_DIR)):
            warn(f"{NOTES_DIR}/ in {home} is not gitignored", f"add '{NOTES_DIR}/' to {top}/.gitignore")
        else:
            ok(f"no notes yet in {top} (flow new gitignores them)")
    if IS_MAC:
        app = any(os.path.isdir(p) for p in ("/Applications/Claude.app",
                                             os.path.join(HOME, "Applications", "Claude.app")))
        print(f"info  Claude desktop app {'found' if app else 'not found'}"
              + (": there, flow.py shows manual steps and the band turns them into buttons" if app else ""))
    print(f"info  this chat: entrypoint {os.environ.get('CLAUDE_CODE_ENTRYPOINT') or 'none'}, "
          f"mode {mode(cwd)}, tab {current_tab() or 'unknown'}")
    with contextlib.suppress(Exception):
        context_report(cwd)
    if IS_WIN:
        warn("native Windows is untested: new sessions are printed as manual steps")
    print(f"\n{problems} problem(s), {warns} warning(s)")
    sys.exit(1 if problems else 0)


# ---------- tree --json ----------

def read_meta(path):
    """Front matter of a note as a dict, or None when it can't be read (never dies)."""
    try:
        with open(path) as f:
            text = f.read(4000)
    except (OSError, UnicodeDecodeError):
        return None
    m = re.match(r"---\r?\n(.*?)\r?\n---\r?\n", text, re.S)
    if not m:
        return None
    meta = {}
    for line in m.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    return meta


def trashed_ids():
    out = set()
    try:
        for day in os.scandir(TRASH):
            if not day.is_dir():
                continue
            for proj in os.scandir(day.path):
                if proj.is_dir():
                    for f in os.scandir(proj.path):
                        if f.name.endswith(".jsonl"):
                            out.add(f.name[:-6])
    except OSError:
        pass
    return out


def tree_node(d, label, trash, parent_type="", root_code=""):
    meta = read_meta(os.path.join(d, "NOTE.md"))
    if meta is None:
        return None
    # A note with no type of its own (made before types, or by hand) takes its parent's.
    ttype = task_type(meta.get("type", "")) or parent_type
    if not label:
        root_code = meta.get("code", "") if CODE_RE.match(meta.get("code", "")) else ""
    code = full_code(root_code, label)
    name = meta.get("job", "") or os.path.basename(d)
    kids = []
    try:
        entries = sorted((int(e.name.split("-", 1)[0]), e.name) for e in os.scandir(d)
                         if e.is_dir() and re.match(r"^\d+-", e.name))
    except OSError:
        entries = []
    if label and len(label.split(".")) >= MAX_DEPTH:
        entries = []  # the pane and the tree draw at most MAX_DEPTH levels below a job
    for num, sub in entries:
        k = tree_node(os.path.join(d, sub), f"{label}.{num}" if label else str(num), trash, ttype, root_code)
        if k:
            kids.append(k)
    status, sid = meta.get("status", ""), meta.get("session", "")
    if status == "done":
        verdict = "finished"
    elif sid and sid in trash:
        verdict = "deleted"
    elif status == "working" and sid and os.path.exists(os.path.join(MARKERS, sid)):
        verdict = "token-limit"
    elif status == "working":
        verdict = "running"
    elif status == "waiting":
        verdict = "waiting"
    else:
        verdict = "pending"
    sessions = [{"id": h, "iterm": "", "verdict": "handover"}
                for h in (x.strip() for x in meta.get("handovers", "").split(",")) if h and h != sid]
    if sid:
        sessions.append({"id": sid, "iterm": meta.get("iterm", ""), "verdict": verdict})
    # The pane's Start chat: the next subtask of a waiting note, when none is running.
    if any(k["status"] in ("working", "waiting") for k in kids):
        nxt = None
    else:
        nxt = next((k for k in kids if k["status"] != "done"), None)
    if status == "waiting" and nxt and nxt["status"] == "pending" and not nxt["sessions"]:
        nxt["startable"] = True
    return {
        "label": label, "name": name, "code": code, "title": chat_name(ttype, code, name),
        "type": ttype, "started": (meta.get("started", "") or "")[:10],
        "note": os.path.join(d, "NOTE.md"), "folder": meta.get("folder", ""),
        "status": status, "verdict": verdict,
        "model": dict(zip(("model", "effort", "how"), note_pick(meta)),
                      suggested=pick_text(*parse_suggested(meta.get("suggested", ""))[:2]),
                      why=parse_suggested(meta.get("suggested", ""))[2]),
        "waitingOn": sum(1 for k in kids if k["status"] != "done"),
        "sessions": sessions,
        "done": (status == "done") + sum(k["done"] for k in kids),
        "total": 1 + sum(k["total"] for k in kids),
        "children": kids,
        "startable": False,
    }


def cwd_project(cwd):
    """(project folder, label) for the one project a chat's folder belongs to.
    Under a config "project_folders" entry P: P/<name>/... -> P/<name>, labelled
    '<basename P>/<name>'; P itself -> P, labelled '<basename P>'. Anywhere else: the
    note_root folder (by default the git root, else the folder), labelled by its name."""
    cwd = expand(cwd)
    best = None
    for pf in cfg()["project_folders"]:
        base = expand(pf)
        if under(cwd, base) and (best is None or len(base) > len(best)):
            best = base
    if best:
        kind = os.path.basename(best.rstrip(os.sep)) or best
        rel = os.path.relpath(cwd, best)
        parts = [x for x in rel.split(os.sep) if x not in ("", ".")]
        if not parts:
            return best, kind
        return os.path.join(best, parts[0]), f"{kind}/{parts[0]}"
    root = notes_home(cwd)
    return root, os.path.basename(root.rstrip(os.sep)) or root


def build_tree(roots, labels=None):
    import glob
    trash = trashed_ids()
    projects, seen = [], set()
    roots = list(roots)
    for r in list(roots):
        if os.path.basename(r.rstrip("/")) == OLD_NOTES_DIR:  # old setting: also the new name
            roots.append(os.path.join(os.path.dirname(r.rstrip("/")), NOTES_DIR))
    for r in roots:
        for base in sorted(glob.glob(os.path.expanduser(r))):
            base = os.path.abspath(base)
            if os.path.basename(base) == OLD_NOTES_DIR:
                base = notes_dir(os.path.dirname(base))
            if base in seen or not os.path.isdir(base):
                continue
            seen.add(base)
            jobs = []
            try:
                names = sorted(e.name for e in os.scandir(base) if e.is_dir())
            except OSError:
                continue
            hidden = hidden_jobs(base)
            with contextlib.suppress(Exception, SystemExit):
                ensure_codes(base)
            for name in names:
                try:
                    node = tree_node(os.path.join(base, name), "", trash)
                except Exception:
                    node = None
                if node:
                    node["hidden"] = name in hidden
                    jobs.append(node)
            proj = os.path.dirname(base)
            name = (labels or {}).get(proj) or os.path.basename(proj)
            projects.append({"name": name, "path": proj, "jobs": jobs})
    return {"generatedAt": dt.datetime.now().isoformat(timespec="seconds"), "projects": projects}


HIDDEN_FILE = ".hidden"


def hidden_jobs(base):
    """Job folder names hidden from the pane in one .session-flow-note folder."""
    try:
        with open(os.path.join(base, HIDDEN_FILE)) as f:
            v = json.load(f)
        return {x for x in v if isinstance(x, str)} if isinstance(v, list) else set()
    except (OSError, ValueError):
        return set()


def cmd_hide(args, hide=True):
    """hide/unhide <job note>: the pane's Remove section, and showing it again."""
    if not args:
        die(f"usage: {'hide' if hide else 'unhide'} <job note>", 64)
    note = os.path.abspath(expand(args[0]))
    job = os.path.dirname(note) if note.endswith("NOTE.md") else note
    base = os.path.dirname(job)
    if os.path.basename(base) not in (NOTES_DIR, OLD_NOTES_DIR) or not os.path.isfile(os.path.join(job, "NOTE.md")):
        die(f"not a job's root note: {args[0]}", 2)
    name = os.path.basename(job)
    with notes_lock(base):
        cur = hidden_jobs(base)
        new = (cur | {name}) if hide else (cur - {name})
        if new != cur:
            write_atomic(os.path.join(base, HIDDEN_FILE), json.dumps(sorted(new), indent=1) + "\n")
    log(f"{'hide' if hide else 'unhide'} {job}")
    print(f"{'HIDDEN' if hide else 'SHOWN'}: {name} (notes and chats are kept)")


def cmd_tree(args):
    import glob
    args, cwd = list(args), None
    if "--cwd" in args:
        i = args.index("--cwd")
        cwd = args[i + 1] if i + 1 < len(args) else ""
        del args[i:i + 2]
    roots = [a for a in args if not a.startswith("--")]
    if cwd is not None and not cwd:
        print("--cwd needs a folder", file=sys.stderr)
        sys.exit(64)
    if cwd is None and not roots and not cfg()["roots"]:
        cwd = os.getcwd()
    if cwd is not None:
        proj, label = cwd_project(cwd)
        # glob.escape: a folder name with [ or * must not act as a pattern.
        data = build_tree([glob.escape(notes_dir(proj))], {proj: label})
    else:
        data = build_tree(roots or cfg()["roots"])
    print(json.dumps(data, indent=1 if "--pretty" in args else None))


COMMANDS = {
    "new": cmd_new, "claim": cmd_claim, "add": cmd_add, "split": cmd_split,
    "finish": cmd_finish, "model": cmd_model, "relay": cmd_relay, "meter": cmd_meter, "log": cmd_log, "handoff": cmd_handoff, "write": cmd_write, "retire": cmd_retire, "goto": cmd_goto,
    "open-step": cmd_open_step, "start": cmd_start,
    "status": cmd_status, "tree": cmd_tree,
    "hide": cmd_hide, "unhide": lambda a: cmd_hide(a, hide=False), "config": cmd_config,
    "apply-userconfig": cmd_apply_userconfig, "doctor": cmd_doctor,
    "index": lambda a: write_index(os.path.abspath(a[0] if a else os.getcwd())),
    "hook-stop": lambda a: safe_hook(),
    "hook-title": lambda a: safe_title_hook(),
    "tokens": lambda a: print(context_tokens(a[0])) if a else die("usage: tokens <transcript>", 2),
    "reap": lambda a: reap(),
    "_exit-tab": lambda a: exit_tab(a[0], a[1]),
    "_reap-wait": lambda a: reap_wait(a[0]),
}


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(__doc__)
        sys.exit(64)
    COMMANDS[sys.argv[1]](sys.argv[2:])


if __name__ == "__main__":
    main()
