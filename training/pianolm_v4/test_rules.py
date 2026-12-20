import unittest
from collections import Counter

from dataset import REG, audit, build
from engine import (
    DURATIONS,
    KEYS,
    MINORS,
    MODES,
    SHAPES,
    chord,
    fingering,
    hz,
    interval,
    midi,
    pc,
    pitch,
    scale,
    triad,
)
from experiment import grade, schedule


class Check(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = audit(build())

    def test_scales(self):
        for mode, pattern in MODES.items():
            for k in KEYS if mode == "大调" else MINORS:
                notes = scale(k, mode)
                self.assertEqual(tuple((pc(n) - pc(k)) % 12 for n in notes), pattern)
                self.assertEqual(len({n[0] for n in notes}), 7)
        self.assertEqual(scale("D"), "D E F# G A B C#".split())
        self.assertEqual(scale("Gb"), "Gb Ab Bb Cb Db Eb F".split())
        self.assertEqual(scale("A", "古典旋律小调上行"), "A B C D E F# G#".split())

    def test_chords(self):
        for key in KEYS:
            for i, kind in enumerate(["大三", "小三", "小三", "大三", "大三", "小三", "减三"]):
                base = triad(key, i + 1)
                self.assertEqual(chord(base[0], kind), base)
                for p in range(3):
                    self.assertEqual(triad(key, i + 1, p), base[p:] + base[:p])
        self.assertEqual(triad("D", 5, 2), ["E", "A", "C#"])
        for row in self.data["train"]:
            if row["task"] == "原位":
                notes = row["answer"].split()
                self.assertIn(tuple((pc(n) - pc(notes[0])) % 12 for n in notes), SHAPES.values())

    def test_pitches(self):
        for i in range(21, 109):
            name = pitch(i)
            self.assertEqual(midi(name[:-1], int(name[-1])), i)
        self.assertEqual(midi("B#", 3), 60)
        self.assertEqual(midi("Cb", 4), 59)
        self.assertEqual(hz(69), 440)
        self.assertEqual(interval(5, 6), "减五度")
        self.assertEqual(interval(4, 6), "增四度")
        self.assertEqual(DURATIONS["附点八分"] * 4, 3)

    def test_fingers(self):
        self.assertEqual(fingering("C", "左手", "上行", 2), "543213214321321")
        self.assertEqual(fingering("D", "右手", "上行"), "12312345")
        for k in "CGAED":
            for hand in ("左手", "右手"):
                self.assertEqual(fingering(k, hand, "下行"), fingering(k, hand, "上行")[::-1])

    def test_splits(self):
        self.assertEqual(self.data, audit(build()))
        self.assertEqual([len(v) for v in self.data.values()], [12000, 300, 700])
        self.assertEqual(len(REG), 91)
        self.assertEqual(sum(r["task"] == "音阶" for r in self.data["train"]), 12)
        self.assertEqual(sum(r["task"] == "对比调号" for r in self.data["train"]), 132)

    def test_budget(self):
        for small in [False, True]:
            plans = []
            for arm in "ABC":
                seq, b = schedule(self.data["train"], arm, 42, small, 2)
                self.assertEqual(b, [100, 225, 300] if small else [1000, 2250, 3000])
                plans.append(Counter(i for group in seq for i in group))
            self.assertEqual(plans[0], plans[1])
            self.assertEqual(set(plans[0]), set(plans[2]))
            self.assertNotEqual(plans[1], plans[2])

    def test_grade(self):
        r = {"answer": "D F# A", "format": "notes", "category": "和弦"}
        self.assertTrue(grade(r, "D、F♯、A")["correct"])
        self.assertTrue(grade(r, "D F A")["accidental_only"])
        self.assertFalse(grade(r, "F# A D")["correct"])
        self.assertTrue(grade(r, "F# A D")["tones_ok"])
