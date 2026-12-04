#!/usr/bin/env python3
"""
Build a clean training set from every *.jsonl under dataset/seed, dataset/synthetic and dataset/user_licensed.

Quality pipeline (each step logs what it dropped):
  1. schema     - messages[] with system/user/assistant roles, ends on assistant
  2. licence    - every record must have "id"; records from user_licensed/ must carry "source" + "licence"
  3. breaks     - drop samples where the assistant breaks character ("as an AI", vendor names...)
  4. quality    - drop too-short / too-long replies, heavy repetition, empty turns
  5. dedupe     - near-duplicate removal on normalised assistant text (shingle Jaccard)
  6. split      - deterministic train/eval split (eval never used for training)

Output: dataset/build/train.jsonl, dataset/build/eval.jsonl, dataset/build/report.json
"""
import glob, hashlib, json, os, re, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SOURCES = ["seed", "synthetic", "user_licensed"]
BREAK = re.compile(r"\bas an ai\b|\blanguage model\b|\bi(?:'m| am) an? (?:ai|assistant|chatbot)\b|\bopenai\b|\bqwen\b|"
                   r"\bdeepseek\b|\banthropic\b|\bhow can i assist\b|\bi cannot (?:help|assist) with\b", re.I)
EVAL_FRACTION = 0.1


def shingles(text, k=5):
    w = re.sub(r"[^a-z0-9 ]", "", text.lower()).split()
    return {" ".join(w[i:i + k]) for i in range(max(1, len(w) - k + 1))}


def repetitive(text):
    sents = [s.strip().lower() for s in re.split(r"[.!?]\s", text) if s.strip()]
    return len(sents) >= 4 and len(set(sents)) / len(sents) < 0.6


def check(rec, src):
    m = rec.get("messages")
    if not isinstance(m, list) or len(m) < 2:
        return "schema"
    if any(x.get("role") not in ("system", "user", "assistant") or not str(x.get("content", "")).strip() for x in m):
        return "schema"
    if m[-1]["role"] != "assistant":
        return "schema"
    if not rec.get("id"):
        return "licence"
    if src == "user_licensed" and not (rec.get("source") and rec.get("licence")):
        return "licence"
    for x in m:
        if x["role"] == "assistant":
            if BREAK.search(x["content"]):
                return "breaks"
            n = len(x["content"].split())
            if n < 6 or n > 450 or repetitive(x["content"]):
                return "quality"
    return None


def main():
    kept, dropped, seen = [], {}, []
    for src in SOURCES:
        for path in sorted(glob.glob(os.path.join(ROOT, src, "**", "*.jsonl"), recursive=True)):
            for ln, line in enumerate(open(path, encoding="utf-8"), 1):
                if not line.strip():
                    continue
                try:
                    rec = json.loads(line)
                except json.JSONDecodeError:
                    dropped["json"] = dropped.get("json", 0) + 1
                    continue
                why = check(rec, src)
                if why is None:
                    sh = shingles(" ".join(x["content"] for x in rec["messages"] if x["role"] == "assistant"))
                    if any(len(sh & o) / max(1, len(sh | o)) > 0.8 for o in seen):
                        why = "dedupe"
                    else:
                        seen.append(sh)
                if why:
                    dropped[why] = dropped.get(why, 0) + 1
                    continue
                rec["_src"] = src
                kept.append(rec)
    out = os.path.join(ROOT, "build")
    os.makedirs(out, exist_ok=True)
    train, ev = [], []
    for r in kept:
        bucket = int(hashlib.sha256(r["id"].encode()).hexdigest(), 16) % 100
        (ev if bucket < EVAL_FRACTION * 100 else train).append(r)
    for name, rows in (("train", train), ("eval", ev)):
        with open(os.path.join(out, f"{name}.jsonl"), "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps({"id": r["id"], "messages": r["messages"]}, ensure_ascii=False) + "\n")
    report = {"kept": len(kept), "train": len(train), "eval": len(ev), "dropped": dropped,
              "by_source": {s: sum(r["_src"] == s for r in kept) for s in SOURCES}}
    json.dump(report, open(os.path.join(out, "report.json"), "w"), indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    sys.exit(main())
