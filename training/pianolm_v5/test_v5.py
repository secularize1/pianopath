import os

os.environ["CUDA_VISIBLE_DEVICES"] = ""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest, zipfile, json
from course import make_data, score
from run5 import run_experiment
from test_v41 import tiny, Tokenizer
from peft import LoraConfig, get_peft_model
from train import encode
import torch


class Tests(unittest.TestCase):
    def test_data(self):
        d = make_data()
        self.assertEqual(list(map(len, d.values())), [800, 30, 60, 8, 30, 9, 12])
        seen = set()
        for s, rows in d.items():
            for r in rows:
                q = json.dumps(r.get("history", [])) + r["question"]
                self.assertNotIn(q, seen)
                seen.add(q)
                if s not in ("train", "review"):
                    self.assertTrue(score(r, r["answer"]), r)
        self.assertEqual(
            next(
                r["answer"]
                for r in d["reading"]
                if "高音" in r["question"] and "第2间是什么" in r["question"]
            ),
            "A4",
        )
        self.assertFalse({r["scene"] for r in d["review"]} & {r.get("scene") for r in d["train"]})

    def test_mask(self):
        class Check(Tokenizer):
            def apply_chat_template(self, messages, **kw):
                self.roles = [m["role"] for m in messages]
                return [3, 4, 5]

        tok = Check()
        ids, y = encode(tok, make_data()["review"][1])
        self.assertEqual(tok.roles, ["system", "user", "assistant", "user"])
        self.assertEqual(y[:3], [-100] * 3)
        self.assertEqual(ids[3:], y[3:])

    def test_pipeline(self):
        torch.set_num_threads(1)
        with TemporaryDirectory() as d:
            root = Path(d)
            cfg = SimpleNamespace(
                init=root / "init", v4=root / "v4", base=root, out=root / "out", micro=4, smoke=True
            )
            for adapter in (cfg.init, cfg.v4):
                get_peft_model(
                    tiny(), LoraConfig(task_type="CAUSAL_LM", r=4, target_modules=["q_proj"])
                ).save_pretrained(adapter)
            run_experiment(cfg, Tokenizer(), tiny)
            with zipfile.ZipFile(cfg.out / "V5-smoke.zip") as z:
                self.assertEqual(
                    set(json.loads(z.read("reports/summary.json"))), {"V4", "Five", "fromFive"}
                )
                self.assertEqual(len(json.loads(z.read("reports/key.json"))), 6)
                self.assertTrue(all(n.endswith((".json", ".jsonl", ".csv")) for n in z.namelist()))
