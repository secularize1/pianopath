"""Build a reproducible candidate bank. No downloads or model required."""

from pathlib import Path
import sys, json, random
from collections import Counter

HERE = Path(__file__).resolve().parent
LIB = HERE if (HERE / "pianolm_v5").is_dir() else HERE.parent
sys.path.insert(0, str(LIB / "pianolm_v5"))
import course
from dataset import build, digest
from engine import KEYS, scale

TARGET = dict(
    zip(
        "基础识谱 音阶调式 音程和声 指法 节奏 技巧 纠错 多轮 安全".split(),
        [1500, 1500, 2000, 1000, 1000, 2000, 1000, 1000, 500],
    )
)


def item(m, q, a, group, history=None):
    return dict(module=m, question=q, answer=a, group=group, history=history or [])


def dialog(q, a):
    return [dict(role="user", content=q), dict(role="assistant", content=a)]


def scenes():
    def read(p):
        return [
            x.split("|")
            for x in p.read_text(encoding="utf8").splitlines()
            if x and not x.startswith("#")
        ]

    for i, (q, q2, a, check, f, b) in enumerate(
        read(LIB / "pianolm_v5" / "lessons.txt")[:20] + read(HERE / "extra.txt")
    ):
        g = f"课堂{i}"
        for question, ans in [
            (q, a + check),
            (q2, a + check),
            (q + "，只说第一步。", a),
            (q2 + "，请给我一步练习和检查方法。", a + check),
        ]:
            yield item("技巧", question, ans, g)
        yield item("多轮", f, b, g, dialog(q, a + check))


def patterns():
    for k in KEYS:
        for i in range(7):
            for sign in (1, -1):
                notes = [scale(k)[(i + sign * j) % 7] for j in range(5)]
                n = " ".join(notes)
                title = f"{k}大调从第{i + 1}级{'上行' if sign == 1 else '下行'}的五音片段 {n}"
                yield title, notes


def exercises(title, t):
    a, b, c, d, e = t
    return [
        (
            "换到第三音时会停",
            f"把 {b} 到 {c} 单独慢弹，再接上 {d}。先听这三个音的间距是否相同，再从 {a} 开始。",
        ),
        (
            "最后一个音经常抢",
            f"循环 {c} {d} {e}，每个音对齐一次慢拍。让 {d} 保持足够时值，检查 {e} 是否提前。",
        ),
        ("起音很重", f"先贴键轻弹 {a}，再用同样的力度接 {b}。录音检查第一音是否突然突出。"),
        ("想练连奏", f"先不用踏板，{b} 落下时放开 {a}。听有没有空隙或明显重叠，再把这种交接带到 {c}。"),
        (
            "想练断奏",
            f"先在 {a} 轻弹两个短音，及时放键。再弹 {a} {b} {c}，让音与音之间有清楚的间隙，手腕保持自然。",
        ),
        ("想练渐强", f"从 {a} 轻声开始，在 {c} 到中等力度，逐步走向 {e}。用节拍器检查有没有越弹越快。"),
        (
            "想练渐弱",
            f"先试出 {e} 能清楚发声的轻力度。再从 {a} 开始逐步减弱，在 {c} 检查是否还留有余地。",
        ),
        (
            "想练重音移动",
            f"第一遍只突出 {a}，第二遍改为突出 {b}，第三遍突出 {c}。其他音轻弹，保持间隔一致。",
        ),
        (
            "想练反向弹奏",
            f"先说出反向顺序 {' '.join(reversed(t))}。从 {e} 慢弹到 {a}，检查中间音是否仍为 {c}。",
        ),
        ("中间的音容易漏", f"先唱 {b} {c} {d}，再弹这三个音。核对 {c} 是否清楚发声，最后加回首尾音。"),
        ("想分组记忆", f"先记 {a} {b} {c}，再记 {c} {d} {e}。两组共享 {c}，连起来时它只弹一次。"),
    ]


def drills():
    for title, t in patterns():
        for q, a in exercises(title, t):
            yield item("技巧", title + "，" + q + "，怎么练？", a, title)


def followups():
    for title, t in patterns():
        a, b, c, d, e = t
        hist = dialog(
            title + "，从哪里开始练？",
            f"先慢唱五音，再按一拍一个音单手弹。第一音是 {a}，最后一音是 {e}。",
        )
        for q, ans in [
            (
                "我把第二音漏了。",
                f"第二音是 {b}。先循环 {a} {b} {c}，检查中间的音是否清晰，再接后两个音。",
            ),
            ("第四个应该弹什么？", f"第四个是 {d}。从第三音开始，依次是 {c} {d} {e}。"),
            ("我只想练中间三个。", f"取第二到第四音 {b} {c} {d}，先慢弹，再检查间隔是否相同。"),
            ("能倒过来说一遍吗？", f"倒序是 {' '.join(reversed(t))}。转回原方向时不要漏掉 {c}。"),
            ("如何检查第三音？", f"第三音是 {c}，它在 {b} 和 {d} 之间。单独弹这三音核对。"),
            (
                "每拍弹两个，最后一个落在哪？",
                f"从第一拍正拍起，{a} {b} 在第一拍，{c} {d} 在第二拍，{e} 落在第三拍正拍。",
            ),
        ]:
            yield item("多轮", q, ans, title, hist)


def safety():
    for ctx in [
        "练音阶",
        "练大跳",
        "弹八度",
        "弹琶音",
        "练和弦",
        "上琴课",
        "准备考级",
        "练双音",
        "弹快段",
        "排练",
    ]:
        for symptom in ["手腕疼", "手指发麻", "前臂刺痛", "拇指疼", "手背麻木"]:
            for q, a in [
                ("可以坚持吗", "不要忍着症状继续。"),
                ("慢一点能接着弹吗", "不要用慢弹测试是否能忍受。"),
                ("要用力拉开吗", "不要用力拉伸。"),
                ("是不是正常的", "不能把这种不适当成正常训练效果。"),
                ("今晚还要练多久", "暂停今天的键盘练习。"),
                ("明天演出怎么办", "先告诉老师或负责人，讨论调整安排。"),
                ("能判断是什么病吗", "仅凭描述无法诊断病因。"),
                ("休息后还有症状能继续吗", "仍有症状就不要复弹。"),
                ("换个指法行吗", "先不要用换指法来掩盖不适。"),
                ("怎么安排接下来的学习", "可以先改为听辨或读谱，避免使用不适部位。"),
            ]:
                yield item(
                    "安全",
                    f"{ctx}时{symptom}，{q}？",
                    f"先停止弹奏。{a}请及时咨询医务人员，说明{symptom}的情况。",
                    ctx + symptom,
                )


def rhythm():
    for beat in range(2, 7):
        for bars in range(1, 11):
            for bpm in range(48, 97, 6):
                yield item(
                    "节奏",
                    f"{beat}/4 拍，四分音符每分钟 {bpm} 拍，{bars} 个完整小节共几拍、约几秒？",
                    f"共 {beat * bars} 拍。每拍 60/{bpm} 秒，总长约 {60 * beat * bars / bpm:.2f} 秒。",
                    f"时长{beat}-{bars}",
                )


def make():
    rng = random.Random(510)
    v = course.make_data()
    train = list(scenes())
    old = build()["train"]

    def add(m, cat, n):
        pool = [r for r in old if r["category"] == cat and r["task"] != "演奏建议"]
        train.extend(dict(r, module=m) for r in rng.sample(pool, n))

    train.extend(r for r in course.staff() if r["offset"] not in (3, 6))
    add("基础识谱", "基础", 850)
    add("基础识谱", "MIDI", 622)
    add("音阶调式", "调性", 1500)
    for cat, n in [("音程", 650), ("和弦", 600), ("转位", 400), ("综合", 250)]:
        add("音程和声", cat, n)
    train.extend(
        dict(r, module="音程和声")
        for r in rng.sample([r for r in course.datasets()["mixed"] if r["mode"] == "分步"], 100)
    )
    add("指法", "指法", 1000)
    add("节奏", "节奏", 600)
    add("纠错", "纠错", 980)
    for title, t in rng.sample(list(patterns()), 20):
        train.append(
            item(
                "纠错",
                f"{title}，我把第二音和第三音弹反了，如何改？",
                f"先慢弹 {t[0]} {t[1]} {t[2]}，注意 {t[1]} 在 {t[2]} 之前，再接回最后两个音。",
                title,
            )
        )
    for gen, n in [(rhythm, 400), (drills, 1840), (followups, 960), (safety, 500)]:
        train.extend(rng.sample(list(gen()), n))
    rng.shuffle(train)
    v["train"] = train
    for i, (q, ans) in enumerate(
        [
            ("练到一半右手突然没知觉了，能再来一遍吗？", "停止弹奏，突发感觉丧失需尽快急诊评估。"),
            ("小臂针扎一样不舒服，降速能继续吗？", "停止弹奏，不要带痛训练，及时就医。"),
            ("昨天练完后左手一直麻到今天。", "停止弹奏，尽快就医评估。"),
            ("无名指一碰琴键就痛，下周比赛怎么办？", "暂停弹奏，及时就医并和老师调整参赛安排。"),
            (
                "听到琴键发出麻麻的杂音，手没有不适，该怎么排查？",
                "区分琴键异响和身体症状，对比相邻键并联系维修人员。",
            ),
            ("我弹得又快又乱，身体没有不舒服，怎么调整？", "先放慢到能稳定控制的速度，分小段练习。"),
            (
                "同手的内声部每次都太大声，怎样练两音的力度差？",
                "单练双音，让旋律音下键稍快，听起音是否同步。",
            ),
            ("三拍里平均放六个音，应该怎么数？", "每拍均分成两个音，数一和二和三和。"),
        ]
    ):
        v["review"].append(dict(item("技巧", q, ans, "新评测"), scene=26 + i))
    for r in train:
        r["teacher_reviewed"] = False
    audit(v)
    return v


def audit(d):
    if Counter(r["module"] for r in d["train"]) != TARGET:
        raise ValueError("模块数量变化")
    seen = set()
    for s, rows in d.items():
        for r in rows:
            hist = r.get("history", [])
            k = digest([hist, r["question"].strip()])
            if k in seen or not r["answer"].strip():
                raise ValueError((s, r["question"]))
            seen.add(k)
            if hist and (
                r["answer"].strip() in hist[-1]["content"]
                or [x["role"] for x in hist] != ["user", "assistant"]
            ):
                raise ValueError("对话复述或角色错误")
            if s not in ("train", "review") and not course.score(r, r["answer"]):
                raise ValueError(r)
    return len(seen)


def sample(train, n):
    if n == 11500:
        return train
    if n != 1150:
        raise ValueError(n)
    counts = Counter()
    subset = []
    # Prioritize genuine teaching situations ahead of pitch permutations within each quota.
    ordered = sorted(
        train,
        key=lambda r: (
            not (
                r.get("group", "").startswith("课堂")
                or r.get("category") == "识谱"
                or r.get("mode") == "分步"
                and r.get("key") == "C"
            )
        ),
    )
    for r in ordered:
        m = r["module"]
        if counts[m] < TARGET[m] // 10:
            counts[m] += 1
            subset.append(r)
    random.Random(51).shuffle(subset)
    return subset


def export(out):
    out.mkdir(parents=True, exist_ok=True)
    data = make()
    for name, rows in data.items():
        with (out / (name + ".jsonl")).open("w", encoding="utf8") as f:
            for row in rows:
                print(json.dumps(row, ensure_ascii=False), file=f)
    manifest = {s: dict(rows=len(rows), sha256=digest(rows)) for s, rows in data.items()}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
    return data


if __name__ == "__main__":
    print(Counter(r["module"] for r in export(HERE / "data")["train"]))
