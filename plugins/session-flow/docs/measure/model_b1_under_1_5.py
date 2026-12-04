"""Replay B1's transcripts under the 1.5.0 rules (subtask B2|2) and compare weighted totals.
Rules modelled:
 1 auto roll-up: the root chat's wake turns ("All your subtasks are done") disappear;
   user turns in the root stay at their real cost (conservative). One Sonnet roll-up chat is
   added per job as an upper bound (the default auto roll-up needs none).
 4 limit 150K: in any chat, when context passes 150K the chat relays: from then on its
   context is lowered by (C - 50K), and the relay pays a fresh 50K 1-hour cache write.
 5 lean SKILL.md: every request after the first carries (old - new) skill tokens less.
"""
import json, os, sys, glob
sys.path.insert(0, os.path.dirname(sys.argv[0]))
W = {"input": 1.0, "cache_write": 1.25, "cache_read": 0.1, "output": 5.0}
CONFIG = os.path.expanduser("~/.claude")
OLD_SKILL, NEW_SKILL = int(sys.argv[1]), int(sys.argv[2])  # bytes
SKILL_CUT = (OLD_SKILL - NEW_SKILL) // 4                       # tokens, ~4 bytes per token
ROOT = sys.argv[3]
CHATS = sys.argv[4:]

def find(sid):
    return glob.glob(os.path.join(CONFIG, "projects", "*", f"{sid}.jsonl"))[0]

def factor(m):
    m = (m or "").lower(); return 0.5 if "sonnet" in m else 0.025 if "haiku" in m else 1.0

START = os.environ.get("ROOT_FROM", "")

def tools_by_msg(path):
    t = {}
    for line in open(path, encoding="utf-8", errors="replace"):
        if '"tool_use"' not in line and '"text"' not in line:
            continue
        try: d = json.loads(line)
        except ValueError: continue
        m = d.get("message") or {}
        if d.get("type") != "assistant" or not m.get("id"): continue
        for b in m.get("content") or []:
            if isinstance(b, dict) and b.get("type") == "tool_use":
                t.setdefault(m["id"], set()).add(b.get("name", ""))
            elif isinstance(b, dict) and b.get("type") == "text" and b.get("text", "").strip():
                t.setdefault(m["id"], set()).add("text")
    return t

def requests(path, root=False):
    seen, out, turn = set(), [], "user"
    tools = tools_by_msg(path)
    for line in open(path, encoding="utf-8", errors="replace"):
        try: d = json.loads(line)
        except ValueError: continue
        if d.get("isSidechain"): continue
        if d.get("type") == "user":
            c = (d.get("message") or {}).get("content")
            txt = c if isinstance(c, str) else " ".join(b.get("text", "") for b in c or [] if isinstance(b, dict) and b.get("type") == "text")
            if txt.strip() and not d.get("isMeta"):
                turn = "wake" if "All your subtasks are done" in txt else ("user" if "<command" not in txt[:20] else turn)
            continue
        m = d.get("message") or {}; u = m.get("usage")
        if not u: continue
        k = m.get("id") or d.get("uuid")
        if k in seen: continue
        seen.add(k)
        if root and START and d.get("timestamp", "") < START:
            continue
        cc = u.get("cache_creation") or {}
        names = tools.get(k, set())
        out.append(dict(plan_only=bool(names) and names <= {"mcp__helper-desk__plan"}, turn=turn, model=m.get("model"), input=u.get("input_tokens", 0),
                        write=u.get("cache_creation_input_tokens", 0), w1h=cc.get("ephemeral_1h_input_tokens", 0),
                        read=u.get("cache_read_input_tokens", 0), output=u.get("output_tokens", 0)))
    return out

def weigh(r):
    w = r["input"] + r["write"] * 1.25 + r["w1h"] * 0.75 + r["read"] * 0.1 + r["output"] * 5
    return w * factor(r["model"])

NO_PLAN = os.environ.get("NO_PLAN") == "1"

def new_weight(reqs, is_root):
    total, offset, relays, dropped = 0.0, 0, 0, 0
    for i, r in enumerate(reqs):
        if is_root and r["turn"] == "wake":
            dropped += 1; continue
        if NO_PLAN and r["plan_only"]:
            dropped += 1; continue
        r = dict(r)
        if i > 0:                      # lean SKILL.md: less to re-read on every request
            r["read"] = max(0, r["read"] - SKILL_CUT)
        ctx = r["input"] + r["write"] + r["read"] - offset
        if ctx > 150_000:              # relay at the lower limit
            relays += 1
            offset += ctx - 50_000
            total += 50_000 * 2.0 * factor(r["model"])
            ctx = 50_000
        cut = min(offset, r["read"])
        r["read"] -= cut
        rest = offset - cut            # a full re-write (cold cache) is smaller too
        if rest and r["write"]:
            c2 = min(rest, r["write"]); share = r["w1h"] / r["write"]
            r["write"] -= c2; r["w1h"] = int(r["write"] * share)
        total += weigh(r)
    return total, relays, dropped

old_t = new_t = 0
rows = []
for sid in [ROOT] + CHATS:
    reqs = requests(find(sid), sid == ROOT)
    o = sum(weigh(r) for r in reqs)
    n, relays, dropped = new_weight(reqs, sid == ROOT)
    rows.append((sid[:8], len(reqs), round(o), round(n), relays, dropped))
    old_t += o; new_t += n
ROLLUP = (60_000 * 2 + 8 * 50_000 * 0.1 + 5_000 * 5) * 0.5  # one Sonnet roll-up chat, upper bound
print(f"skill cut per request: {SKILL_CUT} tokens")
print(f"{'chat':9}{'req':>5}{'1.4.0':>12}{'1.5.0':>12}{'relays':>8}{'req dropped':>18}")
for r in rows: print(f"{r[0]:9}{r[1]:>5}{r[2]:>12,}{r[3]:>12,}{r[4]:>8}{r[5]:>18}")
print(f"{'TOTAL':14}{round(old_t):>12,}{round(new_t):>12,}")
print(f"saving (auto roll-up): {1 - new_t / old_t:.1%}")
print(f"saving with one Sonnet roll-up chat added: {1 - (new_t + ROLLUP) / old_t:.1%}")
