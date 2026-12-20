"""Original rule-generated exercises. Reserve D major and MIDI octave 5 for evaluation."""
import json
from pathlib import Path

SYSTEM = '你是知音钢琴老师。用简短中文回答钢琴和乐理问题。先给结论，必要时补一个练习。不确定时说明限制。'
KEYS = {
    'C': 'C D E F G A B', 'G': 'G A B C D E F#', 'D': 'D E F# G A B C#',
    'A': 'A B C# D E F# G#', 'E': 'E F# G# A B C# D#',
    'F': 'F G A Bb C D E', 'Bb': 'Bb C D Eb F G A', 'Eb': 'Eb F G Ab Bb C D',
    'Ab': 'Ab Bb C Db Eb F G', 'Db': 'Db Eb F Gb Ab Bb C',
    'Gb': 'Gb Ab Bb Cb Db Eb F', 'B': 'B C# D# E F# G# A#',
}


def examples():
    for key, scale in KEYS.items():
        notes = scale.split()
        split = 'test' if key == 'D' else 'train'
        yield split, f'{key}大调从主音上行一个八度依次弹什么音？', scale + ' ' + key
        for i, numeral in enumerate(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']):
            chord = [notes[(i + offset) % 7] for offset in (0, 2, 4)]
            for j, position in enumerate(['原位', '第一转位', '第二转位']):
                answer = ' '.join(chord[j:] + chord[:j])
                yield split, f'{key}大调的 {numeral} 级三和弦{position}，从低到高只写音名。', answer
        if key in ('C', 'G', 'D', 'A', 'E'):
            for direction, step in [('上行', 1), ('下行', -1)]:
                right, left = '12312345'[::step], '54321321'[::step]
                for hand, digits in [('左手', left), ('右手', right)]:
                    yield split, f'{key}大调单八度{hand}{direction}，只写指法数字。', digits
                yield split, f'{key}大调一个八度，双手{direction}怎么弹？', f'右手 {right}，左手 {left}。1 指是拇指，5 指是小指。'
            yield split, f'{key}大调一八度右手上行什么时候穿指？', f'用 3 指弹 {notes[2]} 后，拇指从下方穿过，弹 {notes[3]}。'
    for octave in range(2, 7):
        for i, name in enumerate('C C# D D# E F F# G G# A A# B'.split()):
            yield 'test' if octave == 5 else 'train', f'{name}{octave} 的 MIDI 编号是多少？只写数字。', str(12 * (octave + 1) + i)
    for line in Path(__file__).with_name('lessons.tsv').read_text(encoding='utf-8').splitlines():
        if line.strip():
            question, answer = line.split('\t')
            yield 'train', question, answer


def dataset():
    splits = {'train': [], 'test': []}
    seen = set()
    for split, q, a in examples():
        if not q or not a or q in seen:
            raise ValueError(q)
        seen.add(q)
        splits[split].append({'question': q, 'answer': a})
    return splits


if __name__ == '__main__':
    for split, rows in dataset().items():
        with open(split + '.jsonl', 'w', encoding='utf-8') as output:
            for row in rows:
                print(json.dumps(row, ensure_ascii=False), file=output)
        print(split, len(rows))
