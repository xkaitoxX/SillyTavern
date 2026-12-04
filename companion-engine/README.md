# Companion Engine

A maintainable, locally-runnable companion model stack for the private SillyTavern deployment.
One base model serves every character; personality and memory live in SillyTavern, not in the weights.

```
companion-engine/
  dataset/   seed/ (hand-written original gold chats)   synthetic/ (teacher-generated)   user_licensed/ (your own sourced data)
             personas.json  scenarios.json  generate_synthetic.py  build_dataset.py  -> build/train.jsonl, eval.jsonl
  train/     train_lora.py      Unsloth LoRA -> adapter + GGUF (q4_k_m / q5_k_m / q8_0)
  ollama/    Modelfile.companion  sampling + context settings, FROM base or fine-tuned GGUF
  eval/      run_eval.py + cases.json   speed, RAM, character-break rate, empathy, memory recall by context depth
  scripts/   backup-models.ps1  verified offline copy of original base weights
```

## 1. Model selection (December 2026)

| | Qwen3.5-4B / 9B | Ministral 3 3B / 8B | Gemma 4 E4B |
|---|---|---|---|
| Licence | Apache 2.0 | Apache 2.0 | Apache 2.0 (first Gemma under Apache; Gemma 1–3 had a use policy banning sexual chatbots) |
| Already on your PC | Yes (4B, 9B, plus `qwen3.5-hermes` variants) | No | No |
| Q4 size / RAM | ~3.3 GB / ~6.6 GB on disk | ~2.5 GB / ~5.5 GB | ~3 GB |
| Context | 262k native | 256k | 128k |
| Unsloth fine-tune | Yes – 16-bit LoRA, ~10 GB VRAM for 4B (QLoRA not recommended) | Yes (QLoRA fine) | Yes |
| Roleplay notes | Strongest small model on general benchmarks; RL-heavy, can sound "assistant-like" and reason before replying – disable thinking for chat | Distilled from Mistral Small 3.1; Mistral models are traditionally lightly aligned and good at creative voice | Strong prose; Google alignment tends to be the most conservative of the three |

**Recommendation:** start with **Qwen3.5-4B** (already installed, fastest usable option on your CPU).
Run Ministral 3 8B as the challenger once downloads are approved; it's the likeliest to beat Qwen on voice.

**Licence ≠ behaviour.** Apache 2.0 places no use restrictions, but every instruct model has
refusal/softening behaviour trained into its weights. Running locally removes the *provider's* policy
(nothing is sent anywhere), not the model's trained behaviour. Community fine-tunes tuned for creative
roleplay (e.g. NousResearch Hermes) are typically far more willing to follow a mature fiction system prompt
than the stock instruct models. Your `qwen3.5-hermes:4b/9b` are custom imports with their own weights
(Qwen3.5 architecture, Q4_K_M, preset to a 64k context); their exact origin and licence aren't recorded
in Ollama, so check where you downloaded them before redistributing anything derived from them.

## 2. Optimisation plan

* **Quantisation:** Q4_K_M is the default for CPU; Q5_K_M is a measurable quality bump for ~20% more RAM;
  Q8_0 is near-lossless but roughly halves speed on CPU. `eval/run_eval.py` compares them directly.
* **Context length:** prompt processing on CPU is the bottleneck. 8k context keeps first-reply latency
  acceptable; SillyTavern's Summarize + Vector Storage keep long relationships coherent without huge context.
* **Efficient inference:** `think: false` (no hidden reasoning tokens), `keep_alive -1` to keep the model loaded,
  one model resident at a time (32 GB RAM).
* **Pruning:** not beneficial at 4B – structured pruning needs retraining/distillation and loses more quality
  than dropping one quant level. Not used.
* **Dataset quality:** `build_dataset.py` enforces schema, provenance, character-break filtering, length and
  repetition checks, near-duplicate removal, and a fixed held-out eval split.
* **Backups:** `scripts/backup-models.ps1` exports manifest + blobs with checksum verification before any change.

## 3. Fine-tuning

GPU required (your PC has none). Cheapest options, cheapest first:

| Option | Cost | GPU | Notes |
|---|---|---|---|
| Kaggle Notebooks | £0 (weekly GPU quota) | T4 16 GB / P100 | Needs a Kaggle account + phone verification |
| Google Colab free | £0 | T4 16 GB (when available) | Sessions can disconnect; save to Drive |
| Rented GPU (RunPod / Vast.ai etc.) | ~£0.20–0.60 per hour for 24 GB cards | RTX 4090 / L4 / A10 | A full run on a few thousand chats is typically under an hour – pennies to a few pounds |

Workflow: generate synthetic data locally → `build_dataset.py` → upload `build/` to the notebook →
`train_lora.py` → download the GGUF → `ollama create companion-ft -f Modelfile` → `run_eval.py` base vs fine-tuned.

Data policy: original or properly licensed data only. `user_licensed/` records must carry `source` and `licence`
fields or the builder rejects them.

## 4. Personality & memory architecture (no per-character retraining)

| Need | Mechanism (SillyTavern, per character) |
|---|---|
| Individual personality | Character card: description, personality, scenario, example dialogue |
| Character-specific memories & preferences | A **Lorebook (World Info)** bound to the character, one entry per fact, keyword-triggered |
| Relationship development | A constant lorebook entry `[Relationship]` (stage, milestones, current mood) updated as things happen |
| Conversation summaries | **Summarize** extension – rolling summary injected into every prompt |
| Long-term recall | **Vector Storage** – embeds past messages and retrieves the relevant ones per reply |
| Multiple / group characters | Group chats; each member keeps its own card + lorebook, so memories never bleed between characters |
| Model switching | Connection Profiles (DeepSeek / local companion / fine-tuned) |

## 5. SillyTavern hook-up (local)

API → Text Completion → **Ollama** → `http://host.docker.internal:11434` → model `companion`.
The site's SSRF guard blocks private addresses, so allow Docker Desktop's host range first
(see `deploy/README-DEPLOY.md`). Ollama itself stays bound to the PC – never expose port 11434 publicly.

## 6. Evaluation

```
python eval/run_eval.py --models qwen3.5:4b companion-ft --depths 2000 8000
```
Reports median generation and prompt speed, peak RAM, character-break rate, an empathy marker score, and
memory recall accuracy at each context depth, side by side for each model.
