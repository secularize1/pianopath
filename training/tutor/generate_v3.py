"""Reproducible synthetic exercises. Run with Python 3.11+; no model required."""

import json
import random
from collections import Counter
from pathlib import Path

from music import KEYS, dataset

TARGETS = {
    "scale": 500,
    "chord": 1500,
    "fingering": 500,
    "midi": 500,
    "interval": 500,
    "lesson": 500,
}
DEGREES = ["I", "ii", "iii", "IV", "V", "vi", "vii°"]
POSITIONS = ["原位", "第一转位", "第二转位"]
SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
OFFSETS = [0, 2, 4, 5, 7, 9, 11]
INTERVALS = {
    (2, 1): "小二度",
    (2, 2): "大二度",
    (3, 3): "小三度",
    (3, 4): "大三度",
    (4, 5): "纯四度",
    (4, 6): "增四度",
    (5, 6): "减五度",
    (5, 7): "纯五度",
    (6, 8): "小六度",
    (6, 9): "大六度",
    (7, 10): "小七度",
    (7, 11): "大七度",
    (8, 12): "纯八度",
}


def row(topic, question, answer):
    return {"topic": topic, "question": question, "answer": answer}


def tag(record):
    q = record["question"]
    topic = (
        "midi"
        if "MIDI 编号" in q
        else "chord"
        if "级三和弦" in q
        else "scale"
        if "从主音上行" in q
        else "fingering"
        if q.startswith(tuple(k + "大调" for k in "CGDAE"))
        else "lesson"
    )
    return row(topic, q, record["answer"])


def tonal(key, notes):
    scale = " ".join(notes)
    minor = notes[5:] + notes[:5]
    yield row(
        "scale",
        f"{key}大调的关系自然小调是什么？列出上行八个音。",
        f"从大调第六级开始，调号不变。{minor[0]} 自然小调为 {' '.join(minor + [minor[0]])}。",
    )
    for i, degree in enumerate(DEGREES):
        n = notes[i]
        j = i + 1
        yield row("scale", f"{key}大调第{j}级是什么音？只写音名。", n)
        yield row("scale", f"{n} 在 {key} 大调中是第几级？只写数字。", str(j))
        yield row(
            "scale",
            f"从 {key} 大调的第{j}级开始，沿音阶向上写三个音。",
            " ".join((notes * 2)[i : i + 3]),
        )
        yield row(
            "scale",
            f"从 {key} 大调的第{j}级开始，沿音阶向下写三个音。",
            " ".join(notes[(i - t) % 7] for t in range(3)),
        )
        yield row(
            "scale",
            f"如何找 {key} 大调的第{j}级？",
            f"按全全半全全全半排列，七个音是 {scale}。从主音数到第{j}个，得到 {n}。",
        )
        yield row(
            "scale",
            f"{key}大调从 {n} 向上到相邻音级相隔几个半音？",
            str((OFFSETS + [12])[i + 1] - OFFSETS[i]),
        )
        yield row(
            "scale",
            f"从 {key} 大调的 {n} 开始，用同一组音上行一八度，列出八个音。",
            " ".join((notes * 3)[i : i + 8]),
        )
        chord = [notes[(i + d) % 7] for d in (0, 2, 4)]
        root = " ".join(chord)
        for p, pos in enumerate(POSITIONS):
            ordered = chord[p:] + chord[:p]
            answer = " ".join(ordered)
            name = f"{key}大调 {degree} 级三和弦"
            move = ["根音在最低声部", "把根音移高八度", "把根音和三音各移高八度"][p]
            yield row(
                "chord",
                f"{name}的{pos}怎样推导？",
                f"音阶为 {scale}。从第{j}级起隔一个音取一次，原位为 {root}。{move}，得到 {answer}。",
            )
            yield row("chord", f"{name}的{pos}，低音是哪一个？只写音名。", ordered[0])
            yield row(
                "chord",
                f"{key}大调中，{answer} 从低到高排列，属于哪一级、哪种位置？",
                f"{degree} 级{pos}。原位是 {root}，最低音 {ordered[0]} 是和弦的{['根音', '三音', '五音'][p]}。",
            )
            yield row("chord", f"{name}原位是 {root}，请写出{pos}，只写三个音名。", answer)
            yield row(
                "chord", f"按 {key} 大调第{j}级叠三度，{pos}由低到高是什么？只写音名。", answer
            )
            yield row("chord", f"{name}把 {ordered[0]} 放在低音，是什么位置？", pos)
        for step in range(1, 8):
            end = notes[(i + step) % 7]
            size = OFFSETS[(i + step) % 7] + 12 * ((i + step) // 7) - OFFSETS[i]
            q = f"{key}大调从第{j}级 {n} 沿音阶向上走{step}步"
            yield row(
                "interval",
                q + "，构成什么音程？",
                f"到 {end}，包含{step + 1}个音级，相距{size}个半音，是{INTERVALS[step + 1, size]}。",
            )
        for wrong in notes:
            if wrong != n:
                yield row(
                    "lesson",
                    f"练 {key} 大调，我把第{j}级弹成了 {wrong}。怎么纠正？",
                    f"第{j}级应是 {n}。先单弹 {n}，再慢弹 {notes[i - 1]} {n} {notes[(i + 1) % 7]}，"
                    "按上行连接，连续三次准确后再接回音阶。",
                )
        yield row(
            "lesson",
            f"{key}大调第{j}级附近总断，怎么拆开练？",
            f"先弹 {notes[i - 1]} 到 {n}，再弹 {n} 到 {notes[(i + 1) % 7]}。用同一慢拍向上连成三个音，听中间有没有停顿。",
        )


def fingers(key, notes):
    for direction, step in [("上行", 1), ("下行", -1)]:
        right, left = "12312345"[::step], "54321321"[::step]
        yield row(
            "fingering",
            f"{key}大调单八度双手{direction}，右手 {left}，左手 {right}，对吗？",
            f"左右手写反了。右手 {right}，左手 {left}。",
        )
        for i, n in enumerate((notes + [key])[::step]):
            yield row(
                "fingering",
                f"{key}大调单八度双手同向{direction}第{i + 1}音分别用几指？",
                f"{n}，右手 {right[i]} 指，左手 {left[i]} 指。",
            )
    for hand, up in [("左手", "54321321"), ("右手", "12312345")]:
        for direction, step in [("上行", 1), ("下行", -1)]:
            digits = up[::step]
            pitches = (notes + [key])[::step]
            title = f"{key}大调单八度{hand}{direction}"
            for i, (n, d) in enumerate(zip(pitches, digits)):
                yield row("fingering", f"{title}第{i + 1}音用几指？只写数字。", d)
                yield row("fingering", f"{title}第{i + 1}音的音名与指号是什么？", f"{n}，{d} 指。")
                yield row(
                    "fingering",
                    f"{title}从第{i + 1}音开始弹到终点，只写剩余指法，含本音。",
                    digits[i:],
                )
                yield row(
                    "fingering",
                    f"{title}，怎样确认第{i + 1}音 {n} 的常用指法？",
                    f"按弹奏顺序把 {' '.join(pitches)} 对应到 {digits}。第{i + 1}音用 {d} 指。",
                )
            idx = 3 if digits.startswith("123") else 5
            action = "拇指穿到下方" if idx == 3 else "3 指跨过拇指"
            yield row(
                "fingering",
                f"{title}在哪里换指？",
                f"{digits[idx - 1]} 指弹 {pitches[idx - 1]} 后，{action}，用 {digits[idx]} 指弹 {pitches[idx]}。",
            )


def midi(octave):
    for offset, note in enumerate(SHARPS):
        number = 12 * (octave + 1) + offset
        if not 21 <= number <= 108:
            continue
        pitch = f"{note}{octave}"
        formula = f"以 C4=60 为准。{note} 相对同组 C 的半音偏移为 {offset}，12×({octave}+1)+{offset}={number}。"
        yield row("midi", f"怎么计算 {pitch} 的 MIDI 编号？", formula)
        yield row("midi", f"MIDI {number} 采用升号拼写，给出科学音高记号。", pitch)
        yield row(
            "midi",
            f"从 MIDI {number} 反推音名和组号，必要时用升号。",
            f"{number} 除以 12 得 {octave + 1} 余 {offset}。商减 1 为组号，余数对应 {note}，所以是 {pitch}。",
        )
        yield row("midi", f"88 键钢琴从左数第 {number - 20} 键的 MIDI 编号？", str(number))
        yield row(
            "midi",
            f"MIDI {number} 在标准 88 键钢琴从左数第几键？",
            f"最低键 A0 为 21，{number}−21+1={number - 20}，是第 {number - 20} 键。",
        )
        yield row("midi", f"{pitch} 在 88 键钢琴排第几键？从 A0 算第 1 键。", str(number - 20))
        yield row("midi", f"按中央 C 为 C4，{pitch} 对应哪个 MIDI 音高？只答整数。", str(number))
        yield row(
            "midi",
            f"我算 {pitch} 的 MIDI 值时直接拿组号乘 12 再加偏移，对吗？",
            "还要给组号加 1。" + formula,
        )


def build():
    old = dataset()
    train = list(map(tag, old["train"]))
    held = list(map(tag, old["test"]))
    pool = []
    for k, scale in KEYS.items():
        if k == "D":
            continue
        pool.extend(tonal(k, scale.split()))
        if k in ("C", "G", "A", "E"):
            pool.extend(fingers(k, scale.split()))
    for octv in (0, 2, 3, 4, 6, 7, 8):
        pool.extend(midi(octv))
    rng = random.Random(42)
    for topic, size in TARGETS.items():
        candidates = [r for r in pool if r["topic"] == topic]
        train.extend(rng.sample(candidates, size - sum(r["topic"] == topic for r in train)))
    # Separate validation tasks, never use held scores to select checkpoints.
    validation = list(tonal("F#", ["F#", "G#", "A#", "B", "C#", "D#", "E#"])) + list(midi(1))
    valid = [
        x
        for topic in ("scale", "chord", "midi", "interval", "lesson")
        for x in rng.sample([r for r in validation if r["topic"] == topic], 10)
    ]
    seen = list(
        map(tag, json.loads(Path(__file__).with_name("seen14.json").read_text(encoding="utf-8")))
    )
    if len(seen) != 14 or any(r not in train for r in seen):
        raise ValueError("原题对照集不匹配")
    questions = [r["question"] for r in train + held + valid]
    if len(set(questions)) != len(questions) or Counter(r["topic"] for r in train) != TARGETS:
        raise ValueError("题目重复或分类数量不符")
    return {"train": train, "valid": valid, "seen": seen, "held": held}


def export(path):
    data = build()
    path.mkdir(parents=True, exist_ok=True)
    for name, rows in data.items():
        with (path / (name + ".jsonl")).open("w", encoding="utf-8") as f:
            for r in rows:
                print(json.dumps(r, ensure_ascii=False), file=f)
        print(name, len(rows), dict(Counter(r["topic"] for r in rows)))
    known = {r["answer"] for r in data["train"]}
    print("留出题中答案文本在训练集出现过的数量", sum(r["answer"] in known for r in data["held"]))


if __name__ == "__main__":
    export(Path(__file__).with_name("generated"))
