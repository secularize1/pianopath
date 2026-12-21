"""Controlled continuation of V4.1. Never train on D, F, G, E or Bb inversion prompts."""

import re
import sys
from pathlib import Path
from random import Random

HERE = Path(__file__).resolve().parent
LIB = HERE if (HERE / "pianolm_v41").is_dir() else HERE.parent
sys.path.insert(0, str(LIB / "pianolm_v41"))
from tasks import datasets, norm, grade
from engine import DEG, triad
from dataset import build
from experiment import grade as legacy_grade

INDEX = "索引"
SKILLS = ("调性", "指法", "节奏", "音程")


def positions(i):
    return [(i - 1 + j) % 7 + 1 for j in (0, 2, 4)]


def indexed(row):
    i = DEG.index(row["degree"]) + 1
    f = row["fields"]
    fields = {
        "音阶": f["音阶"],
        "级数": row["degree"],
        "序号": str(i),
        "取音位置": " ".join(map(str, positions(i))),
        **f,
    }
    stem = row["question"].split("。按音阶")[0]
    q = (
        stem
        + "。按音阶、级数、序号、取音位置、根音、原位、转位、答案八行作答，每行用字段名和冒号开头。音阶写七音，级数用罗马数字，位置从1起算，转位写名称，答案从低到高。"
    )
    return dict(
        row,
        mode=INDEX,
        question=q,
        fields=fields,
        answer="\n".join(f"{k}：{v}" for k, v in fields.items()),
        seen_v4=False,
    )


def contrasts(k):
    for i, j in [(5, 6), (4, 6), (6, 5), (6, 4), (2, 7), (7, 2)]:
        a, b = DEG[i - 1], DEG[j - 1]

        def line(d):
            return f"{DEG[d - 1]}：{d}，{' '.join(triad(k, d))}"

        yield dict(
            key=k,
            mode="辨析",
            question=f"{k}大调中，比较 {a} 和 {b} 级三和弦。按题目顺序各写一行级数、序号和原位音名。",
            answer=line(i) + "\n" + line(j),
        )


def make_data():
    v = datasets()
    legacy = build()
    rng = Random(42)
    common = list(v["mixed"])
    for key in sorted({r["key"] for r in common}):
        common.extend(contrasts(key))
    old = []
    for j, cat in enumerate(SKILLS):
        pool = [
            r
            for r in legacy["train"]
            if r["category"] == cat and not r["explain"] and r["key"] not in ["E", "Bb", "F", "G", "D"]
        ]
        common.extend(dict(r, mode=cat) for r in rng.sample(pool, 16 if j < 2 else 15))
        old.extend(dict(r, mode=cat) for r in legacy["dev"] if r["category"] == cat)
    extra = [r for r in v["mixed"] if r["mode"] == "分步"]
    data = {"five": common + extra, "index": common + [indexed(r) for r in extra], "legacy": old}
    for s in ("dev", "transfer", "D"):
        data[s] = v[s] + [indexed(r) for r in v[s] if r["mode"] == "分步"]
    return data


def parse(text):
    pairs = []
    for line in text.strip().splitlines():
        kv = re.split("[:：]", line, 1)
        if len(kv) == 2:
            pairs.append((kv[0].strip(), norm(kv[1])))
    return [k for k, v in pairs], {k: v for k, v in pairs if sum(x == k for x, y in pairs) == 1}


def extract(text):
    """No reference answer or music engine is available to this display function."""
    a = parse(text)[1].get("答案", "").split()
    return (
        " ".join(a)
        if len(a) == len(set(a)) == 3 and all(re.fullmatch("[A-G](?:#{1,2}|b{1,2})?", n) for n in a)
        else None
    )


def score(r, text):
    if r["mode"] in SKILLS:
        return {"答案": legacy_grade(r, text)["correct"]}
    if r["mode"] not in ("分步", INDEX):
        return grade(r, text)
    names, got = parse(text)
    scores = grade(dict(r, mode="分步"), text)
    scores.update({k: got.get(k) == v for k, v in r["fields"].items()})
    scores["格式"] = names == list(r["fields"]) and len(names) == len(text.strip().splitlines())
    scores["全对"] = scores["格式"] and all(scores[k] for k in r["fields"])
    scores["可提取"] = extract(text) is not None
    scores["提取正确"] = extract(text) == r["fields"]["答案"]
    return scores
