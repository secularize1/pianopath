"""Offline V4.2 training and paired evaluation."""

import argparse
import gc
import json
import zipfile
from collections import defaultdict
from pathlib import Path

import torch
from peft import PeftModel
from transformers import AutoTokenizer, AutoModelForCausalLM
from curriculum import make_data, extract, score, INDEX
from run import fit, atomic_json, prompt


@torch.inference_mode()
def predict(model, tok, items, path, name, micro):
    model.eval()
    rows = []
    for mode in dict.fromkeys(r["mode"] for r in items):
        group = [r for r in items if r["mode"] == mode]
        for start in range(0, len(group), micro):
            batch = group[start : start + micro]
            seq = [prompt(tok, r["question"]) for r in batch]
            width = max(map(len, seq))
            ids = torch.tensor(
                [[tok.eos_token_id] * (width - len(x)) + x for x in seq], device=model.device
            )
            mask = torch.tensor(
                [[0] * (width - len(x)) + [1] * len(x) for x in seq], device=model.device
            )
            limit = {INDEX: 128, "分步": 96}.get(mode, 48)
            y = model.generate(
                input_ids=ids,
                attention_mask=mask,
                do_sample=False,
                max_new_tokens=limit,
                pad_token_id=tok.eos_token_id,
            )
            for r, out in zip(batch, y[:, width:].tolist()):
                text = tok.decode(out, skip_special_tokens=True).strip()
                row = dict(r, output=text, scores=score(r, text))
                if mode in (INDEX, "分步"):
                    row["display"] = extract(text)
                rows.append(row)
    with (path / (name + ".jsonl")).open("w", encoding="utf8") as f:
        for row in rows:
            print(json.dumps(row, ensure_ascii=False), file=f)
    return (
        sum(r["scores"]["提取正确"] for r in rows) / len(rows)
        if all("display" in r for r in rows)
        else None
    )


def evaluate(model, tok, data, path, micro, smoke):
    path.mkdir(parents=True, exist_ok=True)
    summary = {}
    for s in ("dev", "transfer", "D", "legacy"):
        rows = data[s]
        if smoke:
            rows = [
                next(r for r in rows if r["mode"] == m) for m in dict.fromkeys(r["mode"] for r in rows)
            ]
        predict(model, tok, rows, path, s, micro)
        buckets = defaultdict(list)
        for line in (path / (s + ".jsonl")).read_text(encoding="utf8").splitlines():
            r = json.loads(line)
            mode = r["mode"]
            for k, v in r["scores"].items():
                buckets[mode + "/" + k].append(v)
            if "display" in r:
                buckets[mode + "/" + r["degree"] + "级正确"].append(r["scores"]["提取正确"])
        summary[s] = {k: f"{sum(v)}/{len(v)}" for k, v in buckets.items()}
        print(
            s,
            {k: v for k, v in summary[s].items() if k.endswith(("/答案", "/全对", "/提取正确"))},
            flush=True,
        )
    atomic_json(path / "scores.json", summary)
    return summary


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
    adapters = {"V4": a.v4, "Mixed": a.init}
    for arm in ["index"] if a.smoke else ["five", "index"]:
        mode = "分步" if arm == "five" else INDEX
        dev = [r for r in data["dev"] if r["mode"] == mode]
        path = root / arm
        if path.exists() and not (path / "latest.json").exists():
            raise RuntimeError("首个检查点未保存，请修改 TAG 重跑")
        print(arm, "按验证集提取正确率选优", flush=True)
        fit(
            base(),
            tok,
            data[arm],
            dev,
            path,
            dict(cfg, arm=arm),
            resume=path.exists(),
            evaluator=predict,
            metric="extracted",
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
    target = root / ("V42-smoke.zip" if a.smoke else "V42-full.zip")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for arm in adapters:
            for name in ["dev.jsonl", "transfer.jsonl", "D.jsonl", "legacy.jsonl", "scores.json"]:
                z.write(reports / arm / name, f"reports/{arm}/{name}")
            if arm in ("five", "index"):
                for name in ["metrics.csv", "best.json"]:
                    z.write(root / arm / name, f"{arm}/{name}")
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
        raise ValueError("V4 和 V4.1 路径相同")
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
