"""Replay B1's transcripts under the 1.13.0 rules (subtask B2|6): everything model_b1_under_1_5.py
models (auto roll-up, 150K relay, lean SKILL.md, and with NO_PLAN=1 no plan-only requests), plus
the model router: each subtask chat is weighted at the price of the model flow.py's `suggest`
picks for its note's type and Task today (Opus x1, Sonnet x0.5, Haiku x0.025). The root chat
keeps its real model (the user's own chat). Effort is not modelled: Opus at default effort in
1.4.0 vs the router's medium would cut output, but the transcripts can't say by how much.
Usage: model_b1_under_1_13.py <old skill bytes> <new skill bytes> <B1 notes folder>
"""
import glob, importlib.util, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
FLOW = os.path.join(HERE, "..", "..", "skills", "session-flow", "scripts", "flow.py")
NOTES = sys.argv[3]

spec = importlib.util.spec_from_file_location("flow", FLOW)
flow = importlib.util.module_from_spec(spec)
argv, sys.argv = sys.argv, ["flow"]
spec.loader.exec_module(flow)
sys.argv = argv

def field(s, k):
    m = re.search(rf"^{k}: *(.*)$", s, re.M)
    return m.group(1).strip() if m else ""

root = open(os.path.join(NOTES, "NOTE.md"), encoding="utf-8").read()
root_type = field(root, "type") or "feature"  # B1 is feat[B1]; the type key is "feature"
ROUTE = {}
for f in sorted(glob.glob(os.path.join(NOTES, "*", "NOTE.md"))):
    s = open(f, encoding="utf-8").read()
    task = re.search(r"## Task\n(.*?)\n## ", s, re.S).group(1).strip()
    model, effort, size, why = flow.suggest(field(s, "type") or root_type, task)
    ROUTE[field(s, "session")] = (os.path.basename(os.path.dirname(f)), model, effort, size)

# Load the 1.5.0 model's functions without running its report.
src = open(os.path.join(HERE, "model_b1_under_1_5.py"), encoding="utf-8").read().split("old_t = new_t = 0")[0]
ns = {"__name__": "m15"}
sys.argv = [os.path.join(HERE, "model_b1_under_1_5.py"), argv[1], argv[2], field(root, "session")]
exec(compile(src, "model_b1_under_1_5.py", "exec"), ns)
PRICE = {"opus": 1.0, "sonnet": 0.5, "haiku": 0.025}

old_t = new_t = 0.0
print(f"{'chat':34}{'route':>18}{'1.4.0':>12}{'1.13.0':>12}")
for sid in [ns["ROOT"]] + list(ROUTE):
    reqs = ns["requests"](ns["find"](sid), sid == ns["ROOT"])
    o = sum(ns["weigh"](r) for r in reqs)
    n, _, _ = ns["new_weight"](reqs, sid == ns["ROOT"])
    name, route = "root", "real model"
    if sid in ROUTE:
        name, model, effort, size = ROUTE[sid]
        n = n * PRICE[model]   # 1.4.0 subtasks all ran on Opus (factor 1)
        route = f"{model}/{effort} ({size})"
    print(f"{name[:33]:34}{route:>18}{round(o):>12,}{round(n):>12,}")
    old_t += o; new_t += n
print(f"{'TOTAL':34}{'':>18}{round(old_t):>12,}{round(new_t):>12,}")
print(f"saving: {1 - new_t / old_t:.1%}")
