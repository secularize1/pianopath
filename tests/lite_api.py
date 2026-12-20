import io
import json
import unittest
from unittest.mock import patch
import lite


class LiteTests(unittest.TestCase):
    def setUp(self):
        self.case = dict(notes=[62, 64, 65], target=64, wrong=65, count=2)
        lite.RECENT.clear()

    def test_pitch(self):
        self.assertIn("左数1个半音", lite.summary(self.case))
        self.assertIn("右数12个半音", lite.summary(dict(self.case, wrong=52)))
        self.assertIn("没有错音", lite.summary(dict(self.case, target=None, wrong=None, count=0)))

    def test_reject_extra_or_invalid_input(self):
        for change in [dict(wrong=64), dict(notes=[12]), dict(notes=[60]*4),
                       dict(count=True), dict(count=0), dict(prompt='test'), dict(wrong='C4')]:
            with self.assertRaises(ValueError):
                lite.advise(dict(self.case, **change))

    @patch('lite.urlopen')
    def test_model(self, call):
        def reply(content):
            return io.BytesIO(json.dumps({"choices":[{"message":{"content":content}}]}).encode())
        call.side_effect = [reply('<think>abc</think>{"method":"定位"}'), reply("<think>"), OSError()]
        self.assertIn("从F4往左数1个半音到E4", lite.advise(self.case)[1]["advice"])
        self.assertEqual(lite.advise(self.case)[0], 503)
        self.assertEqual(lite.advise(self.case)[0], 503)
        lite.RECENT['calls'] = 12
        self.assertEqual(lite.advise(self.case)[0], 429)


if __name__ == '__main__':
    unittest.main()
