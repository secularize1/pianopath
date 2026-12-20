"""Diatonic spelling matters: C# and Db share a pitch, not a staff position."""

from fractions import Fraction

LETTERS = "CDEFGAB"
NATURAL = (0, 2, 4, 5, 7, 9, 11)
KEYS = "C G D A E B Gb Db Ab Eb Bb F".split()
MINORS = "A E B F# C# G# Eb Bb F C G D".split()
MODES = {
    "大调": NATURAL,
    "自然小调": (0, 2, 3, 5, 7, 8, 10),
    "和声小调": (0, 2, 3, 5, 7, 8, 11),
    "古典旋律小调上行": (0, 2, 3, 5, 7, 9, 11),
}
DEG = ["I", "ii", "iii", "IV", "V", "vi", "vii°"]
POS = ["原位", "第一转位", "第二转位", "第三转位"]
NAMES = "C C# D D# E F F# G G# A A# B".split()
SHAPES = {
    "大三": (0, 4, 7),
    "小三": (0, 3, 7),
    "减三": (0, 3, 6),
    "增三": (0, 4, 8),
    "属七": (0, 4, 7, 10),
    "大七": (0, 4, 7, 11),
    "小七": (0, 3, 7, 10),
    "半减七": (0, 3, 6, 10),
    "减七": (0, 3, 6, 9),
}
DURATIONS = {
    s: Fraction(4, n)
    for s, n in zip(["全", "二分", "四分", "八分", "十六分", "三十二分"], [1, 2, 4, 8, 16, 32])
}
DURATIONS.update({"附点" + s: d * 3 / 2 for s, d in list(DURATIONS.items())})


def pc(note):
    if note[1:] not in ("", "b", "bb", "#", "##"):
        raise ValueError(note)
    return (NATURAL[LETTERS.index(note[0])] + note.count("#") - note.count("b")) % 12


def spell(root, steps, semitones):
    idx = (LETTERS.index(root[0]) + steps) % 7
    diff = (pc(root) + semitones - NATURAL[idx] + 6) % 12 - 6
    if abs(diff) > 2:
        raise ValueError("Requires a triple accidental")
    return LETTERS[idx] + "#" * diff + "b" * (-diff)


def scale(root, mode="大调"):
    return [spell(root, i, n) for i, n in enumerate(MODES[mode])]


def chord(root, quality):
    return [spell(root, 2 * i, n) for i, n in enumerate(SHAPES[quality])]


def rotate(notes, p):
    if not 0 <= p < len(notes):
        raise ValueError(p)
    return notes[p:] + notes[:p]


def triad(key, degree, inversion=0):
    if not 1 <= degree <= 7:
        raise ValueError(degree)
    return rotate(rotate(scale(key), degree - 1)[:5:2], inversion)


def interval(n, semitones):
    if not 1 <= n <= 8:
        raise ValueError(n)
    delta = semitones - (NATURAL + (12,))[n - 1]
    qualities = (
        {-1: "减", 0: "纯", 1: "增"} if n in (1, 4, 5, 8) else {-2: "减", -1: "小", 0: "大", 1: "增"}
    )
    return qualities[delta] + "一二三四五六七八"[n - 1] + "度"


def midi(note, octave):
    value = 12 * (octave + 1) + NATURAL[LETTERS.index(note[0])] + note.count("#") - note.count("b")
    pc(note)
    if not 0 <= value <= 127:
        raise ValueError(value)
    return value


def pitch(num):
    if not 0 <= num <= 127:
        raise ValueError(num)
    return NAMES[num % 12] + str(num // 12 - 1)


def hz(num):
    return 440 * 2 ** ((num - 69) / 12)


def fingering(key, hand, direction, octaves=1, arp=False):
    if key not in (("C", "G") if arp else ("C", "G", "D", "A", "E")) or octaves not in (1, 2):
        raise ValueError("Outside supported textbook patterns")
    if hand not in ("左手", "右手") or direction not in ("上行", "下行"):
        raise ValueError(hand)
    if arp:
        digits = "123" * octaves + "5" if hand == "右手" else "5" + "321" * octaves
    else:
        digits = "1231234" * octaves + "5" if hand == "右手" else "5" + "4321321" * octaves
    return digits if direction == "上行" else digits[::-1]
