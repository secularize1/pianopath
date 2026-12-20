import re
import unittest
from collections import Counter

from generate_v3 import INTERVALS, KEYS, TARGETS, build, fingers, midi, tonal
from music import dataset


class V3Tests(unittest.TestCase):
    def test_splits(self):
        d = build()
        self.assertEqual(d, build())
        self.assertEqual(Counter(r["topic"] for r in d["train"]), TARGETS)
        self.assertEqual([len(d[k]) for k in ("valid", "seen", "held")], [50, 14, 41])
        self.assertEqual(
            [r["question"] for r in d["held"]], [r["question"] for r in dataset()["test"]]
        )
        for r in d["train"] + d["valid"]:
            self.assertNotRegex(r["question"], r"^D\s*大调|[A-G]#?5\b")
            self.assertTrue(r["answer"].strip())

    def test_chords(self):
        for k, s in KEYS.items():
            rows = [r for r in tonal(k, s.split()) if "怎样推导" in r["question"]]
            self.assertEqual(len(rows), 21)
            for i, r in enumerate(rows):
                notes = r["answer"].split("得到 ")[-1].strip("。").split()
                indices = [s.split().index(n) for n in notes]
                self.assertEqual(indices, [(i // 3 + 2 * ((i % 3 + j) % 3)) % 7 for j in range(3)])

    def test_fingering(self):
        for k in "CGAE":
            for r in fingers(k, KEYS[k].split()):
                if "只写数字" in r["question"]:
                    self.assertRegex(r["answer"], "^[1-5]$")

    def test_midi(self):
        for octv in range(9):
            for r in midi(octv):
                if "哪个 MIDI 音高" in r["question"]:
                    name = re.search(r"，([A-G])(#?)(\d)", r["question"])
                    offset = "C D EF G A B".index(name[1]) + len(name[2])
                    self.assertEqual(int(r["answer"]), 12 * (int(name[3]) + 1) + offset)
                    self.assertIn(int(r["answer"]), range(21, 109))

    def test_intervals(self):
        self.assertEqual(INTERVALS[4, 6], "增四度")
        self.assertEqual(INTERVALS[5, 6], "减五度")
