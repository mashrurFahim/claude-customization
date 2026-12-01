#!/usr/bin/env python3
"""session-flow: one job per session, subtasks one at a time, notes roll up to the root.

Every "what runs next" decision is made here, never by Claude, so the order is always the same.

  flow.py new <project-root> <job name> [--task TEXT]
        Start a job: <project>/session-flow-note/<job>/NOTE.md. Prints the note path.
  flow.py claim <note>
        The running session takes this note (records its session id and iTerm tab).
  flow.py add <note> <subtask name> [--task TEXT]
        Add the next subtask (a child note, status pending) under <note>. Prints its path.
  flow.py split <note>
        <note> waits; its first unfinished subtask starts in a new session.
  flow.py finish <note>
        <note> is done (refused while a subtask is open, or with no Result). Its Result rolls
        up into the parent. Then the next subtask starts, or the parent wakes to roll up,
        or the job is complete. Then this session is retired.
  flow.py relay <note>
        Token limit: a fresh session takes over the same note (refused while a subtask is
        open, or with no Handoff). Then this session is retired.
  flow.py retire [<session-id>]
        Exit the session, then move its chat to the trash (kept 7 days).
  flow.py status <note | project-root>
        Show the tree with each note's status.
  flow.py tree --json [<root> ...] [--cwd <dir>]
        Print every job under the roots (session-flow-note folders, globs allowed; default
        ROOTS) as JSON, with a verdict per note and per session. For the Chat Inventory mod.
        --cwd <dir> shows only the one project <dir> belongs to (see cwd_project).
  flow.py index <project-root>
        Rewrite session-flow-note/INDEX.md.
  flow.py hook-stop
        Stop hook: at the token limit, makes the session hand off (once).
  flow.py tokens <transcript.jsonl>
        Print the context size of a chat.
  flow.py reap
        Move every retired chat whose process has ended to the trash; empty old trash.

Environment: FLOW_DRY=1 prints actions instead of opening, waking or retiring sessions.
FLOW_MANUAL=1 prints manual steps (as in the desktop app). FLOW_TOKENS overrides the limit.
"""
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid

HOME = os.path.expanduser("~")
CONFIG = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(HOME, ".claude")
STATE = os.path.join(CONFIG, "session-flow")
TRASH = os.path.join(STATE, "trash")
PROMPTS = os.path.join(STATE, "prompts")
REAP_QUEUE = os.path.join(STATE, "retire.tsv")
MARKERS = os.path.join(STATE, "warned")
PENDING = os.path.join(STATE, "pending")
SETTINGS = os.path.join(STATE, "config.json")
LAUNCHER = os.path.join(HOME, ".claude-shared", "hooks", "iterm-claude.sh")
NOTES_DIR = "session-flow-note"
TRASH_DAYS = 7
DEFAULT_LIMIT = 250_000
PROFILE = os.environ.get("ITERM_CLAUDE_PROFILE", "Claude Handoff")
SELF = os.path.abspath(__file__)

DRY = os.environ.get("FLOW_DRY") == "1"
FIELDS = ["job", "status", "session", "handovers", "iterm", "folder", "started", "updated"]
SECTIONS = ["Task", "Gist in", "Work", "Result", "Gist out", "Children's results", "Handoff"]


def die(msg, code=1):
    print(f"flow: {msg}", file=sys.stderr)
    sys.exit(code)


def now():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M")


def slug(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:50].strip("-") or "job"


# ---------- notes ----------

class Note:
    def __init__(self, path):
        path = os.path.abspath(path)
        if os.path.isdir(path):
            path = os.path.join(path, "NOTE.md")
        if not os.path.isfile(path):
            die(f"no note at {path}", 2)
        self.path = path
        self.dir = os.path.dirname(path)
        text = open(path).read()
        m = re.match(r"---\n(.*?)\n---\n(.*)", text, re.S)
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
        keys = FIELDS + [k for k in self.meta if k not in FIELDS]
        head = "\n".join(f"{k}: {self.meta.get(k, '')}" for k in keys)
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            f.write(f"---\n{head}\n---\n{self.body}")
        os.replace(tmp, self.path)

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


def new_note_text(job, folder, task="", status="pending"):
    meta = {"job": job, "status": status, "session": "", "handovers": "", "iterm": "", "folder": folder,
            "started": now(), "updated": now()}
    head = "\n".join(f"{k}: {meta[k]}" for k in FIELDS)
    hints = {
        "Task": task.strip() or "<!-- What this session must do, and when it is done. -->",
        "Gist in": "<!-- Filled in by flow.py: what the step before this one left for it. -->",
        "Work": "<!-- Short log while working: what was done, decisions, files. -->",
        "Result": "<!-- Required before finish: what was delivered, where it is, how to use it. -->",
        "Gist out": "<!-- What the next step needs from this one, in a few lines. -->",
        "Children's results": "<!-- Filled in by flow.py as each subtask finishes. -->",
        "Handoff": "<!-- Only at the token limit: where the work stands and what to do next. -->",
    }
    body = f"# {job}\n\n" + "".join(f"## {s}\n{hints[s]}\n\n" for s in SECTIONS)
    return f"---\n{head}\n---\n{body}"


def find_note_for_session(cwd, sid):
    if not sid:
        return None
    root = project_root(cwd)
    base = os.path.join(root, NOTES_DIR)
    if not os.path.isdir(base):
        return None
    for d, _, files in os.walk(base):
        if "NOTE.md" in files:
            p = os.path.join(d, "NOTE.md")
            try:
                with open(p) as f:
                    head = f.read(600)
            except OSError:
                continue
            if re.search(rf"^session: {re.escape(sid)}$", head, re.M):
                return Note(p)
    return None


def project_root(cwd):
    try:
        r = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"],
                           capture_output=True, text=True, timeout=5)
        if r.returncode == 0 and r.stdout.strip():
            return r.stdout.strip()
    except Exception:
        pass
    return cwd


def ensure_gitignored(project):
    """Notes are local to this machine: add session-flow-note/ to the repo's .gitignore.
    Only inside a git work tree; does nothing when a rule (any .gitignore, global
    excludes or .git/info/exclude) already ignores the folder."""
    try:
        r = subprocess.run(["git", "-C", project, "rev-parse", "--show-toplevel"],
                           capture_output=True, text=True, timeout=5)
        if r.returncode != 0 or not r.stdout.strip():
            return
        top = r.stdout.strip()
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
    base = os.path.join(project, NOTES_DIR)
    if not os.path.isdir(base):
        return
    open_jobs, done_jobs = [], []
    for d in sorted(os.listdir(base)):
        p = os.path.join(base, d, "NOTE.md")
        if not os.path.isfile(p):
            continue
        n = Note(p)
        working = [x for x in walk(n) if x["status"] in ("working", "waiting")]
        where = working[-1] if working else n
        line = f"- **{n.name}** ({n['started'][:10]}): [{d}/NOTE.md]({d}/NOTE.md)"
        if n["status"] == "done":
            done_jobs.append(line + f", done {n['updated'][:10]}")
        else:
            pos = where.label() or "root"
            open_jobs.append(line + f", now at {pos} {where.name} ({where['status']})")
    text = ("# Session flow\n\nOne line per job. Open a job's NOTE.md for everything about it.\n\n"
            "## Open\n" + ("\n".join(open_jobs) or "Nothing open.") +
            "\n\n## Done\n" + ("\n".join(done_jobs) or "Nothing yet.") + "\n")
    with open(os.path.join(base, "INDEX.md"), "w") as f:
        f.write(text)


def walk(n):
    yield n
    for c in n.children():
        yield from walk(c)


def tree(n, depth=0):
    mark = {"done": "x", "working": ">", "waiting": "~", "pending": " "}.get(n["status"], "?")
    lab = n.label()
    print(f"{'  ' * depth}[{mark}] {lab + ' ' if lab else ''}{n.name} ({n['status']})")
    for c in n.children():
        tree(c, depth + 1)


# ---------- sessions: open, wake, retire ----------

def mode():
    if os.environ.get("FLOW_MANUAL") == "1":
        return "manual"
    if os.environ.get("CLAUDE_CODE_ENTRYPOINT") == "cli" and os.path.isfile(LAUNCHER):
        return "terminal"
    return "manual"


def start_prompt(note, why):
    lines = {
        "start": "Start this subtask.",
        "wake": "All your subtasks are done and their results are in your note under "
                "\"Children's results\". Roll them up and finish.",
        "relay": "The previous session hit the token limit. Continue from the Handoff section.",
    }
    return (f"Run the session-flow skill. Your note: {note.path}\n{lines[why]}")


def open_session(note, why, parent_sid=""):
    """Start a new session on <note>. Returns True when it was opened automatically."""
    prompt = start_prompt(note, why)
    folder = note["folder"] or note.project()
    title = f"[{note.root().name[:24]}] {note.label() or 'root'} {note.name[:30]}"
    if DRY:
        print(f"DRY open ({why}): {note.path}")
        return True
    if mode() == "terminal":
        os.makedirs(PROMPTS, exist_ok=True)
        sid = str(uuid.uuid4())
        pf = os.path.join(PROMPTS, f"{sid}.md")
        with open(pf, "w") as f:
            f.write(prompt + "\n")
        r = subprocess.run([LAUNCHER, "open", folder, pf, sid, parent_sid, title],
                           capture_output=True, text=True)
        if r.returncode == 0:
            note.set(session=sid, iterm=r.stdout.strip().splitlines()[-1] if r.stdout.strip() else "")
            note.save()
            print(f"OPENED {note.label() or 'root'} {note.name} in a new iTerm tab ({sid})")
            return True
        print(f"flow: launcher failed ({r.returncode}): {r.stderr.strip()}", file=sys.stderr)
    offer({"kind": "start", "title": f"{note.label() or 'root'} {note.name}", "folder": folder,
           "prompt": prompt, "note": note.path})
    print("MANUAL STEP for the user: start a new Claude chat in\n"
          f"  {folder}\nand send this as the first message:\n  {prompt.replace(chr(10), ' ')}\n"
          "(The session-flow band above the prompt has a button for this.)")
    return False


def offer(step):
    """Leave a step for the session-flow-buttons mod: a band with a button for it in this chat."""
    me = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    if DRY or not me:
        return
    os.makedirs(PENDING, exist_ok=True)
    p = os.path.join(PENDING, f"{me}.json")
    try:
        data = json.load(open(p))
    except Exception:
        data = {"steps": []}
    step = dict(step, id=f"{step['kind']}-{len(data['steps']) + 1}", at=now())
    data["steps"].append(step)
    with open(p + ".tmp", "w") as f:
        json.dump(data, f, indent=1)
    os.replace(p + ".tmp", p)


def osa(script, *args):
    r = subprocess.run(["osascript", "-", *args], input=script, capture_output=True, text=True)
    return r.stdout.strip()


WRITE_TEXT = '''on run argv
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
end run'''

CLOSE_TAB = '''on run argv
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
end run'''

NEW_TAB = '''on run argv
  set cmd to item 1 of argv
  set prof to item 2 of argv
  tell application "iTerm2"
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
    tell s to write text cmd
    return id of s
  end tell
end run'''


def sq(s):
    return "'" + s.replace("'", "'\\''") + "'"


def wake(parent):
    prompt = start_prompt(parent, "wake")
    if DRY:
        print(f"DRY wake: {parent.path}")
        return
    if mode() == "terminal":
        if parent["iterm"] and parent["session"] and pid_of(parent["session"]):
            if osa(WRITE_TEXT, parent["iterm"], prompt.replace("\n", " ")) == "ok":
                print(f"WOKE {parent.label() or 'root'} {parent.name} in its iTerm tab")
                return
        if parent["session"]:
            folder = parent["folder"] or parent.project()
            os.makedirs(PROMPTS, exist_ok=True)
            pf = os.path.join(PROMPTS, f"wake-{parent['session']}.md")
            with open(pf, "w") as f:
                f.write(prompt + "\n")
            cmd = f"cd {sq(folder)} && claude --resume {parent['session']} \"$(cat {sq(pf)})\""
            tab = osa(NEW_TAB, cmd, PROFILE)
            if tab:
                parent.set(iterm=tab)
                parent.save()
                print(f"WOKE {parent.label() or 'root'} {parent.name} (resumed in a new iTerm tab)")
                return
    offer({"kind": "wake", "title": f"{parent.label() or 'root'} {parent.name}",
           "session": parent["session"], "folder": parent["folder"] or parent.project(),
           "prompt": prompt, "note": parent.path})
    print("MANUAL STEP for the user: go back to the chat for "
          f"\"{parent.name}\" and send:\n  {prompt.replace(chr(10), ' ')}\n"
          "(The session-flow band above the prompt wakes it for you, or has a button for it.)")


def pid_of(sid):
    d = os.path.join(CONFIG, "sessions")
    if not os.path.isdir(d):
        return None
    for f in os.listdir(d):
        if not f.endswith(".json"):
            continue
        try:
            data = json.load(open(os.path.join(d, f)))
        except Exception:
            continue
        if data.get("sessionId") == sid:
            pid = data.get("pid") or int(f[:-5])
            try:
                os.kill(pid, 0)
                return pid
            except OSError:
                return None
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


def retire(sid, iterm="", auto_exit=False):
    """Retire a session. A finished chat is left open: the user types /exit (terminal) or deletes
    it (desktop), and its history goes to the trash once its process ends. With auto_exit (relay,
    or the user asked to delete a chat), the terminal tab gets /exit typed into it and is closed."""
    if not re.fullmatch(r"[0-9a-f-]{36}", sid or ""):
        die(f"bad session id: {sid!r}", 2)
    term = mode() == "terminal"
    if DRY:
        print(f"DRY retire: {sid}")
        if not (term and iterm and auto_exit):
            print(retire_step(term))
        return
    os.makedirs(STATE, exist_ok=True)
    with open(REAP_QUEUE, "a") as f:
        f.write(f"{sid}\t{iterm}\t{now()}\n")
    if term and iterm and auto_exit:
        # Detached: let this turn end, type /exit into the tab, wait for the process, close the tab.
        subprocess.Popen([sys.executable, SELF, "_exit-tab", sid, iterm],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True)
        print("RETIRING: this chat exits in a few seconds; its history goes to the trash (kept "
              f"{TRASH_DAYS} days).")
    else:
        # Detached: wait until the user ends this chat, then move it to the trash.
        subprocess.Popen([sys.executable, SELF, "_reap-wait", sid],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True)
        if not term:
            offer({"kind": "delete", "title": "this chat"})
        print(retire_step(term))


def retire_step(term):
    if term:
        return ("MANUAL STEP for the user: this chat's work is saved in its note. Type /exit to "
                f"close this chat; its history then goes to the trash (kept {TRASH_DAYS} days).")
    return ("MANUAL STEP for the user: this chat's work is saved in its note. "
            "You can delete this chat now.")


def exit_tab(sid, iterm):
    time.sleep(6)
    pid = pid_of(sid)
    if pid:
        osa(WRITE_TEXT, iterm, "/exit")
        for _ in range(60):
            if not pid_of(sid):
                break
            time.sleep(1)
    if not pid_of(sid):
        time.sleep(1)
        osa(CLOSE_TAB, iterm)
    reap()


def reap_wait(sid):
    for _ in range(3600):
        if not pid_of(sid):
            break
        time.sleep(2)
    reap()


def reap():
    if os.path.isfile(REAP_QUEUE):
        keep = []
        for line in open(REAP_QUEUE):
            parts = line.rstrip("\n").split("\t")
            if not parts or not parts[0]:
                continue
            sid = parts[0]
            if pid_of(sid):
                keep.append(line)
                continue
            src = find_chat(sid)
            if src:
                dest = os.path.join(TRASH, dt.date.today().isoformat(), os.path.basename(os.path.dirname(src)))
                os.makedirs(dest, exist_ok=True)
                shutil.move(src, os.path.join(dest, os.path.basename(src)))
                side = src[:-6]  # the chat's own folder, if any
                if os.path.isdir(side):
                    shutil.move(side, os.path.join(dest, os.path.basename(side)))
                log(f"trashed {sid} from {os.path.basename(os.path.dirname(src))}")
        with open(REAP_QUEUE + ".tmp", "w") as f:
            f.writelines(keep)
        os.replace(REAP_QUEUE + ".tmp", REAP_QUEUE)
    # Empty trash older than TRASH_DAYS.
    if os.path.isdir(TRASH):
        cutoff = dt.date.today() - dt.timedelta(days=TRASH_DAYS)
        for d in os.listdir(TRASH):
            try:
                if dt.date.fromisoformat(d) < cutoff:
                    shutil.rmtree(os.path.join(TRASH, d))
                    log(f"emptied trash {d}")
            except ValueError:
                pass


def log(msg):
    os.makedirs(STATE, exist_ok=True)
    with open(os.path.join(STATE, "flow.log"), "a") as f:
        f.write(f"{now()} {msg}\n")


# ---------- tokens ----------

def limit(cwd=""):
    """FLOW_TOKENS, else a folder_limits entry for cwd (or a folder above it), else token_limit."""
    if os.environ.get("FLOW_TOKENS"):
        return int(os.environ["FLOW_TOKENS"])
    try:
        cfg = json.load(open(SETTINGS))
    except Exception:
        return DEFAULT_LIMIT
    best = ""
    for folder in (cfg.get("folder_limits") or {}):
        f = os.path.expanduser(folder).rstrip("/")
        if cwd == f or cwd.startswith(f + "/"):
            best = folder if len(folder) > len(best) else best
    if best:
        return int(cfg["folder_limits"][best])
    return int(cfg.get("token_limit", DEFAULT_LIMIT))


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
        return  # finished: it is being retired, nothing to hand off
    os.makedirs(MARKERS, exist_ok=True)
    open(marker, "w").close()
    k = f"{tokens // 1000}K"
    if note:
        reason = (f"session-flow: this chat is at {k} tokens (limit {lim // 1000}K). Hand off now, "
                  f"as the session-flow skill says under 'Token limit': write the Handoff section "
                  f"of {note.path}, then run: python3 {SELF} relay \"{note.path}\"")
    else:
        reason = (f"session-flow: this chat is at {k} tokens (limit {lim // 1000}K) and is not in a "
                  f"session-flow job. Follow the session-flow skill's 'Token limit' step for a chat "
                  f"with no note: start a job for it, write its Handoff, then relay.")
    print(json.dumps({"decision": "block", "reason": reason}))


# ---------- commands ----------

def cmd_new(args):
    if len(args) < 2:
        die("usage: new <project-root> <job name> [--task TEXT]", 2)
    project, job = os.path.abspath(args[0]), args[1]
    task = args[args.index("--task") + 1] if "--task" in args else ""
    if not os.path.isdir(project):
        die(f"no such folder: {project}", 2)
    base = os.path.join(project, NOTES_DIR)
    os.makedirs(base, exist_ok=True)
    ensure_gitignored(project)
    d, i = os.path.join(base, slug(job)), 2
    while os.path.exists(d):
        d = os.path.join(base, f"{slug(job)}-{i}")
        i += 1
    os.makedirs(d)
    p = os.path.join(d, "NOTE.md")
    with open(p, "w") as f:
        f.write(new_note_text(job, project, task, status="working"))
    n = Note(p)
    claim(n)
    write_index(project)
    print(p)


def claim(n):
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    it = os.environ.get("ITERM_SESSION_ID", "")
    it = it.split(":", 1)[1] if ":" in it else it
    kw = {"session": sid} if sid else {}
    if it:
        kw["iterm"] = it
    if n["status"] in ("pending", ""):
        kw["status"] = "working"
    n.set(**kw)
    n.save()


def cmd_claim(args):
    n = Note(args[0])
    if n["status"] == "done":
        die("this note is already done: nothing to do", 1)
    claim(n)
    write_index(n.project())
    print(f"CLAIMED {n.label() or 'root'} {n.name} ({n['status']})")
    if n["status"] == "waiting":
        oc = n.open_children()
        if oc:
            print(f"Waiting on subtasks: {', '.join((c.label() + ' ' + c.name) for c in oc)}")


def cmd_add(args):
    if len(args) < 2:
        die("usage: add <note> <subtask name> [--task TEXT]", 2)
    n, name = Note(args[0]), args[1]
    task = args[args.index("--task") + 1] if "--task" in args else ""
    if n["status"] == "done":
        die("that note is done; add the subtask to its parent instead", 1)
    nums = [int(os.path.basename(c.dir).split("-", 1)[0]) for c in n.children()]
    num = (max(nums) + 1) if nums else 1
    d = os.path.join(n.dir, f"{num}-{slug(name)}")
    os.makedirs(d)
    p = os.path.join(d, "NOTE.md")
    with open(p, "w") as f:
        f.write(new_note_text(name, n["folder"] or n.project(), task))
    n.set()
    n.save()
    print(p)


def cmd_split(args):
    n = Note(args[0])
    nxt = next((c for c in n.children() if c["status"] != "done"), None)
    if not nxt:
        die("no open subtasks: add one first with: flow.py add <note> <name>", 1)
    if any(c["status"] in ("working", "waiting") for c in n.children()):
        die("a subtask is already running; only one runs at a time", 1)
    n.set(status="waiting")
    n.save()
    write_index(n.project())
    open_session(nxt, "start", n["session"])
    print(f"WAITING: {n.label() or 'root'} {n.name} now waits for its subtasks. "
          "Stop here and wait; you will be woken when they are done.")


def cmd_finish(args):
    n = Note(args[0])
    no_retire = "--no-retire" in args
    if n["status"] == "done":
        die("already done", 1)
    oc = n.open_children()
    if oc:
        die("refused: these subtasks are not done yet: "
            + ", ".join(f"{c.label()} {c.name} ({c['status']})" for c in oc), 1)
    if not n.section("Result"):
        die("refused: write the Result section of the note first", 1)
    n.set(status="done")
    n.save()
    me = n["session"]
    p = n.parent()
    if p is None:
        write_index(n.project())
        print(f"JOB COMPLETE: {n.name}. The whole job is in {n.path}")
    else:
        lab = n.label()
        roll = f"### {lab} {n.name}\n{n.section('Result')}"
        p.append("Children's results", roll)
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
        else:
            wake(p)
    if not no_retire and me and me == os.environ.get("CLAUDE_CODE_SESSION_ID"):
        retire(me, n["iterm"])


def cmd_relay(args):
    n = Note(args[0])
    no_retire = "--no-retire" in args
    if n["status"] == "done":
        die("this note is done: nothing to relay", 1)
    if n.open_children():
        die("refused: this session has open subtasks (live branches); it stays", 1)
    if not n.section("Handoff"):
        die("refused: write the Handoff section of the note first", 1)
    old, old_tab = n["session"], n["iterm"]
    kw = {"status": "working"}
    if old:
        prev = [x for x in n["handovers"].split(",") if x.strip()]
        if old not in prev:
            kw["handovers"] = ",".join(prev + [old])
    n.set(**kw)
    n.save()
    if old:
        log(f"relay {n.label() or 'root'} {n.name}: handed over from {old}")
    p = n.parent()
    open_session(n, "relay", p["session"] if p else old)
    write_index(n.project())
    if not no_retire and old and old == os.environ.get("CLAUDE_CODE_SESSION_ID"):
        retire(old, old_tab, auto_exit=True)


def cmd_retire(args):
    sid = args[0] if args else os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    it = os.environ.get("ITERM_SESSION_ID", "")
    it = it.split(":", 1)[1] if ":" in it else it
    retire(sid, it if sid == os.environ.get("CLAUDE_CODE_SESSION_ID") else "", auto_exit=True)


def cmd_status(args):
    p = os.path.abspath(args[0] if args else os.getcwd())
    if os.path.isfile(p) or os.path.isfile(os.path.join(p, "NOTE.md")):
        tree(Note(p).root())
        return
    base = os.path.join(p, NOTES_DIR)
    if not os.path.isdir(base):
        print("no session-flow jobs here")
        return
    for d in sorted(os.listdir(base)):
        q = os.path.join(base, d, "NOTE.md")
        if os.path.isfile(q):
            tree(Note(q))


# ---------- tree --json ----------

# Folders searched by `tree --json` with no roots given. Globs allowed; more roots are added here.
ROOTS = [
    "~/Work/Claude/Personal/session-flow-note",
    "~/Work/Claude/Personal/*/session-flow-note",
]


def read_meta(path):
    """Front matter of a note as a dict, or None when it can't be read (never dies)."""
    try:
        with open(path) as f:
            text = f.read(4000)
    except (OSError, UnicodeDecodeError):
        return None
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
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


def tree_node(d, label, trash):
    meta = read_meta(os.path.join(d, "NOTE.md"))
    if meta is None:
        return None
    kids = []
    try:
        entries = sorted((int(e.name.split("-", 1)[0]), e.name) for e in os.scandir(d)
                         if e.is_dir() and re.match(r"^\d+-", e.name))
    except OSError:
        entries = []
    for num, name in entries:
        k = tree_node(os.path.join(d, name), f"{label}.{num}" if label else str(num), trash)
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
    return {
        "label": label, "name": meta.get("job", "") or os.path.basename(d),
        "note": os.path.join(d, "NOTE.md"), "folder": meta.get("folder", ""),
        "status": status, "verdict": verdict,
        "waitingOn": sum(1 for k in kids if k["status"] != "done"),
        "sessions": sessions,
        "done": (status == "done") + sum(k["done"] for k in kids),
        "total": 1 + sum(k["total"] for k in kids),
        "children": kids,
    }


# Base of the Personal/Company projects folders (FLOW_WORK_BASE overrides it for tests).
WORK_BASE = os.path.expanduser(os.environ.get("FLOW_WORK_BASE") or "~/Work/Claude")
WORK_KINDS = ("Personal", "Company")


def cwd_project(cwd):
    """(project folder, label) for the one project a chat's folder belongs to.
    <base>/<Kind>/<name>/... -> <name> folder, 'Kind/name'; <base>/<Kind> itself -> 'Kind';
    anywhere else -> the git root (or the folder itself), labelled by its folder name."""
    cwd = os.path.realpath(os.path.abspath(os.path.expanduser(cwd)))
    base = os.path.realpath(WORK_BASE)
    rel = os.path.relpath(cwd, base)
    parts = [] if rel.startswith("..") else [x for x in rel.split(os.sep) if x not in ("", ".")]
    if parts and parts[0] in WORK_KINDS:
        if len(parts) == 1:
            return os.path.join(base, parts[0]), parts[0]
        return os.path.join(base, parts[0], parts[1]), f"{parts[0]}/{parts[1]}"
    root = project_root(cwd)
    return root, os.path.basename(root.rstrip(os.sep)) or root


def build_tree(roots, labels=None):
    import glob
    trash = trashed_ids()
    projects, seen = [], set()
    for r in roots:
        for base in sorted(glob.glob(os.path.expanduser(r))):
            base = os.path.abspath(base)
            if base in seen or not os.path.isdir(base):
                continue
            seen.add(base)
            jobs = []
            try:
                names = sorted(e.name for e in os.scandir(base) if e.is_dir())
            except OSError:
                continue
            for name in names:
                try:
                    node = tree_node(os.path.join(base, name), "", trash)
                except Exception:
                    node = None
                if node:
                    jobs.append(node)
            proj = os.path.dirname(base)
            name = (labels or {}).get(proj) or os.path.basename(proj)
            projects.append({"name": name, "path": proj, "jobs": jobs})
    return {"generatedAt": dt.datetime.now().isoformat(timespec="seconds"), "projects": projects}


def cmd_tree(args):
    import glob
    args, cwd = list(args), None
    if "--cwd" in args:
        i = args.index("--cwd")
        cwd = args[i + 1] if i + 1 < len(args) else ""
        del args[i:i + 2]
    if cwd is not None:
        if not cwd:
            print("--cwd needs a folder", file=sys.stderr)
            sys.exit(64)
        proj, label = cwd_project(cwd)
        # glob.escape: a folder name with [ or * must not act as a pattern.
        data = build_tree([glob.escape(os.path.join(proj, NOTES_DIR))], {proj: label})
    else:
        data = build_tree([a for a in args if not a.startswith("--")] or ROOTS)
    print(json.dumps(data, indent=1 if "--pretty" in args else None))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(64)
    c, a = sys.argv[1], sys.argv[2:]
    if c == "new":
        cmd_new(a)
    elif c == "claim":
        cmd_claim(a)
    elif c == "add":
        cmd_add(a)
    elif c == "split":
        cmd_split(a)
    elif c == "finish":
        cmd_finish(a)
    elif c == "relay":
        cmd_relay(a)
    elif c == "retire":
        cmd_retire(a)
    elif c == "status":
        cmd_status(a)
    elif c == "tree":
        cmd_tree(a)
    elif c == "index":
        write_index(os.path.abspath(a[0]))
    elif c == "hook-stop":
        hook_stop()
    elif c == "tokens":
        print(context_tokens(a[0]))
    elif c == "reap":
        reap()
    elif c == "_exit-tab":
        exit_tab(a[0], a[1])
    elif c == "_reap-wait":
        reap_wait(a[0])
    else:
        print(__doc__)
        sys.exit(64)


if __name__ == "__main__":
    main()
