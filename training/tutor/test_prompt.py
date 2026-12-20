import unittest
from unittest.mock import Mock

from transformers import BatchEncoding
from run import prompt


class PromptTests(unittest.TestCase):
    def test_prompt_ids(self):
        tokenizer = Mock()
        for result in ([7, 8], BatchEncoding({'input_ids': [7, 8], 'attention_mask': [1, 1]}),
                       BatchEncoding({'input_ids': [[7, 8]]})):
            with self.subTest(result=result):
                tokenizer.apply_chat_template.return_value = result
                prefix = prompt(tokenizer, 'C大调指法')
                self.assertEqual(prefix + [9], [7, 8, 9])
                self.assertEqual(len(prefix), 2)
