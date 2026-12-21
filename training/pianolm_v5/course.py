import sys
from pathlib import Path
from random import Random
from collections import Counter

HERE = Path(__file__).resolve().parent
LIB = HERE if (HERE / "pianolm_v41").exists() else HERE.parent
sys.path.insert(0, str(LIB / "pianolm_v41"))
from tasks import datasets, grade as structured
from dataset import build
from experiment import grade

MODULES = {
    "基础识谱": 120,
    "音阶调式": 120,
    "音程和声": 160,
    "指法": 120,
    "节奏": 80,
    "技巧": 80,
    "纠错": 80,
    "多轮": 40,
}


def lessons():
    lessons = [
        s.split("|")
        for s in (HERE / "lessons.txt").read_text(encoding="utf8").splitlines()
        if s and not s.startswith("#")
    ]
    assert len(lessons) == 26
    train, review = [], []
    for n, (q, q2, first, check, follow, reply) in enumerate(lessons):

        def row(module, question, answer, history=None):
            return dict(module=module, question=question, answer=answer, history=history or [], scene=n)

        initial = first + check
        history = [dict(role="user", content=q), dict(role="assistant", content=initial)]
        pair = [row("技巧", q, initial), row("多轮", follow, reply, history)]
        if n >= 20:
            review.extend(pair)
            continue
        train.extend(
            pair
            + [
                row("技巧", q2, initial),
                row("技巧", q + "，只给第一步。", first),
                row("技巧", q2 + "，该怎样练习并检查效果？", initial),
                row("多轮", "怎么检查有没有进步？", check, history),
            ]
        )
    return train, review


def staff():
    # Treble and bass clef, bottom line through top line.
    for clef, start in [("高音", 4 * 7 + 2), ("低音", 2 * 7 + 4)]:
        for offset in range(9):
            i = start + offset
            note = "CDEFGAB"[i % 7] + str(i // 7)
            pos = f"第{offset // 2 + 1}" + ("间" if offset % 2 else "线")
            prefix = f"{clef}谱号，无升降记号，从下往上数，中央C为C4。"
            for q, a in [
                (f"{pos}是什么音？只写带组号音名。", note),
                (f"{note}在谱表什么位置？用第几线或第几间回答，数字用阿拉伯数字。", pos),
            ]:
                yield dict(
                    module="基础识谱",
                    question=prefix + q,
                    answer=a,
                    category="识谱",
                    format="text",
                    offset=offset,
                )


def harmony(keys):
    from engine import triad

    for k in keys:
        for i, role in [(1, "主"), (4, "下属"), (5, "属")]:
            chord = " ".join(triad(k, i))
            yield dict(
                module="音程和声",
                category="和声",
                format="notes",
                question=f"{k}大调的{role}三和弦原位，从低到高只写音名。",
                answer=chord,
            )


def make_data():
    rng = Random(5060)
    old = build()
    prev = datasets()
    train, review = lessons()
    sight = list(staff())
    train.extend(r for r in sight if r["offset"] not in (3, 6))

    def add(module, cat, n, task=None):
        pool = [r for r in old["train"] if r["category"] == cat and (not task or r["task"] == task)]
        train.extend(dict(r, module=module) for r in rng.sample(pool, n))

    add("基础识谱", "基础", 92)
    add("音阶调式", "调性", 120)
    for cat in ["音程", "和弦", "转位"]:
        add("音程和声", cat, 33)
    train.extend(harmony("C A B Gb Db Ab Eb".split()))
    train.extend(
        dict(r, module="音程和声")
        for r in rng.sample([r for r in prev["mixed"] if r["mode"] == "分步"], 40)
    )
    add("指法", "指法", 120)
    add("节奏", "节奏", 80)
    for t in ["纠正练习", "错音"]:
        add("纠错", "纠错", 40, t)
    assert Counter(r["module"] for r in train) == MODULES
    dev, test = [], []
    for module, cats in [
        ("基础识谱", ["基础"]),
        ("音阶调式", ["调性"]),
        ("音程和声", ["音程", "和弦", "转位"]),
        ("指法", ["指法"]),
        ("节奏", ["节奏"]),
        ("纠错", ["纠错"]),
    ]:
        pool = [dict(r, module=module) for r in old["dev"] if r["category"] in cats]
        rng.shuffle(pool)
        dev.extend(pool[:5])
        test.extend(pool[5:15])
    retention = [dict(r, module=s) for s in ["D", "transfer"] for r in prev[s] if r["mode"] == "分步"]
    return dict(
        train=train,
        dev=dev,
        test=test,
        reading=[r for r in sight if r["offset"] in (3, 6)],
        retention=retention,
        harmony=list(harmony(["D", "F", "G"])),
        review=review,
    )


def score(r, text):
    if "scene" in r:
        return None
    if r.get("mode") == "分步":
        return structured(r, text)["全对"]
    return grade(r, text)["correct"]
