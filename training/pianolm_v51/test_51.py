import os

os.environ["CUDA_VISIBLE_DEVICES"] = ""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest, zipfile, json
from bank import make, sample, audit, Counter, TARGET
from trial import experiment
from benchmark import run
from test_v41 import tiny, Tokenizer
import torch


class Check(unittest.TestCase):
    def test_bank(self):
        d = make()
        self.assertEqual(audit(d), 11657)
        pilot = sample(d["train"], 1150)
        self.assertEqual(Counter(r["module"] for r in pilot), {k: v // 10 for k, v in TARGET.items()})
        self.assertEqual(
            sum(r.get("group", "").startswith("课堂") and r["module"] == "多轮" for r in pilot), 40
        )
        self.assertEqual(len({r["question"] for r in d["train"] if r["module"] == "安全"}), 500)
        row = next(r for r in d["train"] if r.get("history"))
        row["answer"] = row["history"][-1]["content"][:5]
        with self.assertRaises(ValueError):
            audit(d)

    def test_local(self):
        with TemporaryDirectory() as td:
            root = Path(td) / "test"
            run(root, 8080, lambda r, p: (r["answer"], "stop"))
            summary = json.loads((root / "summary.json").read_text())
            self.assertEqual(sum(r["hits"] or 0 for r in summary.values()), 107)

    def test_smoke(self):
        torch.set_num_threads(1)

        def loader(path):
            def model():
                m = tiny()
                m.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
                return m

            return Tokenizer(), model

        with TemporaryDirectory() as td:
            root = Path(td)
            z = experiment(root, {"a": root / "a", "b": root / "b"}, loader, 2, smoke=True)
            with zipfile.ZipFile(z) as f:
                self.assertEqual(len(json.loads(f.read("reports/summary.json"))), 4)
                self.assertEqual(len(json.loads(f.read("reports/key.json"))), 8)
                self.assertTrue(all(n.endswith((".json", ".jsonl", ".csv")) for n in f.namelist()))
