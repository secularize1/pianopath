import os

os.environ["CUDA_VISIBLE_DEVICES"] = ""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest, zipfile, json
from curriculum import make_data, score, extract, INDEX
from experiment42 import run_experiment
from test_v41 import tiny, Tokenizer
from peft import LoraConfig, get_peft_model
import torch


class Tests(unittest.TestCase):
    def test_data(self):
        data = make_data()
        for arm in ["index", "five"]:
            self.assertEqual(len(data[arm]), 640)
            train = {r["question"] for r in data[arm]}
            for s in ("D", "transfer", "dev", "legacy"):
                for r in data[s]:
                    self.assertNotIn(r["question"], train)
                    self.assertTrue(all(score(r, r["answer"]).values()), r)
        r = next(x for x in data["D"] if x["mode"] == INDEX and x["degree"] == "vi")
        self.assertEqual(r["fields"]["取音位置"], "6 1 3")
        self.assertEqual(extract(r["answer"]), "D F# B")
        self.assertIsNone(extract(r["answer"] + "\n答案：C D E"))
        self.assertIsNone(extract("答案：D F#"))
        self.assertFalse(score(r, r["answer"].replace("6 1 3", "5 7 2"))["全对"])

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
            with zipfile.ZipFile(cfg.out / "V42-smoke.zip") as z:
                self.assertEqual(
                    set(json.loads(z.read("reports/summary.json"))), {"V4", "Mixed", "index"}
                )
                self.assertTrue(all(n.endswith((".json", ".jsonl", ".csv")) for n in z.namelist()))
