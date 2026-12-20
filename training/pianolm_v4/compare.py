"""Summarize each arm's development performance and export reports without weights."""

import argparse
import csv
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def compare(folder):
    result = []
    with ZipFile(folder / "reports.zip", "w", ZIP_DEFLATED) as z:
        for arm in "ABC":
            root = folder / arm
            if not (root / "best.json").exists():
                continue
            best = json.loads((root / "best.json").read_text())
            selected = root / best["checkpoint"]
            if selected.resolve().parent != root.resolve():
                raise ValueError(selected)
            items = list(
                map(
                    json.loads,
                    (selected / "dev.jsonl").read_text(encoding="utf8").splitlines(),
                )
            )
            hits = sum(r["correct"] for r in items)
            count = sum(r.get("accidental_only", False) for r in items)
            done = json.loads((root / "latest.json").read_text())["done"]
            result.append(
                [
                    arm,
                    done,
                    selected.name,
                    len(items),
                    hits,
                    round(best["macro"], 5),
                    round(best["dev_loss"], 5),
                    count,
                ]
            )
            for path in [
                root / "metrics.csv",
                root / "best.json",
                root / "config.json",
                *selected.glob("*.csv"),
                *selected.glob("*.jsonl"),
            ]:
                if path.is_file() and not path.is_symlink():
                    z.write(path, path.relative_to(folder))
        with (folder / "comparison.csv").open(
            "w", encoding="utf-8-sig", newline=""
        ) as f:
            w = csv.writer(f)
            w.writerow(
                [
                    "组别",
                    "完成",
                    "最佳检查点",
                    "开发题数",
                    "正确数",
                    "分类平均准确率",
                    "验证损失",
                    "仅升降号错误",
                ]
            )
            w.writerows(result)
        z.write(folder / "comparison.csv", "comparison.csv")
    print(folder / "reports.zip")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("folder", type=Path)
    compare(p.parse_args().folder)
