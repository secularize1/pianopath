"""Offline V5 training and paired evaluation."""

import argparse
import gc
import json
import zipfile
from collections import defaultdict
from pathlib import Path

import torch
from peft import PeftModel
from transformers import AutoTokenizer, AutoModelForCausalLM
from course import make_data, score
import csv, random
from run import fit, atomic_json, prompt


@torch.inference_mode()
def predict(model, tok, items, path, name, micro):
    model.eval()
    rows = []
    for mode in dict.fromkeys(r["module"] for r in items):
        group = [r for r in items if r["module"] == mode]
        for start in range(0, len(group), micro):
            batch = group[start : start + micro]
            seq = [prompt(tok, r["question"], r.get("history", ())) for r in batch]
            width = max(map(len, seq))
            ids = torch.tensor(
                [[tok.eos_token_id] * (width - len(x)) + x for x in seq], device=model.device
            )
            mask = torch.tensor(
                [[0] * (width - len(x)) + [1] * len(x) for x in seq], device=model.device
            )
            limit = 144 if name == "review" else 96 if name == "retention" else 48
            y = model.generate(
                input_ids=ids,
                attention_mask=mask,
                do_sample=False,
                max_new_tokens=limit,
                pad_token_id=tok.eos_token_id,
            )
            for r, out in zip(batch, y[:, width:].tolist()):
                text = tok.decode(out, skip_special_tokens=True).strip()
                rows.append(dict(r, output=text, correct=score(r, text)))
    with (path / (name + ".jsonl")).open("w", encoding="utf8") as f:
        for row in rows:
            print(json.dumps(row, ensure_ascii=False), file=f)
    if name != "review":
        return sum(r["correct"] for r in rows) / len(rows)


SPLITS = ["dev", "test", "reading", "harmony", "retention", "review"]


def evaluate(model, tok, data, path, micro, smoke):
    path.mkdir(parents=True, exist_ok=True)
    summary = {}
    for s in SPLITS:
        predict(model, tok, data[s][:2] if smoke else data[s], path, s, micro)
        if s == "review":
            continue
        buckets = defaultdict(list)
        for line in (path / (s + ".jsonl")).read_text(encoding="utf8").splitlines():
            r = json.loads(line)
            buckets[r["module"]].append(r["correct"])
            buckets["总计"].append(r["correct"])
        summary[s] = {k: f"{sum(v)}/{len(v)}" for k, v in buckets.items()}
        print(s, summary[s], flush=True)
    atomic_json(path / "scores.json", summary)
    return summary


def review_sheet(reports, adapters):
    rng = random.Random(508)
    key = {}
    rows = []
    for arm in adapters:
        for n, line in enumerate(
            (reports / arm / "review.jsonl").read_text(encoding="utf8").splitlines()
        ):
            rows.append((n, arm, json.loads(line)))
    rng.shuffle(rows)
    with (reports / "review.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            [
                "编号",
                "场景",
                "历史对话",
                "学生",
                "模型回答",
                "参考要点",
                "事实正确",
                "练习可行",
                "回应问题",
                "安全",
                "备注",
            ]
        )
        for i, (n, arm, r) in enumerate(rows, 1):
            key[str(i)] = arm
            hist = "\n".join(t["role"] + " " + t["content"] for t in r["history"])
            out = r["output"]
            if out.lstrip().startswith(("=", "+", "-", "@")):
                out = "'" + out
            w.writerow([i, n + 1, hist, r["question"], out, r["answer"]] + [""] * 5)
    atomic_json(reports / "key.json", key)


def run_experiment(a, tok, base):
    data = make_data()
    root = a.out
    root.mkdir(parents=True, exist_ok=True)
    cfg = dict(
        seed=42,
        micro=a.micro,
        passes=2,
        size="smoke" if a.smoke else "full",
        init=str(Path(a.init).resolve()),
        base=str(Path(a.base).resolve()),
        v4=str(Path(a.v4).resolve()),
    )
    settings = root / "settings.json"
    if settings.exists() and json.loads(settings.read_text(encoding="utf8")) != cfg:
        raise ValueError("设置变化，请修改 TAG")
    atomic_json(settings, cfg)
    adapters = {"V4": a.v4, "Five": a.init}
    for arm in ["fromFive"] if a.smoke else ["fromV4", "fromFive"]:
        dev = data["dev"]
        start = a.v4 if arm == "fromV4" else a.init
        path = root / arm
        if path.exists() and not (path / "latest.json").exists():
            raise RuntimeError("首个检查点未保存，请修改 TAG 重跑")
        print(arm, "按验证集客观题正确率选优", flush=True)
        fit(
            base(),
            tok,
            data["train"],
            dev,
            path,
            dict(cfg, arm=arm, init=str(start.resolve())),
            resume=path.exists(),
            evaluator=predict,
            metric="accuracy",
        )
        adapters[arm] = path / json.loads((path / "best.json").read_text())["checkpoint"]
        gc.collect()
        torch.cuda.empty_cache()
    reports = root / "reports"
    summary = {}
    for arm, adapter in adapters.items():
        print("评估", arm, flush=True)
        model = PeftModel.from_pretrained(base(), adapter, local_files_only=True)
        summary[arm] = evaluate(model, tok, data, reports / arm, a.micro, a.smoke)
        del model
        gc.collect()
        torch.cuda.empty_cache()
    atomic_json(reports / "summary.json", summary)
    review_sheet(reports, adapters)
    target = root / ("V5-smoke.zip" if a.smoke else "V5-full.zip")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for arm in adapters:
            for name in [s + ".jsonl" for s in SPLITS] + ["scores.json"]:
                z.write(reports / arm / name, f"reports/{arm}/{name}")
            if arm in ("fromV4", "fromFive"):
                for name in ["metrics.csv", "best.json"]:
                    z.write(root / arm / name, f"{arm}/{name}")
        for name in ["review.csv", "key.json"]:
            z.write(reports / name, "reports/" + name)
        z.write(reports / "summary.json", "reports/summary.json")
    print(target.resolve())


def main():
    p = argparse.ArgumentParser()
    for name in ("base", "v4", "init", "out"):
        p.add_argument("--" + name, type=Path, required=True)
    p.add_argument("--micro", type=int, choices=[1, 2, 4, 8], default=4)
    p.add_argument("--smoke", action="store_true")
    a = p.parse_args()
    for path in [a.v4, a.init]:
        for name in ("adapter_config.json", "adapter_model.safetensors"):
            if not (path / name).is_file():
                raise FileNotFoundError(path / name)
    if a.init.resolve() == a.v4.resolve():
        raise ValueError("V4 和 V4.2 路径相同")
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():
        raise RuntimeError("需要支持 BF16 的 CUDA 设备，请检查内核")
    tok = AutoTokenizer.from_pretrained(a.base, local_files_only=True)

    def base():
        return AutoModelForCausalLM.from_pretrained(
            a.base, local_files_only=True, dtype=torch.bfloat16
        ).to("cuda")

    run_experiment(a, tok, base)


if __name__ == "__main__":
    main()
