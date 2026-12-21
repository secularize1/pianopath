"""Isolated offline paired experiment. Reuse the V5 evaluator."""

import argparse, gc, json, zipfile, os
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
from bank import make, sample, digest
from run5 import evaluate, predict, review_sheet, SPLITS
from run import fit, atomic_json
import torch
from peft import LoraConfig, get_peft_model, PeftModel
from transformers import AutoTokenizer, AutoModelForCausalLM


def fresh(base):
    return get_peft_model(
        base,
        LoraConfig(
            r=8,
            lora_alpha=16,
            lora_dropout=0.05,
            task_type="CAUSAL_LM",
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


def report(root, arms, smoke):
    folder = root / "reports"
    summary = {}
    for a in arms:
        r = folder / a
        summary[a] = json.loads((r / "scores.json").read_text(encoding="utf8"))
        reviews = list(map(json.loads, (r / "review.jsonl").read_text(encoding="utf8").splitlines()))
        turns = [t for t in reviews if t["history"]]
        copied = sum(bool(t["output"]) and t["output"] in t["history"][-1]["content"] for t in turns)
        summary[a]["追问"] = {"直接复述": f"{copied}/{len(turns)}"}
    atomic_json(folder / "summary.json", summary)
    review_sheet(folder, arms)
    target = root / ("V51-smoke.zip" if smoke else "V51-" + root.name + ".zip")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for a in arms:
            for name in [s + ".jsonl" for s in SPLITS] + ["scores.json"]:
                z.write(folder / a / name, "reports/" + a + "/" + name)
            if (root / a / "metrics.csv").exists():
                for f in ["metrics.csv", "best.json"]:
                    z.write(root / a / f, a + "/" + f)
        for name in ["summary.json", "review.csv", "key.json"]:
            z.write(folder / name, "reports/" + name)
        z.write(root / "plan.json", "plan.json")
    print(target.resolve())
    return target


def experiment(root, bases, loader, micro=1, n=1150, smoke=False):
    data = make()
    train = sample(data["train"], n)
    root.mkdir(parents=True, exist_ok=True)
    arms = [name for k in bases for name in (k + "-base", k + "-lora")]
    plan = dict(
        seed=42,
        micro=micro,
        count=len(train),
        size="smoke" if smoke else "full",
        passes=1,
        arms=arms,
        bank=digest(data),
        train_hash=digest(train),
    )
    path = root / "plan.json"
    if path.exists() and json.loads(path.read_text()) != plan:
        raise ValueError("配置变化，请更改 TAG")
    atomic_json(path, plan)
    for label, location in bases.items():
        print(label, flush=True)
        tok, base = loader(location)
        out = root / (label + "-lora")
        cfg = dict(plan, base=str(location.resolve()))
        if out.exists() and not (out / "latest.json").exists():
            raise RuntimeError("未写入首个检查点，改 TAG 重试")
        fit(
            base(),
            tok,
            train,
            data["dev"],
            out,
            cfg,
            resume=out.exists(),
            evaluator=predict,
            metric="accuracy",
            initialize=fresh,
        )
        best = out / json.loads((out / "best.json").read_text())["checkpoint"]
        gc.collect()
        torch.cuda.empty_cache()
        for suffix in ("-base", "-lora"):
            arm = label + suffix
            model = base()
            if suffix == "-lora":
                model = PeftModel.from_pretrained(model, best, local_files_only=True)
            print("评估", arm, flush=True)
            evaluate(model, tok, data, root / "reports" / arm, micro, smoke)
            del model
            gc.collect()
            torch.cuda.empty_cache()
    return report(root, arms, smoke)


def local(path):
    tok = AutoTokenizer.from_pretrained(path, local_files_only=True)

    def load():
        m = AutoModelForCausalLM.from_pretrained(path, dtype=torch.bfloat16, local_files_only=True).to(
            "cuda"
        )
        m.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        return m

    return tok, load


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--small", type=Path, required=True)
    p.add_argument("--large", type=Path)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--micro", type=int, choices=[1, 2, 4], default=1)
    p.add_argument("--n", type=int, choices=[1150, 11500], default=1150)
    p.add_argument("--smoke", action="store_true")
    a = p.parse_args()
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("使用支持 BF16 的本机 CUDA 内核")
    bases = {"0.6B": a.small}
    if a.large:
        if a.large.resolve() == a.small.resolve():
            raise ValueError("两个底座路径重复")
        bases["1.7B"] = a.large
    experiment(a.out, bases, local, a.micro, a.n, a.smoke)
