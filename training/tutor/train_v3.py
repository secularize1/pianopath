"""Local LoRA control experiment. One optimizer update per eight examples."""

import argparse
import csv
import json
import random
from pathlib import Path

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

from generate_v3 import build
from run import prompt


def encode(tok, row):
    prefix = prompt(tok, row["question"])
    target = tok.encode(row["answer"], add_special_tokens=False) + [tok.eos_token_id]
    if not prefix or len(prefix) + len(target) > 384:
        raise ValueError(row["question"])
    return (prefix + target, [-100] * len(prefix) + target)


def losses(model, batch, pad):
    """Mean next-token loss per answer. Exclude prompt and padding."""
    size = max(len(ids) for ids, _ in batch)
    ids, mask, labels = [], [], []
    for x, y in batch:
        n = size - len(x)
        ids.append(x + [pad] * n)
        mask.append([1] * len(x) + [0] * n)
        labels.append(y + [-100] * n)
    x, m, y = (torch.tensor(t, device=model.device) for t in (ids, mask, labels))
    logits = model(input_ids=x, attention_mask=m, use_cache=False).logits
    target = y[:, 1:]
    active = target != -100
    # Only the logits preceding answer tokens need the large vocabulary softmax.
    token_loss = torch.nn.functional.cross_entropy(
        logits[:, :-1][active].float(), target[active], reduction="none"
    )
    return token_loss.split(active.sum(1).tolist())


@torch.inference_mode()
def validate(model, rows, pad, micro):
    model.eval()
    values = []
    for i in range(0, len(rows), micro):
        values.extend(t.mean().item() for t in losses(model, rows[i : i + micro], pad))
    return sum(values) / len(values)


@torch.inference_mode()
def evaluate(model, tok, rows, path, known):
    model.eval()
    hits = 0
    with path.open("x", encoding="utf-8") as f:
        for r in rows:
            x = torch.tensor([prompt(tok, r["question"])], device=model.device)
            ids = model.generate(
                input_ids=x,
                attention_mask=torch.ones_like(x),
                max_new_tokens=160,
                do_sample=False,
                pad_token_id=tok.eos_token_id,
            )[0, x.shape[1] :].tolist()
            answer = tok.decode(ids, skip_special_tokens=True).strip()
            correct = answer == r["answer"]
            hits += correct
            result = {
                "question": r["question"],
                "topic": r["topic"],
                "output": answer,
                "expected": r["answer"],
                "exact": correct,
                "ended": ids[-1] == tok.eos_token_id,
                "tokens": len(ids),
                "answer_seen": r["answer"] in known,
            }
            print(json.dumps(result, ensure_ascii=False), file=f)
    return hits


def train(base, tok, data, out, epochs, micro, smoke=False):
    rows = [encode(tok, r) for r in data["train"]]
    valid = [encode(tok, r) for r in data["valid"]]
    known = {r["answer"] for r in data["train"]}
    model = get_peft_model(
        base,
        LoraConfig(
            task_type="CAUSAL_LM",
            r=8,
            lora_alpha=16,
            lora_dropout=0.05,
            target_modules=[
                "q_proj",
                "k_proj",
                "v_proj",
                "o_proj",
                "gate_proj",
                "up_proj",
                "down_proj",
            ],
        ),
    )
    model.print_trainable_parameters()
    params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(params, lr=1e-4)
    pad = tok.eos_token_id
    best = float("inf")
    if smoke:
        rows = sorted(rows, key=lambda r: -len(r[0]))[:24]
        valid = valid[:4]
    with (out / "metrics.csv").open("x", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "epoch",
                "train_loss",
                "valid_loss",
                "seen_hits",
                "seen_total",
                "held_hits",
                "held_total",
            ]
        )
        for ep in range(1, epochs + 1):
            random.shuffle(rows)
            model.train()
            total = 0.0
            for start in range(0, len(rows), 8):
                group = rows[start : start + 8]
                optimizer.zero_grad(set_to_none=True)
                for j in range(0, len(group), micro):
                    parts = losses(model, group[j : j + micro], pad)
                    loss = sum(t.mean() for t in parts) / len(group)
                    loss.backward()
                    total += loss.item() * len(group)
                torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
                optimizer.step()
                done = start + len(group)
                if done % 400 == 0 or done == len(rows):
                    print(f"Epoch {ep} | {done}/{len(rows)} | loss={total / done:.4f}", flush=True)
            folder = out / f"epoch-{ep:02d}"
            model.save_pretrained(folder)
            score = validate(model, valid, pad, micro)
            if score < best and not smoke:
                best = score
                (out / "best.txt").write_text(folder.name, encoding="utf-8")
            record = [ep, round(total / len(rows), 6), round(score, 6)]
            with torch.random.fork_rng():
                for split in ("seen", "held"):
                    items = data[split][:1] if smoke else data[split]
                    hits = evaluate(model, tok, items, folder / f"{split}.jsonl", known)
                    record.extend([hits, len(items)])
            writer.writerow(record)
            f.flush()
            print(
                f"验证损失 {score:.4f} | 原题 {record[3]}/{record[4]} | 留出 {record[5]}/{record[6]}",
                flush=True,
            )
            if torch.cuda.is_available():
                print(
                    "PyTorch peak GiB",
                    round(torch.cuda.max_memory_allocated() / 2**30, 2),
                    flush=True,
                )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--epochs", type=int, default=1)
    parser.add_argument("--micro", type=int, choices=[1, 2, 4, 8], default=1)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    if args.epochs < 1 or args.out.exists() or (args.smoke and args.epochs != 1):
        parser.error("使用新目录和正整数轮数。试跑只可设一轮。")
    random.seed(42)
    torch.manual_seed(42)
    data = build()
    gpu = torch.cuda.is_available()
    dtype = torch.bfloat16 if gpu and torch.cuda.is_bf16_supported() else torch.float32
    print("device:", "cuda" if gpu else "cpu", dtype, flush=True)
    tok = AutoTokenizer.from_pretrained(args.base, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(args.base, dtype=dtype, local_files_only=True).to(
        "cuda" if gpu else "cpu"
    )
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / "config.json").write_text(
        json.dumps(vars(args), default=str, indent=2), encoding="utf-8"
    )
    train(model, tok, data, args.out, args.epochs, args.micro, args.smoke)


if __name__ == "__main__":
    main()
