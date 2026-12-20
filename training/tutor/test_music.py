import unittest
from music import KEYS, dataset


class MusicTests(unittest.TestCase):
    def test_scales(self):
        for root, scale in KEYS.items():
            def pitch(note):
                return 'C D EF G A B'.index(note[0]) + note.count('#') - note.count('b')
            self.assertEqual([(pitch(n)-pitch(root)) % 12 for n in scale.split()], [0,2,4,5,7,9,11])

    def test_split(self):
        data = dataset()
        self.assertFalse(any('D大调' in x['question'] for x in data['train']))
        self.assertEqual(len(data['test']), 41)
        rows = {x['question']: x['answer'] for x in data['train']}
        for hand, digits in [('右手', '12312345'), ('左手', '54321321')]:
            for direction, answer in [('上行', digits), ('下行', digits[::-1])]:
                self.assertEqual(rows[f'C大调单八度{hand}{direction}，只写指法数字。'], answer)
        self.assertEqual(rows['C大调的 I 级三和弦第二转位，从低到高只写音名。'], 'G C E')
        self.assertEqual(rows['C4 的 MIDI 编号是多少？只写数字。'], '60')
