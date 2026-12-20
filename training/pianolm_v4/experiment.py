"""Shared schedules, grading and experiment reporting. No GPU dependencies."""

import csv
import json
import random
import re
from collections import defaultdict

from dataset import DATA, PLAN, digest


def load(name):
    p = DATA / (name + ".jsonl")
    if not p.exists():
        raise FileNotFoundError("Run python dataset.py first")
    rows = list(map(json.loads, p.read_text(encoding="utf8").splitlines()))
    if digest(rows) != json.loads((DATA / "manifest.json").read_text())[name]:
        raise ValueError("Split changed: " + name)
    return rows


def sample(rows, factor):
    by = defaultdict(list)
    for i, r in enumerate(rows):
        by[r["category"]].append(i)
    return [i for cat in PLAN for i in by[cat][: len(by[cat]) // factor]]


def schedule(rows, mode, seed, small, passes):
    # First pass covers every selected question in all arms.
    rng = random.Random(seed)
    ids = sample(rows, 10 if small else 1)
    phases = [[i for i in ids if rows[i]["difficulty"] == p] for p in (1, 2, 3)]
    if mode == "A":
        seq = []
        for _ in range(passes):
            shuffled = ids.copy()
            rng.shuffle(shuffled)
            seq.extend(shuffled)
    else:
        seq = []
        old = []
        for phase in phases:
            for e in range(passes):
                part = phase.copy()
                rng.shuffle(part)
                if mode == "C" and old and e:
                    k = len(part) // 5
                    part[:k] = rng.choices(old, k=k)
                    rng.shuffle(part)
                seq.extend(part)
            old += phase
    boundaries = [sum(map(len, phases[:i])) * passes // 8 for i in (1, 2, 3)]
    assert len(seq) % 8 == 0 and len(seq) == len(ids) * passes
    return [seq[i : i + 8] for i in range(0, len(seq), 8)], boundaries


def grade(r, reply):
    def norm(s):
        return s.strip().rstrip("。").replace("♯", "#").replace("♭", "b")

    ref = r["answer"]
    val = norm(reply)
    scores = {"exact": reply.strip() == ref, "correct": val == norm(ref)}
    if r.get("format") == "notes":
        a = ref.split()
        b = re.split(r"[、,，\s]+", val)
        ok = all(re.fullmatch("[A-G](?:#{1,2}|b{1,2})?", n) for n in b)
        same = ok and len(a) == len(b)
        letters = same and [n[0] for n in a] == [n[0] for n in b]
        scores.update(
            correct=ok and a == b,
            count_ok=same,
            first_ok=ok and a[0] == b[0],
            letters_ok=letters,
            accidental_only=letters and a != b,
        )
        if r["category"] in ("和弦", "转位", "综合") and len(a) >= 3:
            scores["tones_ok"] = same and sorted(a) == sorted(b)
    return scores


def report(rows, folder, name):
    groups = defaultdict(list)
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / (name + ".jsonl")).open("w", encoding="utf8") as f:
        for row in rows:
            groups[row["category"]].append(row)
            print(json.dumps(row, ensure_ascii=False), file=f)
    macro = []
    with (folder / (name + ".csv")).open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(
            ["类别", "题数", "严格命中", "规范化命中", "命中率", "仅升降号错", "输出达上限或非预期结束"]
        )
        for key, items in groups.items():
            hits = sum(x["correct"] for x in items)
            macro.append(hits / len(items))
            w.writerow(
                [
                    key,
                    len(items),
                    sum(x["exact"] for x in items),
                    hits,
                    round(macro[-1], 5),
                    sum(x.get("accidental_only", False) for x in items),
                    sum(not x["ended"] for x in items),
                ]
            )
    return sum(macro) / len(macro)
