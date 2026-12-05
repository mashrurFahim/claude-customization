#!/usr/bin/env python3
"""Measure what chats really spent, from their transcripts (.jsonl).

Usage:
  measure_tokens.py <transcript.jsonl | session id> ... [--project <folder>] [--json]

A session id is looked up under <config dir>/projects/*/<id>.jsonl.
For each chat it counts every model request once (lines that share a message id
are one request): input, cache writes, cache reads, output, the context of the
first request (the fixed cost of opening a chat) and a weighted total.

The weighted total approximates how a request counts against usage limits, in
"input-token equivalents": input x1, cache write x1.25 (5-minute cache) or x2
(1-hour cache), cache read x0.1, output x5, then x0.5 for Sonnet and x0.025 for
Haiku (their price against Opus 5.5). Use it to compare runs of the same sample job, not as a bill.
Subagent (sidechain) requests are counted separately.
"""
import glob
import json
import os
import sys

W = {"input": 1.0, "cache_write": 1.25, "cache_read": 0.1, "output": 5.0}
W_1H = 2.0  # a 1-hour cache write costs twice the input price


def model_factor(model):
    m = (model or "").lower()
    return 0.5 if "sonnet" in m else 0.025 if "haiku" in m else 1.0


def weigh(parts, u, model):
    w1h = (u.get("cache_creation") or {}).get("ephemeral_1h_input_tokens", 0)
    w = sum(parts[k] * W[k] for k in W) + w1h * (W_1H - W["cache_write"])
    return w * model_factor(model)
CONFIG = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")


def find(arg):
    if os.path.isfile(arg):
        return arg
    hits = glob.glob(os.path.join(CONFIG, "projects", "*", f"{arg}.jsonl"))
    if not hits:
        sys.exit(f"not found: {arg}")
    return hits[0]


def measure(path):
    seen = set()
    out = {"chat": os.path.basename(path)[:-6], "model": "", "requests": 0, "first_context": 0,
           "input": 0, "cache_write": 0, "cache_read": 0, "output": 0, "weighted": 0.0, "sub_requests": 0, "sub_weighted": 0.0}
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if '"usage"' not in line:
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            m = d.get("message") or {}
            u = m.get("usage")
            if not u:
                continue
            key = m.get("id") or d.get("uuid")
            if key in seen:
                continue
            seen.add(key)
            parts = {"input": u.get("input_tokens", 0), "cache_write": u.get("cache_creation_input_tokens", 0),
                     "cache_read": u.get("cache_read_input_tokens", 0), "output": u.get("output_tokens", 0)}
            if d.get("isSidechain"):
                out["sub_requests"] += 1
                out["sub_weighted"] += weigh(parts, u, m.get("model"))
                continue
            if not out["requests"]:
                out["first_context"] = parts["input"] + parts["cache_write"] + parts["cache_read"]
                out["model"] = m.get("model", "")
            out["requests"] += 1
            out["weighted"] += weigh(parts, u, m.get("model"))
            for k in parts:
                out[k] += parts[k]
    out["weighted"] = round(out["weighted"])
    out["sub_weighted"] = round(out["sub_weighted"])
    return out


def main(argv):
    as_json = "--json" in argv
    args = [a for a in argv if a != "--json"]
    if "--project" in args:
        i = args.index("--project")
        proj = args[i + 1]
        del args[i:i + 2]
        key = os.path.abspath(os.path.expanduser(proj)).replace("/", "-").replace(".", "-")
        args += sorted(glob.glob(os.path.join(CONFIG, "projects", key, "*.jsonl")), key=os.path.getmtime)
    rows = [measure(find(a)) for a in args]
    if as_json:
        print(json.dumps(rows, indent=1))
        return
    cols = ["requests", "first_context", "input", "cache_write", "cache_read", "output", "weighted", "sub_weighted"]
    print("chat      model              " + " ".join(f"{c:>13}" for c in cols))
    tot = {c: 0 for c in cols}
    for r in rows:
        print(f"{r['chat'][:8]}  {r['model'][:18]:18} " + " ".join(f"{r[c]:>13,}" for c in cols))
        for c in cols:
            tot[c] += r[c]
    if len(rows) > 1:
        print("TOTAL" + " " * 24 + " ".join(f"{tot[c]:>13,}" for c in cols))


if __name__ == "__main__":
    main(sys.argv[1:])
