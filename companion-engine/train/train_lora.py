#!/usr/bin/env python3
"""
LoRA fine-tune for the companion model with Unsloth, then GGUF export for Ollama.

Runs on a single free GPU (Kaggle / Colab T4 16 GB) for the 4B model.
Qwen3.5 note (Unsloth docs): 4-bit QLoRA is NOT recommended for Qwen3.5 (higher quantisation
error), so this uses 16-bit LoRA (~10 GB VRAM for 4B). For Ministral/Gemma bases you may pass
--qlora to load in 4-bit and halve VRAM.

  pip install --upgrade unsloth unsloth_zoo        # Qwen3.5 needs transformers v5
  python train_lora.py --base Qwen/Qwen3.5-4B --data ../dataset/build/train.jsonl --eval ../dataset/build/eval.jsonl

Outputs:
  out/<run>/lora/                 adapter only (small, the thing you keep & version)
  out/<run>/gguf/*.gguf           merged + quantised for Ollama (q4_k_m default, q8_0 optional)
  out/<run>/train_log.json        loss curve, eval loss, wall time, peak VRAM, hyper-parameters
"""
import argparse, json, os, time
from datetime import datetime


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="Qwen/Qwen3.5-4B")
    ap.add_argument("--data", default="../dataset/build/train.jsonl")
    ap.add_argument("--eval", default="../dataset/build/eval.jsonl")
    ap.add_argument("--max-seq", type=int, default=4096, help="long enough for multi-turn + memory blocks")
    ap.add_argument("--epochs", type=float, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--rank", type=int, default=16)
    ap.add_argument("--qlora", action="store_true")
    ap.add_argument("--quants", nargs="+", default=["q4_k_m"], help="e.g. q4_k_m q5_k_m q8_0")
    ap.add_argument("--out", default="out")
    a = ap.parse_args()

    import torch
    from datasets import load_dataset
    from unsloth import FastLanguageModel
    from unsloth.chat_templates import train_on_responses_only
    from trl import SFTTrainer, SFTConfig

    run = datetime.now().strftime("%Y%m%d-%H%M")
    out = os.path.join(a.out, run)
    os.makedirs(out, exist_ok=True)

    model, tok = FastLanguageModel.from_pretrained(
        model_name=a.base, max_seq_length=a.max_seq,
        load_in_4bit=a.qlora, load_in_16bit=not a.qlora, full_finetuning=False)
    model = FastLanguageModel.get_peft_model(
        model, r=a.rank, lora_alpha=a.rank, lora_dropout=0, bias="none",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        use_gradient_checkpointing="unsloth", random_state=3407)

    def render(m):
        try:  # Qwen3.5 templates accept enable_thinking; companion replies are trained without hidden reasoning
            return tok.apply_chat_template(m, tokenize=False, add_generation_prompt=False, enable_thinking=False)
        except TypeError:
            return tok.apply_chat_template(m, tokenize=False, add_generation_prompt=False)

    def fmt(batch):
        # Use the model's own chat template (the same template Ollama applies at inference)
        return {"text": [render(m) for m in batch["messages"]]}

    train = load_dataset("json", data_files=a.data, split="train").map(fmt, batched=True)
    ev = load_dataset("json", data_files=a.eval, split="train").map(fmt, batched=True) if os.path.exists(a.eval) else None

    bf16 = torch.cuda.is_bf16_supported()
    trainer = SFTTrainer(
        model=model, tokenizer=tok, train_dataset=train, eval_dataset=ev,
        args=SFTConfig(
            dataset_text_field="text", max_seq_length=a.max_seq,
            per_device_train_batch_size=1, gradient_accumulation_steps=8,
            num_train_epochs=a.epochs, learning_rate=a.lr, lr_scheduler_type="cosine", warmup_ratio=0.05,
            optim="adamw_8bit", weight_decay=0.01, fp16=not bf16, bf16=bf16,
            logging_steps=5, eval_strategy="epoch" if ev else "no", save_strategy="epoch",
            output_dir=os.path.join(out, "ckpt"), seed=3407, report_to="none"))
    # Only learn the character's replies, not the user's lines or system prompt
    try:
        trainer = train_on_responses_only(trainer, instruction_part="<|im_start|>user\n",
                                          response_part="<|im_start|>assistant\n")
    except Exception as e:
        print("train_on_responses_only unavailable for this template, training on full text:", e)

    torch.cuda.reset_peak_memory_stats()
    t0 = time.time()
    stats = trainer.train()
    wall = time.time() - t0
    eval_loss = trainer.evaluate()["eval_loss"] if ev else None

    model.save_pretrained(os.path.join(out, "lora"))
    tok.save_pretrained(os.path.join(out, "lora"))
    for q in a.quants:
        model.save_pretrained_gguf(os.path.join(out, "gguf"), tok, quantization_method=q)

    log = {"base": a.base, "examples": len(train), "eval_examples": len(ev) if ev else 0,
           "hyper": vars(a), "train_loss": stats.training_loss, "eval_loss": eval_loss,
           "wall_minutes": round(wall / 60, 1), "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 2**30, 2),
           "gpu": torch.cuda.get_device_name(0), "loss_curve": trainer.state.log_history}
    json.dump(log, open(os.path.join(out, "train_log.json"), "w"), indent=2, default=str)
    print(json.dumps({k: v for k, v in log.items() if k != "loss_curve"}, indent=2, default=str))


if __name__ == "__main__":
    main()
