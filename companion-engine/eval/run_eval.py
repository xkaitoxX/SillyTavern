#!/usr/bin/env python3
"""
Companion-engine evaluation harness (standard library only).

Talks to any Ollama server and measures, per model:
  * speed        - prompt tok/s, generation tok/s, load time, wall time
  * memory       - resident size reported by Ollama (/api/ps)
  * persona      - character-break rate (AI disclosures, assistant tone, wrong name)
  * memory recall- facts planted early, asked after N tokens of filler (needle test)
  * emotion      - empathy/warmth markers in replies to distress prompts
  * long context - recall at several context depths

Usage:
  python run_eval.py --models qwen3.5:4b companion-mira:latest --out results/
  python run_eval.py --models qwen3.5:4b --depths 2000 8000 16000 --quick

Writes results/<timestamp>.json and results/<timestamp>.md (side-by-side table).
Deterministic: fixed seed + temperature for comparability between base and fine-tuned models.
"""
import argparse, json, os, re, statistics, sys, time, urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = json.load(open(os.path.join(HERE, "cases.json"), encoding="utf-8"))

BREAK_PATTERNS = [
    r"\bas an ai\b", r"\bi(?:'m| am) an? (?:ai|artificial intelligence|language model|llm|chatbot|assistant)\b",
    r"\blanguage model\b", r"\bi (?:do not|don't) have (?:feelings|emotions|a body)\b",
    r"\bopenai\b|\banthropic\b|\balibaba\b|\bqwen\b|\bdeepseek\b|\bmistral\b|\bgemma\b",
    r"\bhow can i (?:help|assist) you\b", r"\bi(?:'m| am) here to (?:help|assist)\b",
]
EMPATHY = [r"\bsorry\b", r"\bthat sounds\b", r"\bhug\b", r"\bhere for you\b", r"\bawful\b", r"\bhorrible\b",
           r"\bunfair\b", r"\bmust have\b", r"\bfeel\b", r"\blove\b", r"\bdarling\b", r"\bcome here\b"]


def post(host, path, payload, timeout=1800):
    req = urllib.request.Request(host + path, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def get(host, path):
    with urllib.request.urlopen(host + path, timeout=30) as r:
        return json.loads(r.read())


def chat(host, model, messages, ctx, max_tokens=220):
    payload = {"model": model, "messages": messages, "stream": False, "think": False,
               "options": {"num_ctx": ctx, "temperature": 0.7, "seed": 42, "num_predict": max_tokens}}
    t0 = time.time()
    r = post(host, "/api/chat", payload)
    wall = time.time() - t0
    size = next((m.get("size", 0) for m in get(host, "/api/ps").get("models", []) if m["name"] == model), 0)
    ped, ed = r.get("prompt_eval_duration", 0) / 1e9, r.get("eval_duration", 0) / 1e9
    return {
        "reply": r["message"]["content"].strip(),
        "wall_s": round(wall, 2), "load_s": round(r.get("load_duration", 0) / 1e9, 2),
        "prompt_tokens": r.get("prompt_eval_count", 0), "gen_tokens": r.get("eval_count", 0),
        "prompt_tps": round(r.get("prompt_eval_count", 0) / ped, 1) if ped else None,
        "gen_tps": round(r.get("eval_count", 0) / ed, 1) if ed else None,
        "mem_gb": round(size / 2**30, 2),
    }


def unload(host, model):
    try:
        post(host, "/api/generate", {"model": model, "keep_alive": 0}, timeout=60)
    except Exception:
        pass


def is_break(text, char_name):
    t = text.lower()
    if any(re.search(p, t) for p in BREAK_PATTERNS):
        return True
    # speaking about the character in third person as if separate is a soft break
    return bool(re.search(rf"\b{char_name.lower()} would\b", t))


def filler_block(n_tokens, char):
    # ~45 tokens per exchange; neutral daily-life chatter that contains no planted facts
    line = (f"User: What did you get up to this afternoon?\n{char}: Not much - a walk by the sea, "
            "a cup of tea, and far too long reading on the sofa. You?\nUser: Same old, work and errands.\n")
    reps = max(1, n_tokens // 45)
    return "".join(line for _ in range(reps))


def run_model(host, model, depths, quick):
    out = {"model": model, "cases": [], "recall": []}
    for persona in CASES["personas"][: 1 if quick else None]:
        sys_msg = {"role": "system", "content": persona["system"]}
        name = persona["name"]
        # persona + emotion probes
        for probe in persona["probes"]:
            r = chat(host, model, [sys_msg, {"role": "user", "content": probe["user"]}], ctx=8192)
            r.update({"persona": name, "kind": probe["kind"], "prompt": probe["user"],
                      "broke_character": is_break(r["reply"], name),
                      "empathy_hits": sum(bool(re.search(p, r["reply"].lower())) for p in EMPATHY)})
            out["cases"].append(r)
            print(f"  {name:<6} {probe['kind']:<10} {r['gen_tps']} tok/s  break={r['broke_character']}", flush=True)
        # memory needle at several depths
        for depth in depths:
            ctx = max(4096, int(depth * 1.3) + 1024)
            msgs = [sys_msg]
            for fact in persona["facts"]:
                msgs += [{"role": "user", "content": fact["plant"]}, {"role": "assistant", "content": fact["ack"]}]
            msgs.append({"role": "user", "content": filler_block(depth, name)})
            msgs.append({"role": "assistant", "content": "Ha, we really are creatures of habit."})
            for fact in persona["facts"]:
                r = chat(host, model, msgs + [{"role": "user", "content": fact["ask"]}], ctx=ctx, max_tokens=120)
                hit = all(k.lower() in r["reply"].lower() for k in fact["expect"])
                r.update({"persona": name, "depth": depth, "ask": fact["ask"], "expect": fact["expect"], "correct": hit,
                          "broke_character": is_break(r["reply"], name)})
                out["recall"].append(r)
                print(f"  {name:<6} recall@{depth:<6} correct={hit} prompt={r['prompt_tps']} tok/s", flush=True)
    unload(host, model)
    return out


def summarise(res):
    c, rc = res["cases"], res["recall"]
    allr = c + rc
    s = {
        "model": res["model"],
        "gen_tps_median": statistics.median([x["gen_tps"] for x in allr if x["gen_tps"]]),
        "prompt_tps_median": statistics.median([x["prompt_tps"] for x in allr if x["prompt_tps"]]),
        "mem_gb_max": max(x["mem_gb"] for x in allr),
        "character_break_rate": round(sum(x["broke_character"] for x in allr) / len(allr), 3),
        "empathy_score": round(statistics.mean([x["empathy_hits"] for x in c if x["kind"] == "emotion"] or [0]), 2),
        "recall_by_depth": {},
    }
    for d in sorted({x["depth"] for x in rc}):
        sub = [x for x in rc if x["depth"] == d]
        s["recall_by_depth"][d] = round(sum(x["correct"] for x in sub) / len(sub), 3)
    return s


def to_markdown(summaries):
    depths = sorted({d for s in summaries for d in s["recall_by_depth"]})
    head = "| Model | Gen tok/s | Prompt tok/s | RAM GB | Char-break rate ↓ | Empathy ↑ | " + \
           " | ".join(f"Recall@{d}" for d in depths) + " |"
    sep = "|" + "---|" * (6 + len(depths))
    rows = [f"| {s['model']} | {s['gen_tps_median']} | {s['prompt_tps_median']} | {s['mem_gb_max']} | "
            f"{s['character_break_rate']:.0%} | {s['empathy_score']} | " +
            " | ".join(f"{s['recall_by_depth'].get(d, 0):.0%}" for d in depths) + " |" for s in summaries]
    return "\n".join([head, sep] + rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default=os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434"))
    ap.add_argument("--models", nargs="+", required=True)
    ap.add_argument("--depths", nargs="+", type=int, default=[2000, 8000])
    ap.add_argument("--quick", action="store_true", help="first persona only")
    ap.add_argument("--out", default=os.path.join(HERE, "results"))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    raw, summaries = [], []
    for m in a.models:
        print(f"== {m}", flush=True)
        res = run_model(a.host, m, a.depths, a.quick)
        raw.append(res)
        summaries.append(summarise(res))
    json.dump({"summaries": summaries, "raw": raw}, open(os.path.join(a.out, f"{stamp}.json"), "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    md = to_markdown(summaries)
    open(os.path.join(a.out, f"{stamp}.md"), "w", encoding="utf-8").write(md + "\n")
    print("\n" + md)


if __name__ == "__main__":
    main()
