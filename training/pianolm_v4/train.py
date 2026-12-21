"""Local Qwen3 LoRA. Resume from completed optimizer steps only."""

import argparse
import csv
import json
import math
import random
from pathlib import Path

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

from dataset import REG, digest
from experiment import grade, load, report, sample, schedule

SYSTEM = "你是知音钢琴老师。用简短中文回答钢琴和乐理问题。先给结论，必要时补一个练习。不确定时说明限制。"


def prompt(tok, question, history=()):
    encoded = tok.apply_chat_template(
        [
            {"role": "system", "content": SYSTEM},
            *history,
            {"role": "user", "content": question},
        ],
        tokenize=True,
        add_generation_prompt=True,
        enable_thinking=False,
    )
    # Transformers can return a BatchEncoding instead of a flat list.
    ids = encoded if isinstance(encoded, list) else encoded["input_ids"]
    if ids and isinstance(ids[0], list):
        if len(ids) != 1:
            raise ValueError("Expected one tokenized prompt")
        ids = ids[0]
    return list(ids)


def encode(tok, row):
    prefix = prompt(tok, row["question"], row.get("history", ()))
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
def predict(model, tok, items, path, name, max_new=64):
    model.eval()
    rows = []
    for r in items:
        x = torch.tensor([prompt(tok, r["question"])], device=model.device)
        y = model.generate(
            input_ids=x,
            attention_mask=torch.ones_like(x),
            do_sample=False,
            max_new_tokens=max_new,
            pad_token_id=tok.eos_token_id,
        )[0, len(x[0]) :].tolist()
        ans = tok.decode(y, skip_special_tokens=True).strip()
        rows.append(
            dict(
                **r,
                output=ans,
                tokens=len(y),
                ended=bool(y and y[-1] == tok.eos_token_id),
                **grade(r, ans),
            )
        )
    return report(rows, path, name)


def atomic_json(p, data):
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf8")
    tmp.replace(p)


def curve(step, total):
    warm = max(1, round(total * 0.05))
    if step < warm:
        return (step + 1) / warm
    return 0.5 * (1 + math.cos(math.pi * (step - warm) / max(1, total - warm)))


def fit(base, tok, rows, dev, out, cfg, resume=False, pause=0):
    seed = cfg["seed"]
    random.seed(seed)
    torch.manual_seed(seed)
    groups, bounds = schedule(rows, cfg["arm"], seed, cfg["size"] != "full", cfg["passes"])
    if cfg["size"] == "smoke":
        longest = sorted(range(len(rows)), key=lambda i: len(encode(tok, rows[i])[0]), reverse=True)[:24]
        groups = [longest[i : i + 8] for i in range(0, 24, 8)]
        dev = dev[:2]
        bounds = [3]
    elif cfg["size"] == "pilot":
        dev = [dev[i] for i in sample(dev, 5)]
    total = len(groups)
    micro = cfg["micro"]
    cfg = {**cfg, "total": total, "data": digest([rows, dev, groups, SYSTEM]), "dtype": str(base.dtype)}
    if resume:
        if json.loads((out / "config.json").read_text(encoding="utf8")) != cfg:
            raise ValueError("数据、设备精度或参数变化，请另建实验目录")
        last = out / json.loads((out / "latest.json").read_text())["checkpoint"]
        model = PeftModel.from_pretrained(base, last, is_trainable=True)
    else:
        out.mkdir(parents=True, exist_ok=False)
        atomic_json(out / "config.json", cfg)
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
    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=1e-4)
    scheduler = torch.optim.lr_scheduler.LambdaLR(opt, lambda step: curve(step, total))
    train_data = {i: encode(tok, rows[i]) for g in groups for i in g}
    valid = [encode(tok, r) for r in dev]
    first = 0
    history = []
    best = (-1, float("-inf"))
    stale = 0
    window = 0.0
    count = 0
    if resume:
        state = torch.load(last / "state.pt", weights_only=True, map_location="cpu")
        opt.load_state_dict(state["optimizer"])
        scheduler.load_state_dict(state["scheduler"])
        first = state["step"]
        history = state["history"]
        best = state["best"]
        stale = state["stale"]
        window, count = state["window"], state["count"]
        random.setstate(state["python"])
        torch.set_rng_state(state["cpu"])
        if torch.cuda.is_available():
            torch.cuda.set_rng_state_all(state["gpu"])
        if state["done"]:
            print("已完成")
            return
    model.print_trainable_parameters()
    print("steps", first, "→", total, "检查点", bounds, flush=True)
    for step in range(first + 1, total + 1):
        model.train()
        group = groups[step - 1]
        opt.zero_grad(set_to_none=True)
        for j in range(0, 8, micro):
            parts = losses(model, [train_data[i] for i in group[j : j + micro]], tok.eos_token_id)
            loss = sum(t.mean() for t in parts) / 8
            loss.backward()
            window += loss.item()
        count += 1
        torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        lr = opt.param_groups[0]["lr"]
        opt.step()
        scheduler.step()
        if step % 25 == 0:
            print(f"{step}/{total} loss={window / count:.4f} lr={lr:.2g}", flush=True)
        check = step in bounds or (cfg["size"] == "full" and step % 500 == 0)
        if not (check or step % 100 == 0 or step == pause):
            continue
        folder = out / f"step-{step:05d}"
        old = json.loads((out / "latest.json").read_text()) if (out / "latest.json").exists() else None
        model.save_pretrained(folder)
        if check:
            with torch.random.fork_rng():
                vloss = validate(model, valid, tok.eos_token_id, micro)
                macro = predict(model, tok, dev, folder, "dev")
            improved = (macro, -vloss) > best
            if improved:
                best = (macro, -vloss)
            stale = 0 if improved or step <= bounds[-2 if len(bounds) > 1 else 0] else stale + 1
            history.append([step, window / count, vloss, macro, lr])
            print(
                f"{step}/{total} train={window / count:.4f} dev={vloss:.4f} macro={macro:.2%}", flush=True
            )
            window, count = 0.0, 0
        done = step == total or bool(cfg["patience"] and stale >= cfg["patience"])
        state = dict(
            step=step,
            optimizer=opt.state_dict(),
            scheduler=scheduler.state_dict(),
            cpu=torch.get_rng_state(),
            gpu=torch.cuda.get_rng_state_all() if torch.cuda.is_available() else [],
            python=random.getstate(),
            best=best,
            stale=stale,
            window=window,
            count=count,
            history=history,
            done=done,
        )
        torch.save(state, folder / "state.pt")
        tmp = out / "metrics.tmp"
        with tmp.open("w", encoding="utf8", newline="") as f:
            w = csv.writer(f)
            w.writerow(["step", "train_loss", "dev_loss", "dev_macro", "lr"])
            w.writerows(history)
        tmp.replace(out / "metrics.csv")
        if check and improved:
            atomic_json(out / "best.json", dict(checkpoint=folder.name, macro=macro, dev_loss=vloss))
        atomic_json(out / "latest.json", dict(checkpoint=folder.name, evaluated=check, done=done))
        if old:
            import re

            if not re.fullmatch(r"step-[0-9]+", old["checkpoint"]):
                raise ValueError("无效的检查点路径")
            prior = out / old["checkpoint"]
            if prior.is_symlink() or prior.resolve().parent != out.resolve():
                raise ValueError("无效的检查点路径")
            (prior / "state.pt").unlink(missing_ok=True)
            if not old["evaluated"] and prior.name.startswith("step-"):
                for item in ("adapter_model.safetensors", "adapter_config.json", "README.md"):
                    (prior / item).unlink(missing_ok=True)
        if torch.cuda.is_available():
            print("peak GiB", round(torch.cuda.max_memory_allocated() / 2**30, 2), flush=True)
        if done or step == pause:
            return


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--arm", choices="ABC", default="A")
    ap.add_argument("--size", choices=["smoke", "pilot", "full"], default="pilot")
    ap.add_argument("--micro", type=int, choices=(1, 2, 4, 8), default=4)
    ap.add_argument("--passes", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--patience", type=int, default=0)
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--pause", type=int, default=0, help="Save and stop at this absolute update")
    ap.add_argument("--eval", choices=["history", "blind"])
    a = ap.parse_args()
    if a.passes < 2 or a.passes % 2 or a.patience < 0:
        ap.error("passes 应为正偶数，patience 非负")
    if not a.eval and not a.resume and a.out.exists():
        ap.error("目录已存在，如要续训请用 --resume")
    cuda = torch.cuda.is_available()
    dtype = torch.bfloat16 if cuda and torch.cuda.is_bf16_supported() else torch.float32
    print("cuda" if cuda else "cpu", dtype, flush=True)
    tok = AutoTokenizer.from_pretrained(a.base, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(a.base, local_files_only=True, dtype=dtype).to(
        "cuda" if cuda else "cpu"
    )
    if a.eval:
        best = a.out / json.loads((a.out / "best.json").read_text())["checkpoint"]
        cfg = json.loads((a.out / "config.json").read_text(encoding="utf8"))
        if str(a.base.resolve()) != cfg["base"]:
            ap.error("底座目录与训练时不符")
        if a.eval == "blind" and (
            cfg["size"] != "full" or not json.loads((a.out / "latest.json").read_text())["done"]
        ):
            ap.error("仅在正式训练完成、确定候选组之后运行盲测")
        if (best / (a.eval + ".csv")).exists():
            ap.error("该检查点已有此评测结果")
        model = PeftModel.from_pretrained(model, best)
        items = REG if a.eval == "history" else load("blind")
        print(best, a.eval, predict(model, tok, items, best, a.eval, 160 if a.eval == "history" else 64))
    else:
        cfg = dict(
            base=str(a.base.resolve()),
            arm=a.arm,
            micro=a.micro,
            size=a.size,
            seed=a.seed,
            passes=a.passes,
            patience=a.patience,
        )
        fit(model, tok, load("train"), load("dev"), a.out, cfg, a.resume, a.pause)


if __name__ == "__main__":
    main()
