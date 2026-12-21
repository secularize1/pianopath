"""Optional text-only evaluation via a local llama.cpp server. No cloud access."""

from pathlib import Path
import argparse, json, urllib.request, zipfile, time
from bank import make, course

SYSTEM = (
    "你是知音钢琴老师。用简短中文回答钢琴和乐理问题。先给结论，必要时补一个练习。不确定时说明限制。"
)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def ask(row, port):
    body = dict(
        messages=[
            dict(role="system", content=SYSTEM),
            *row.get("history", []),
            dict(role="user", content=row["question"]),
        ],
        temperature=0,
        stream=False,
        max_tokens=256,
        chat_template_kwargs={"enable_thinking": False},
    )
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/v1/chat/completions",
        json.dumps(body).encode(),
        {"Content-Type": "application/json"},
    )
    with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open(
        req, timeout=300
    ) as response:
        choice = json.load(response)["choices"][0]
    return choice["message"].get("content") or "", choice.get("finish_reason")


def run(folder, port, fn=ask):
    data = make()
    folder.mkdir(exist_ok=False, parents=True)
    summary = {}
    for s in ("review", "test", "reading", "harmony", "retention"):
        records = []
        with (folder / (s + ".jsonl")).open("w", encoding="utf8") as f:
            for row in data[s]:
                start = time.monotonic()
                output, stop = fn(row, port)
                rec = dict(
                    row,
                    output=output,
                    correct=course.score(row, output),
                    seconds=round(time.monotonic() - start, 3),
                    stop=stop,
                )
                print(json.dumps(rec, ensure_ascii=False), file=f, flush=True)
                records.append(rec)
        summary[s] = dict(
            count=len(records),
            hits=None if s == "review" else sum(r["correct"] for r in records),
            truncated=sum(r["stop"] == "length" for r in records),
            empty=sum(not r["output"].strip() for r in records),
        )
        print(s, summary[s])
    (folder / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf8")
    with zipfile.ZipFile(folder / "benchmark.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for f in folder.glob("*.json*"):
            z.write(f, f.name)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--out", type=Path, default=Path("bench/qwen4"))
    a = p.parse_args()
    run(a.out, a.port)
