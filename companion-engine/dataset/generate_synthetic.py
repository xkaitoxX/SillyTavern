#!/usr/bin/env python3
"""
Synthetic dialogue generator (teacher model -> original training conversations).

Default teacher is your LOCAL Ollama (free, private). Any OpenAI-compatible endpoint works,
e.g. DeepSeek - but that costs money, so it is opt-in via --base-url/--api-key-env.

For each (persona x scenario) it asks the teacher to write a multi-turn conversation in JSON,
then validates it. Output: dataset/synthetic/<run>.jsonl  (always run build_dataset.py afterwards).

Personas and scenarios are original (personas.json / scenarios.json) - no copyrighted characters.

  python generate_synthetic.py --model qwen3.5:9b --per-pair 2
  python generate_synthetic.py --base-url https://api.deepseek.com --api-key-env DEEPSEEK_API_KEY --model deepseek-flash
"""
import argparse, itertools, json, os, random, re, time, urllib.request
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))

PROMPT = """Write an original, high-quality roleplay conversation for training a companion AI.

CHARACTER (the assistant plays this person and NEVER breaks character, never mentions being an AI):
{persona}

SCENARIO: {scenario}
FOCUS: {focus}

Rules:
- Both characters are adults. Romance and affection are welcome; keep it non-explicit.
- {turns} user turns and {turns} assistant turns, alternating, starting with the user.
- Assistant replies: 2-5 sentences, distinctive voice, *actions in asterisks* allowed, consistent with likes/dislikes.
- Show emotional intelligence: notice feelings, respond specifically, remember details said earlier in the chat.
- No meta commentary.

Return ONLY JSON: {{"messages":[{{"role":"user","content":"..."}},{{"role":"assistant","content":"..."}}, ...]}}"""


def call(base, key, model, prompt):
    if base.rstrip("/").endswith("11434"):
        url, payload = base + "/api/chat", {"model": model, "stream": False, "think": False, "format": "json",
                                           "messages": [{"role": "user", "content": prompt}],
                                           "options": {"temperature": 0.9, "num_ctx": 8192}}
    else:
        url, payload = base.rstrip("/") + "/chat/completions", {"model": model, "temperature": 0.9,
                                                                "response_format": {"type": "json_object"},
                                                                "messages": [{"role": "user", "content": prompt}]}
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=900) as r:
        d = json.loads(r.read())
    return d["message"]["content"] if "message" in d else d["choices"][0]["message"]["content"]


def persona_text(p):
    return (f"{p['name']}, {p['age']}, {p['bio']}. Personality: {p['personality']}. Likes: {', '.join(p['likes'])}. "
            f"Dislikes: {', '.join(p['dislikes'])}. Relationship to user: {p['relationship']}.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base-url", default="http://127.0.0.1:11434")
    ap.add_argument("--api-key-env", default=None, help="name of env var holding the key (never pass keys on the command line)")
    ap.add_argument("--model", default="qwen3.5:9b")
    ap.add_argument("--per-pair", type=int, default=1)
    ap.add_argument("--limit", type=int, default=0, help="stop after N conversations (0 = all)")
    a = ap.parse_args()
    key = os.environ.get(a.api_key_env) if a.api_key_env else None
    personas = json.load(open(os.path.join(ROOT, "personas.json"), encoding="utf-8"))
    scenarios = json.load(open(os.path.join(ROOT, "scenarios.json"), encoding="utf-8"))
    os.makedirs(os.path.join(ROOT, "synthetic"), exist_ok=True)
    run = datetime.now().strftime("%Y%m%d-%H%M")
    out = open(os.path.join(ROOT, "synthetic", f"{run}.jsonl"), "w", encoding="utf-8")
    jobs = [(p, s, i) for p, s in itertools.product(personas, scenarios) for i in range(a.per_pair)]
    random.Random(7).shuffle(jobs)
    n = ok = 0
    for p, s, i in jobs:
        if a.limit and ok >= a.limit:
            break
        n += 1
        prompt = PROMPT.format(persona=persona_text(p), scenario=s["scenario"], focus=s["focus"], turns=s.get("turns", 3))
        try:
            raw = call(a.base_url, key, a.model, prompt)
            msgs = json.loads(re.search(r"\{.*\}", raw, re.S).group(0))["messages"]
            assert msgs and msgs[-1]["role"] == "assistant"
        except Exception as e:
            print(f"[{n}] skip ({type(e).__name__})")
            continue
        sys_prompt = f"You are {persona_text(p)} Stay in character."
        rec = {"id": f"syn-{run}-{n:04d}", "tags": [s["focus"]], "teacher": a.model,
               "messages": [{"role": "system", "content": sys_prompt}] + msgs}
        out.write(json.dumps(rec, ensure_ascii=False) + "\n"); out.flush()
        ok += 1
        print(f"[{n}] ok  {p['name']} / {s['focus']}")
    print(f"done: {ok}/{n} conversations -> synthetic/{run}.jsonl")


if __name__ == "__main__":
    main()
