"""Build synthetic, reviewable examples from PianoPath's own keyboard exercises."""
import json
import random
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from lite import exercises, summary, SYSTEM

patterns = re.findall(r"^    (w\d+d\d): .*?notes: (\[[0-9, ]+\])", (ROOT / "app.js").read_text(encoding="utf8"), re.M)
assert len(patterns) == 48
splits = {"train": [], "validation": []}
seen = set()
for lesson, source in patterns:
    sequence = json.loads(source)
    for pos in range(len(sequence)-2):
        notes = sequence[pos:pos+3]
        if tuple(notes) in seen:
            continue
        seen.add(tuple(notes))
        dest = splits["validation" if len(seen) % 8 == 0 else "train"]
        for i, delta in enumerate([0, -1, 1, -2, 2, -12, 12]):
            target = notes[i % 3]
            wrong = target + delta
            if not 48 <= wrong <= 74:
                continue
            count = 1 + pos % 3 if delta else 0
            case = dict(notes=notes, wrong=wrong if delta else None, target=target if delta else None, count=count)
            choices = exercises(case)
            if not delta:
                method = "记忆"
            elif count >= 3:
                method = "拆分"
            elif abs(delta) in (1,12):
                method = "定位"
            else:
                method = "预读"
            assert method in choices
            reply = json.dumps({"method":method}, ensure_ascii=False)
            dest.append({"lesson":lesson, "messages":[{"role":"system","content":SYSTEM},
                {"role":"user","content":summary(case)+" 候选："+"、".join(choices)+" /no_think"}, {"role":"assistant","content":reply}]})

for split, rows in splits.items():
    random.Random(42).shuffle(rows)
    print(split, len(rows))
    (ROOT / "training" / (split+".jsonl")).write_text(
        "".join(json.dumps(x, ensure_ascii=False)+"\n" for x in rows), encoding="utf8")
