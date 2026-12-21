import argparse, csv, gc, json, random, zipfile
from pathlib import Path
from collections import defaultdict
from tasks import datasets, grade
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import PeftModel
from train import prompt, encode, losses, validate, atomic_json, curve, SYSTEM, digest


@torch.inference_mode()
def predict(model, tok, items, path, name, micro):
    model.eval()
    records = []
    for mode in dict.fromkeys(r["mode"] for r in items):
        rows = [r for r in items if r["mode"] == mode]
        for j in range(0, len(rows), micro):
            batch = rows[j : j + micro]
            seq = [prompt(tok, r["question"]) for r in batch]
            width = max(map(len, seq))
            x = torch.tensor(
                [[tok.eos_token_id] * (width - len(s)) + s for s in seq], device=model.device
            )
            mask = torch.tensor(
                [[0] * (width - len(s)) + [1] * len(s) for s in seq], device=model.device
            )
            y = model.generate(
                input_ids=x,
                attention_mask=mask,
                do_sample=False,
                max_new_tokens=96 if mode == "分步" else 24,
                pad_token_id=tok.eos_token_id,
            )
            for r, ids in zip(batch, y[:, width:].tolist()):
                output = tok.decode(ids, skip_special_tokens=True).strip()
                records.append(dict(**r, output=output, scores=grade(r, output)))
    with (path / (name + ".jsonl")).open("w", encoding="utf8") as f:
        for r in records:
            print(json.dumps(r, ensure_ascii=False), file=f)
    return sum(r["scores"]["答案"] for r in records) / len(records)


def fit(base, tok, rows, dev, out, cfg, resume=False, pause=0, *, evaluator=predict, metric="direct", initialize=None):
    seed = cfg["seed"]
    random.seed(seed)
    torch.manual_seed(seed)
    groups, bounds = [], []
    rng = random.Random(seed)
    for _ in range(cfg["passes"]):
        order = list(range(len(rows)))
        rng.shuffle(order)
        groups.extend(order[i : i + 8] for i in range(0, len(order), 8))
        bounds.append(len(groups))
    if cfg["size"] == "smoke":
        longest = sorted(range(len(rows)), key=lambda i: len(encode(tok, rows[i])[0]), reverse=True)[
            :24
        ]
        groups = [longest[i : i + 8] for i in range(0, 24, 8)]
        dev = dev[:2]
        bounds = [3]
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
        if initialize is None:
            model = PeftModel.from_pretrained(base, cfg["init"], is_trainable=True, local_files_only=True)
        else:
            model = initialize(base)
    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=5e-5)
    scheduler = torch.optim.lr_scheduler.LambdaLR(opt, lambda step: curve(step, total))
    train_data = {i: encode(tok, rows[i]) for g in groups for i in g}
    print("监督 token 总数", sum(sum(x != -100 for x in train_data[i][1]) for g in groups for i in g))
    valid = [encode(tok, r) for r in dev]
    first = 0
    history = []
    best = (-1, float("-inf"))
    window = 0.0
    count = 0
    if resume:
        state = torch.load(last / "state.pt", weights_only=True, map_location="cpu")
        opt.load_state_dict(state["optimizer"])
        scheduler.load_state_dict(state["scheduler"])
        first = state["step"]
        history = state["history"]
        best = state["best"]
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
        for j in range(0, len(group), micro):
            parts = losses(model, [train_data[i] for i in group[j : j + micro]], tok.eos_token_id)
            loss = sum(t.mean() for t in parts) / len(group)
            loss.backward()
            window += loss.item()
        count += 1
        torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        lr = opt.param_groups[0]["lr"]
        opt.step()
        scheduler.step()
        if step % 25 == 0:
            print(f"{step}/{total} loss={window / count:.4f} lr={lr:.2g}", flush=True)
        check = step in bounds
        if not (check or step % 100 == 0 or step == pause):
            continue
        folder = out / f"step-{step:05d}"
        old = json.loads((out / "latest.json").read_text()) if (out / "latest.json").exists() else None
        model.save_pretrained(folder)
        if check:
            with torch.random.fork_rng():
                vloss = validate(model, valid, tok.eos_token_id, micro)
                direct = evaluator(model, tok, dev, folder, "dev", micro)
            improved = (direct, -vloss) > best
            if improved:
                best = (direct, -vloss)
            history.append([step, window / count, vloss, direct, lr])
            print(
                f"{step}/{total} train={window / count:.4f} dev={vloss:.4f} {metric}={direct:.2%}",
                flush=True,
            )
            window, count = 0.0, 0
        done = step == total
        state = dict(
            step=step,
            optimizer=opt.state_dict(),
            scheduler=scheduler.state_dict(),
            cpu=torch.get_rng_state(),
            gpu=torch.cuda.get_rng_state_all() if torch.cuda.is_available() else [],
            python=random.getstate(),
            best=best,
            window=window,
            count=count,
            history=history,
            done=done,
        )
        torch.save(state, folder / "state.pt")
        tmp = out / "metrics.tmp"
        with tmp.open("w", encoding="utf8", newline="") as f:
            w = csv.writer(f)
            w.writerow(["step", "train_loss", "dev_loss", f"dev_{metric}", "lr"])
            w.writerows(history)
        tmp.replace(out / "metrics.csv")
        if check and improved:
            atomic_json(out / "best.json", {"checkpoint": folder.name, metric: direct, "dev_loss": vloss})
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


def evaluate(model, tok, data, path, micro, smoke):
    path.mkdir(exist_ok=True, parents=True)
    summary = {}
    for split in ("dev", "transfer", "D"):
        predict(model, tok, data[split][: 4 if smoke else None], path, split, micro)
        scores = defaultdict(list)
        for line in (path / (split + ".jsonl")).read_text(encoding="utf8").splitlines():
            r = json.loads(line)
            for field, value in r["scores"].items():
                scores[r["mode"] + "/" + field].append(value)
            if split == "D" and r["mode"] == "原问法":
                scores["V4见过" if r["seen_v4"] else "V4未见原问法"].append(r["scores"]["答案"])
        summary[split] = {k: f"{sum(v)}/{len(v)}" for k, v in scores.items()}
        print(split, summary[split])
    atomic_json(path / "scores.json", summary)
    return summary


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--base", required=True)
    p.add_argument("--init", required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--micro", type=int, choices=[1, 2, 4, 8], default=4)
    p.add_argument("--smoke", action="store_true")
    a = p.parse_args()
    assert (Path(a.init) / "adapter_model.safetensors").is_file(), a.init
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("需要支持 BF16 的 CUDA 设备，请检查 Notebook 内核")
    tok = AutoTokenizer.from_pretrained(a.base, local_files_only=True)

    def base():
        return AutoModelForCausalLM.from_pretrained(
            a.base, local_files_only=True, dtype=torch.bfloat16
        ).to("cuda")

    data = datasets()
    dev = [r for r in data["dev"] if r["mode"] == "原问法"]
    root = a.out
    root.mkdir(exist_ok=True, parents=True)
    cfg = dict(
        seed=42,
        micro=a.micro,
        passes=3,
        size="smoke" if a.smoke else "full",
        init=str(Path(a.init).resolve()),
        base=str(Path(a.base).resolve()),
    )
    if (root / "settings.json").exists() and json.loads(
        (root / "settings.json").read_text(encoding="utf8")
    ) != cfg:
        raise ValueError("参数已变化，请更换输出目录")
    atomic_json(root / "settings.json", cfg)
    adapters = {"V4": a.init}
    for arm in ["mixed"] if a.smoke else ["short", "mixed"]:
        path = root / arm
        print(arm, len(data[arm]))
        if path.exists() and not (path / "latest.json").exists():
            raise RuntimeError("尚无完整检查点，请换一个实验目录名后重跑")
        fit(base(), tok, data[arm], dev, path, dict(**cfg, arm=arm), resume=path.exists())
        adapters[arm] = path / json.loads((path / "best.json").read_text())["checkpoint"]
        gc.collect()
        torch.cuda.empty_cache()
    result = {}
    for arm, adapter in adapters.items():
        print("评估", arm)
        model = PeftModel.from_pretrained(base(), adapter, local_files_only=True)
        result[arm] = evaluate(model, tok, data, root / "reports" / arm, a.micro, a.smoke)
        del model
        gc.collect()
        torch.cuda.empty_cache()
    atomic_json(root / "reports" / "summary.json", result)
    with zipfile.ZipFile(root / "reports.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for file in (root / "reports").rglob("*.*"):
            if file.suffix in (".json", ".jsonl"):
                z.write(file, file.relative_to(root))
        for name in ("metrics.csv", "best.json"):
            for file in root.glob("*/" + name):
                z.write(file, file.relative_to(root))
    print(root / "reports.zip")


if __name__ == "__main__":
    main()
