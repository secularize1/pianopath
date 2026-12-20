"""Generate versioned splits without calling a model. Group correlated prompts before splitting."""

import json
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
from random import Random

from engine import (
    DEG,
    DURATIONS,
    KEYS,
    LETTERS,
    MINORS,
    MODES,
    POS,
    SHAPES,
    chord,
    fingering,
    interval,
    pc,
    pitch,
    rotate,
    scale,
    triad,
)

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
# phase, training rows, total evaluation rows
PLAN = {
    "基础": (1, 850, 100),
    "调性": (1, 2300, 150),
    "MIDI": (1, 850, 100),
    "音程": (2, 1300, 100),
    "和弦": (2, 1550, 150),
    "转位": (2, 1250, 100),
    "综合": (2, 900, 50),
    "指法": (3, 1400, 100),
    "节奏": (3, 600, 50),
    "纠错": (3, 1000, 100),
}
REG = json.loads((ROOT / "regression.json").read_text(encoding="utf8"))
HIST = {x["question"] for x in REG}


def signature(notes):
    return " ".join(n for n in notes if len(n) > 1) or "无"


def candidates():
    pools = defaultdict(lambda: defaultdict(list))
    seen = {}

    def add(cat, group, task, key, q, a, fmt="text", explain=False):
        group = cat + "|" + str(group)
        if q in seen:
            if seen[q] != str(a):
                raise ValueError((q, seen[q], a))
            return
        seen[q] = str(a)
        pools[cat][group].append(
            dict(
                category=cat,
                group=group,
                task=task,
                key=key,
                difficulty=PLAN[cat][0],
                question=q,
                answer=str(a),
                format=fmt,
                explain=explain,
                source="rule_generated",
                verified=False,
            )
        )

    for name, sol in zip(LETTERS, ["do", "re", "mi", "fa", "sol", "la", "si"]):
        add("基础", name, "唱名", name, f"固定唱名法中 {name} 唱什么？用拉丁字母。", sol)
        add("基础", name, "唱名", name, f"固定唱名 {sol} 对应哪个自然音名？", name, "notes")
        for sign in ["#", "b"]:
            x = name + sign
            other = next(
                t
                for t in [n + acc for n in LETTERS for acc in ("", "b", "#")]
                if pc(t) == pc(x) and t != x
            )
            add(
                "基础",
                x,
                "等音",
                name,
                f"十二平均律中，{x} 的常见等音名是什么？不使用重升重降。",
                other,
                "notes",
            )
    for num in range(21, 109):
        name = pitch(num)
        octv = num // 12 - 1
        for dist in [-12, -7, -5, -2, -1, 0, 1, 2, 5, 7, 12]:
            end = num + dist
            if not 21 <= end <= 108:
                continue
            move = ("上移" if dist >= 0 else "下移") + str(abs(dist)) + "个半音"
            if dist:
                for q in [
                    f"{name} {move}，用升号拼写目标音及组号。",
                    f"钢琴上从{name}向{'右' if dist > 0 else '左'}走{abs(dist)}键（含黑键，不计起点），按升号写音高和组号。",
                ]:
                    add("基础", (num, end), "移音", name, q, pitch(end), "pitch")
                add(
                    "基础",
                    (num, end),
                    "半音数",
                    name,
                    f"{name} 和 {pitch(end)} 之间相距几个半音？只答整数。",
                    abs(dist),
                    "number",
                )
            if dist == 0:
                add("MIDI", end, "编号", name, f"{name} 的 MIDI 编号是多少？只写数字。", num, "number")
                add(
                    "MIDI", end, "反查", name, f"MIDI {num} 用升号表示的音高及组号是什么？", name, "pitch"
                )
                add(
                    "MIDI",
                    end,
                    "公式",
                    name,
                    f"{name} 的 MIDI 编号怎么算？",
                    f"中央 C 为 C4。12×({octv}+1)+{num % 12}={num}。",
                    explain=True,
                )
                add(
                    "MIDI",
                    end,
                    "键号",
                    name,
                    f"88 键钢琴从左数第 {num - 20} 键对应的 MIDI 编号？",
                    num,
                    "number",
                )
            else:
                add(
                    "MIDI",
                    (num, end),
                    "编号移调",
                    name,
                    f"以 C4=60，{name} {move}后 MIDI 编号为多少？只答数字。",
                    end,
                    "number",
                )
                add(
                    "MIDI",
                    (num, end),
                    "反查移调",
                    name,
                    f"MIDI {num} {move}后是什么音？用升号拼写并带组号。",
                    pitch(end),
                    "pitch",
                )
                add(
                    "MIDI",
                    (num, end),
                    "公式",
                    name,
                    f"解释如何求 {name} {move}后的 MIDI 值。",
                    f"先算 {name} 的编号，12×({octv}+1)+{num % 12}={num}。再移调，{num}{dist:+d}={end}。",
                    explain=True,
                )
    for k in KEYS:
        notes = scale(k)
        for other in KEYS:
            if k == other:
                continue
            second = scale(other)
            differences = [f"{a}→{b}" for a, b in zip(sorted(notes), sorted(second)) if a != b]
            add(
                "调性",
                (k, other),
                "对比调号",
                k,
                f"从{k}大调改用{other}大调的调号，按相同字母比较哪些音名会变？",
                f"前者变化音为 {signature(notes)}，后者为 {signature(second)}。变化为 {'、'.join(differences)}。",
                explain=True,
            )
    for mode in MODES:
        for key in KEYS if mode == "大调" else MINORS:
            name = key + mode
            notes = scale(key, mode)
            for i, n in enumerate(notes):
                line = rotate(notes, i) + [n]
                g = (name, i)
                seq = " ".join(line)
                add(
                    "调性",
                    g,
                    "音列",
                    key,
                    f"从 {name} 的 {n} 开始，用同一组音上行一八度，列出八个音。",
                    seq,
                    "notes",
                )
                add(
                    "调性",
                    g,
                    "音列",
                    key,
                    f"保持{name}的音集，起音为{n}，沿音阶向上弹到高八度的{n}。只写八个音名。",
                    seq,
                    "notes",
                )
                add("调性", g, "音级", key, f"{name}第{i + 1}级的准确拼写？只写音名。", n, "notes")
                add("调性", g, "级数", key, f"{n}在{name}中是第几级？只写数字。", i + 1, "number")
                add(
                    "调性",
                    g,
                    "调式推导",
                    key,
                    f"{name}从第{i + 1}级上行一八度怎样列音？",
                    f"先按主音起列出 {' '.join(notes)}。保持各音的升降记号，从 {n} 循环排列，得到 {seq}。",
                    explain=True,
                )
                add(
                    "调性",
                    g,
                    "相邻级",
                    key,
                    f"在{name}音集中，{n} 的上方相邻音级是什么？",
                    line[1],
                    "notes",
                )
                add(
                    "调性",
                    g,
                    "相邻级",
                    key,
                    f"在{name}音集中，{n} 的下方相邻音级是什么？",
                    line[-2],
                    "notes",
                )
                add(
                    "调性",
                    g,
                    "相邻音",
                    key,
                    f"{name}中从{n}开始沿音集向上写四个音（包含起音）。",
                    " ".join(line[:4]),
                    "notes",
                )
                for count in (2, 3, 5, 6, 7):
                    add(
                        "调性",
                        g,
                        "连续音",
                        key,
                        f"{name}保持音集不变，从第{i + 1}级起（含起点）向上写{count}个音。",
                        " ".join(line[:count]),
                        "notes",
                    )
                if mode == "大调":
                    add(
                        "调性",
                        g,
                        "提示音列",
                        key,
                        f"{name}需要变化的音为 {signature(notes)}。从 {n} 上行一个八度，只列八个音。",
                        seq,
                        "notes",
                    )
                    add(
                        "调性",
                        g,
                        "升降号",
                        key,
                        f"{name}中 {n[0]} 这个字母要怎样标记？",
                        f"{name}调号中的变化音为 {signature(notes)}，因此这里写 {n}。",
                        explain=True,
                    )
                    if not i:
                        add(
                            "调性",
                            g,
                            "音阶",
                            key,
                            f"{name}从主音上行一个八度依次弹什么音？",
                            seq,
                            "notes",
                        )
                        add(
                            "调性",
                            g,
                            "调号",
                            key,
                            f"{name}的调号是什么？按音阶顺序列出变化后的音名，没有写无。",
                            signature(notes),
                        )
                # Correction tasks use an explicitly supplied incorrect note.
                for wrong in (n[0], n[0] + "#", n[0] + "b", line[1], line[-2]):
                    if pc(wrong) == pc(n):
                        continue
                    add(
                        "纠错",
                        (name, i, wrong),
                        "错音",
                        key,
                        f"练{name}时把第{i + 1}级弹成 {wrong}。应改为什么？只写音名。",
                        n,
                        "notes",
                    )
                    add(
                        "纠错",
                        (name, i, wrong),
                        "纠正练习",
                        key,
                        f"{name}第{i + 1}级总弹成 {wrong}，怎么练？",
                        f"这里应弹 {n}。先单独找准 {n}，再按上行次序慢弹 {line[-2]} {n} {line[1]}。连续三遍无误后接回原句。",
                        explain=True,
                    )
                for d in range(1, 8):
                    semi = (pc(line[d]) - pc(n)) % 12 if d < 7 else 12
                    quality = interval(d + 1, semi)
                    pair = (n, line[d], d)
                    q = f"从 {n} 上行到 {line[d]}（含首尾共{d + 1}个音级）"
                    add("音程", pair, "识别", key, q + "，只写音程名称。", quality)
                    add("音程", pair, "距离", key, q + "，相距几个半音？", semi, "number")
                    add(
                        "音程",
                        pair,
                        "构建",
                        key,
                        f"{n} 上方的{quality}是什么音？只写音名。",
                        line[d],
                        "notes",
                    )
                    add(
                        "音程",
                        pair,
                        "音程解释",
                        key,
                        q + "，如何判断音程？",
                        f"数到{d + 1}度，再数得{semi}个半音，故为{quality}。",
                        explain=True,
                    )
                    add(
                        "音程",
                        pair,
                        "调内构建",
                        key,
                        f"{name}中从{n}沿音阶上行{d + 1}度，终点是什么音？",
                        line[d],
                        "notes",
                    )
    for key in KEYS:
        notes = scale(key)
        for i, degree in enumerate(DEG):
            root = triad(key, i + 1)
            raw = " ".join(root)
            name = f"{key}大调的 {degree} 级三和弦"
            for p in range(3):
                order = rotate(root, p)
                a = " ".join(order)
                g = (key, degree, p)
                title = name + POS[p]
                add("综合", g, "调内和弦", key, title + "，从低到高只写音名。", a, "notes")
                add(
                    "综合",
                    g,
                    "级数",
                    key,
                    f"{key}大调中 {a} 这组三和弦属于第几级？只答阿拉伯数字。",
                    i + 1,
                    "number",
                )
                add("综合", g, "低音", key, title + "的最低音是什么？", order[0], "notes")
                add(
                    "综合", g, "位置", key, f"在{key}大调，{a} 由低到高弹奏，回答原位或第几转位。", POS[p]
                )
                add(
                    "综合",
                    g,
                    "推导",
                    key,
                    title + "如何构建？",
                    f"音阶为 {' '.join(notes)}。从第{i + 1}级隔级叠三度，得 {raw}。以{['根音', '三音', '五音'][p]} {order[0]} 为低音，结果为 {a}。",
                    explain=True,
                )
                add(
                    "综合",
                    g,
                    "纠正",
                    key,
                    f"{title}的低音是{order[1]}吗？说明理由。",
                    f"不是。原位为 {raw}，{POS[p]}以 {order[0]} 为低音。",
                    explain=True,
                )
                add(
                    "综合",
                    g,
                    "按音级",
                    key,
                    f"{key}大调从第{i + 1}级叠三度构成三和弦，用{POS[p]}弹奏，写音名。",
                    a,
                    "notes",
                )
    for r in LETTERS:
        for suffix in ("", "b", "#"):
            key = r + suffix
            for qual in SHAPES:
                try:
                    notes = chord(key, qual)
                except ValueError as exc:
                    if "triple accidental" not in str(exc):
                        raise
                    continue
                title = key + qual + "和弦"
                base = " ".join(notes)
                for i, n in enumerate(notes):
                    label = ["根音", "三音", "五音", "七音"][i]
                    group = (key, qual, i)
                    add("和弦", group, "和弦音", key, f"{title}的{label}是什么？", n, "notes")
                    add(
                        "和弦",
                        group,
                        "和弦音",
                        key,
                        f"写出{title}从根音往上数第{i + 1}个叠置音。",
                        n,
                        "notes",
                    )
                    add(
                        "和弦",
                        group,
                        "结构",
                        key,
                        f"{title}原位的{label}比根音高几个半音？",
                        SHAPES[qual][i],
                        "number",
                    )
                    add(
                        "和弦",
                        group,
                        "和弦音",
                        key,
                        f"在 {title} 中 {n} 是根音、三音、五音还是七音？",
                        label,
                    )
                    if not i:
                        add("和弦", group, "原位", key, f"{title}原位从低到高只列音名。", base, "notes")
                        add(
                            "和弦",
                            group,
                            "推导",
                            key,
                            f"如何构成{title}？",
                            f"从 {key} 起，按三度拼写，距根音分别为 {'、'.join(map(str, SHAPES[qual]))} 个半音，得到 {base}。",
                            explain=True,
                        )
                        continue
                    a = " ".join(rotate(notes, i))
                    g = (key, qual, i)
                    for q in [
                        f"原位为 {base}，{POS[i]}怎么排列？",
                        f"把{title}转成{POS[i]}，只列音名。",
                        f"把 {base} 最低的{i}个音各移高一个八度，按密集排列列音名。",
                    ]:
                        add("转位", g, "转位", key, q, a, "notes")
                    add("转位", g, "低音", key, f"{title}{POS[i]}的低音是什么？", n, "notes")
                    add("转位", g, "识别", key, f"{title}排成 {a} 属于第几转位？", POS[i])
                    add(
                        "转位",
                        g,
                        "还原",
                        key,
                        f"把{title}的{POS[i]} {a} 还原为原位，列音名。",
                        base,
                        "notes",
                    )
                    add(
                        "转位",
                        g,
                        "转位推导",
                        key,
                        f"如何从 {base} 推出{POS[i]}？",
                        f"把最低的{i}个音各升一个八度。{label} {n} 成为低音，得到 {a}。",
                        explain=True,
                    )
    for k in "CGDAE":
        for arp in [False, True] if k in "CG" else [False]:
            for octaves in (1, 2):
                for direction in ["上行", "下行"]:
                    for hand in ["左手", "右手"]:
                        digits = fingering(k, hand, direction, octaves, arp)
                        tones = (triad(k, 1) if arp else scale(k)) * octaves + [k]
                        if direction == "下行":
                            tones.reverse()
                        title = (
                            f"{k}大调{'主和弦琶音' if arp else '音阶'}{octaves}个八度{hand}{direction}"
                        )
                        add("指法", title, "整段", k, title + "，只写常用指法数字。", digits, "digits")
                        for i, (n, d) in enumerate(zip(tones, digits), 1):
                            g = (title, i)
                            for q in [
                                f"{title}第{i}音用几指？",
                                f"按常用指法弹{title}，第{i}音 {n} 对应哪个指号？",
                            ]:
                                add("指法", g, "指号", k, q + "只写数字。", d, "digits")
                            add(
                                "指法",
                                g,
                                "片段",
                                k,
                                f"{title}，从第{i}音起到最后，写含本音的剩余指法。",
                                digits[i - 1 :],
                                "digits",
                            )
                            add(
                                "指法",
                                g,
                                "片段",
                                k,
                                f"{title}，前{i}个音的常用指法数字？",
                                digits[:i],
                                "digits",
                            )
                            add(
                                "指法",
                                g,
                                "指法解释",
                                k,
                                f"{title}第{i}个音怎样找指法？",
                                f"依次为 {' '.join(tones)}，对应 {digits}，所以 {n} 用 {d} 指。",
                                explain=True,
                            )
                        if not arp:
                            change = 3 if digits.startswith("123") else 5
                            action = "拇指穿过" if change == 3 else "3 指跨过拇指"
                            add(
                                "指法",
                                title,
                                "换指",
                                k,
                                f"{title}第一次换指在哪里？",
                                f"{digits[change - 1]} 指弹 {tones[change - 1]} 后，{action}，{digits[change]} 指弹 {tones[change]}。",
                                explain=True,
                            )
    for k in "CGDAE":
        for direction, step in [("上行", 1), ("下行", -1)]:
            right, left = "12312345"[::step], "54321321"[::step]
            for hand, digits, wrong in [("右手", right, left), ("左手", left, right)]:
                title = f"{k}大调单八度{hand}{direction}"
                add("指法", title, "整段", k, title + "，只写指法数字。", digits, "digits")
                add(
                    "指法",
                    title,
                    "换指",
                    k,
                    title + f"用 {wrong} 对吗？",
                    f"不对。{hand}{direction}常用 {digits}，1 指为拇指，5 指为小指。",
                    explain=True,
                )
            add(
                "指法",
                k + direction,
                "整段",
                k,
                f"{k}大调一个八度，双手{direction}怎么弹？",
                f"右手 {right}，左手 {left}。1 指是拇指，5 指是小指。",
                explain=True,
            )
    for s, d in DURATIONS.items():
        for num in range(2, 13):
            for unit in (2, 4, 8, 16):
                beats = d * unit / 4
                label = f"{num}/{unit} 拍，以 {unit} 分音符为一拍"
                for count in (1, 2, 3, 4):
                    length = beats * count
                    g = (s, unit, count)
                    add(
                        "节奏",
                        g,
                        "时值",
                        "",
                        f"{label}，{count}个{s}音符共几拍？用整数或最简分数。",
                        length,
                        "number",
                    )
                    add(
                        "节奏",
                        g,
                        "节拍",
                        "",
                        f"{label}，{count}个{s}音符与一小节相比是长、短还是等长？",
                        ("长" if length > num else "短" if length < num else "等长"),
                    )
                    add(
                        "节奏",
                        g,
                        "时值解释",
                        "",
                        f"{label}，如何求{count}个{s}音符的总拍数？",
                        f"每个占 {beats} 拍，合计 {count}×{beats}={length} 拍。",
                        explain=True,
                    )
    return pools


def build():
    rng = Random(7401)
    result = {"train": [], "dev": [], "blind": []}
    for cat, groups in candidates().items():
        phase, size, n = PLAN[cat]
        # One compact task per reserved group. Never train on its alternate wordings.
        eligible = [
            g
            for g, rs in groups.items()
            if not any(
                r["question"] in HIST or r["task"] in ("音阶", "调号", "整段", "换指", "唱名", "等音")
                for r in rs
            )
            and any(not r["explain"] for r in rs)
        ]
        reserved = rng.sample(eligible, n)
        for i, g in enumerate(reserved):
            split = "dev" if i < n * 3 // 10 else "blind"
            result[split].append(rng.choice([r for r in groups.pop(g) if not r["explain"]]))
        pool = [r for rs in groups.values() for r in rs]
        if len(pool) < size:
            raise ValueError((cat, len(pool), size))
        # Keep complete key signatures, common fingering sequences and direct MIDI facts.
        core = [
            r
            for r in pool
            if r["task"] in ("音阶", "调号", "整段", "换指", "编号", "对比调号", "唱名", "等音")
        ]
        extra = [r for r in pool if r not in core]
        result["train"].extend(core + rng.sample(extra, size - len(core)))
    lessons = (ROOT / "teaching.tsv").read_text(encoding="utf8").splitlines()
    for i, line in enumerate(lessons):
        q, a = line.split("\t")
        j = next(
            j for j, r in enumerate(result["train"]) if r["category"] == "纠错" and r["task"] == "错音"
        )
        result["train"][j] = dict(
            category="纠错",
            group=f"lesson{i}",
            task="演奏建议",
            key="",
            difficulty=3,
            question=q,
            answer=a,
            format="text",
            explain=True,
            source="authored",
            verified=False,
        )
    for split, rs in result.items():
        rng.shuffle(rs)
        for i, r in enumerate(rs):
            r["id"] = f"{split}-{i:05d}"
    return result


def audit(data):
    groups = set()
    questions = set()
    for split, rs in data.items():
        expected = Counter(
            {
                k: (size if split == "train" else n * (3 if split == "dev" else 7) // 10)
                for k, (_, size, n) in PLAN.items()
            }
        )
        if Counter(r["category"] for r in rs) != expected:
            raise ValueError(split)
        current = {r["group"] for r in rs}
        if current & groups:
            raise ValueError("group overlap")
        groups.update(current)
        for r in rs:
            if (
                not r["answer"]
                or r["question"] in questions
                or (split != "train" and r["question"] in HIST)
            ):
                raise ValueError(r)
            questions.add(r["question"])
            r["schema_checked"] = True
            r["teacher_reviewed"] = False
            del r["verified"]
    return data


def digest(data):
    return sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


if __name__ == "__main__":
    data = audit(build())
    DATA.mkdir(exist_ok=True)
    for name, rows in data.items():
        print(name, len(rows), dict(Counter(r["category"] for r in rows)))
        with (DATA / (name + ".jsonl")).open("w", encoding="utf8") as f:
            for r in rows:
                print(json.dumps(r, ensure_ascii=False), file=f)
    (DATA / "manifest.json").write_text(json.dumps({k: digest(v) for k, v in data.items()}, indent=2))
    print("PianoBench v1", digest(data))
