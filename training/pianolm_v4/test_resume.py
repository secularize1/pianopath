"""Use a random one-layer Qwen3 on CPU; no external downloads."""

import os

os.environ["CUDA_VISIBLE_DEVICES"] = ""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import torch
from safetensors.torch import load_file
from transformers import BatchEncoding, Qwen3Config, Qwen3ForCausalLM

from experiment import load
from train import fit


class Tokenizer:
    eos_token_id = 2

    def apply_chat_template(self, messages, **kwargs):
        return BatchEncoding({"input_ids": [3, 4, 5]})

    def encode(self, s, **kwargs):
        return [3 + ord(c) % 60 for c in s]

    def decode(self, x, **kw):
        return "test"


def tiny():
    torch.manual_seed(666)
    return Qwen3ForCausalLM(
        Qwen3Config(
            vocab_size=64,
            hidden_size=32,
            head_dim=8,
            intermediate_size=64,
            num_hidden_layers=1,
            num_attention_heads=4,
            num_key_value_heads=2,
            max_position_embeddings=512,
            eos_token_id=2,
        )
    )


class ResumeTest(unittest.TestCase):
    def test_resume(self):
        torch.set_num_threads(1)
        with TemporaryDirectory() as d:
            a, b = Path(d) / "straight", Path(d) / "resumed"
            cfg = dict(arm="C", size="smoke", seed=42, micro=4, passes=2, patience=0)

            def run(path, **kw):
                fit(tiny(), Tokenizer(), load("train"), load("dev"), path, cfg, **kw)

            run(a)
            run(b, pause=1)
            run(b, resume=True)
            for name in ("metrics.csv", "best.json", "step-00003/dev.jsonl"):
                self.assertEqual((a / name).read_bytes(), (b / name).read_bytes())
            x, y = [load_file(r / "step-00003" / "adapter_model.safetensors") for r in (a, b)]
            self.assertTrue(x)
            for k in x:
                torch.testing.assert_close(x[k], y[k], rtol=0, atol=0)
