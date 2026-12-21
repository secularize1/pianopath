"""V4.1 isolates the effect of asking for five explicit fields."""

import sys, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str((HERE if (HERE / "pianolm_v4").exists() else HERE.parent) / "pianolm_v4"))
from engine import KEYS, DEG, POS, scale, triad
from dataset import build

FIELDS = ["音阶", "根音", "原位", "转位", "答案"]


def task(k, i, p, mode, variant=0):
    notes = scale(k)
    raw = " ".join(triad(k, i))
    final = " ".join(triad(k, i, p))
    fields = dict(zip(FIELDS, [" ".join(notes), notes[i - 1], raw, POS[p], final]))
    title = f"{k}大调的 {DEG[i - 1]} 级三和弦{POS[p]}"
    stem = [
        title,
        f"在{k}大调中，把 {DEG[i - 1]} 级三和弦排成{POS[p]}",
        f"请写出{k}大调 {DEG[i - 1]} 级的{POS[p]}三和弦",
        f"我要在{k}大调弹 {DEG[i - 1]} 级三和弦，用{POS[p]}",
    ][variant]
    q = stem + "，从低到高只写音名。"
    a = final
    if mode == "分步":
        q = (
            stem
            + "。按音阶、根音、原位、转位、答案五行作答，每行用字段名和冒号开头。音阶写七音，转位写名称，答案从低到高。"
        )
        a = "\n".join(f"{f}：{v}" for f, v in fields.items())
    elif mode == "补充原位":
        q = f"已知原位为 {raw}。" + q
    elif mode == "仅列原位":
        q = f"原位为 {raw}，{POS[p]}怎么排列？"
    elif mode == "纠错":
        wrong = " ".join(triad(k, i, 3 - p))
        q = f"有人把{title}写成 {wrong}。请纠正，从低到高只写音名。"
    elif mode == "原位":
        q = f"{k}大调的 {DEG[i - 1]} 级三和弦原位，从低到高只写音名。"
        a = raw
    elif mode == "根音":
        q = f"{k}大调的 {DEG[i - 1]} 级三和弦的根音是什么？只写音名。"
        a = notes[i - 1]
    elif mode == "音阶":
        q = f"{k}大调音阶上行，七音不重复，依次写音名。"
        a = fields["音阶"]
    return dict(key=k, degree=DEG[i - 1], p=p, mode=mode, question=q, answer=a, fields=fields)


def datasets():
    old = build()["train"]
    groups = {r["group"] for r in old}
    known = {r["question"] for r in old}
    sets = {s: [] for s in ("short", "mixed", "dev", "transfer", "D")}
    excluded = {tuple(triad("D", i)) for i in range(1, 8)}
    for k in KEYS:
        for i, d in enumerate(DEG, 1):
            if not all("综合|" + str((k, d, p)) in groups for p in (1, 2)):
                continue
            for p in (1, 2):

                def make(m, v=0):
                    return task(k, i, p, m, v)

                if k == "D":
                    sets["D"].extend(make(m) for m in ["原问法", "补充原位", "仅列原位", "分步"])
                elif k in ("E", "Bb"):
                    sets["dev"].extend([make("原问法"), make("分步")])
                elif k in ("F", "G"):
                    sets["transfer"].extend([make("原问法", 3), make("分步", 3)])
                else:
                    common = [make("原问法"), make("纠错")]
                    if tuple(triad(k, i)) not in excluded:
                        common.append(make("仅列原位"))
                    if p == 1:
                        common.append(make("根音"))
                        if "综合|" + str((k, d, 0)) in groups:
                            common.append(make("原位"))
                    for arm in ("short", "mixed"):
                        sets[arm].extend(
                            common + [make("分步" if arm == "mixed" else "原问法", v) for v in (1, 2)]
                        )
        if k not in ("D", "E", "Bb", "F", "G"):
            for arm in ("short", "mixed"):
                sets[arm].append(task(k, 1, 1, "音阶"))
    for rows in sets.values():
        for r in rows:
            r["seen_v4"] = r["question"] in known
    return sets


def norm(s):
    return " ".join(s.replace("♯", "#").replace("♭", "b").split())


def grade(r, s):
    if r["mode"] != "分步":
        return {"答案": norm(s) == r["answer"]}
    pairs = []
    for line in s.strip().splitlines():
        parts = re.split("[:：]", line, 1)
        if len(parts) == 2:
            pairs.append((parts[0].strip(), norm(parts[1])))
    got = {k: v for k, v in pairs if sum(a == k for a, b in pairs) == 1}
    ok = {k: got.get(k) == v for k, v in r["fields"].items()}
    ok["格式"] = [a for a, b in pairs] == FIELDS and len(s.strip().splitlines()) == 5
    ok["全对"] = all(ok.values())
    raw = got.get("原位", "").split()
    p = r["p"]
    ok["按所写原位转对"] = (
        len(set(raw)) == len(raw) == 3
        and all(re.fullmatch("[A-G][#b]?", x) for x in raw)
        and raw[p:] + raw[:p] == got.get("答案", "").split()
    )
    return ok
