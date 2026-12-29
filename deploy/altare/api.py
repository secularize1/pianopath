import json, os, threading, time, subprocess, secrets, signal
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

origin = os.getenv("SITE_ORIGIN", "https://secularize1.github.io")
key = secrets.token_hex(32)
condition = threading.Condition()
waiting = deque()
stats = {"served": 0, "restarts": 0}


def snapshot():
    with condition:
        data = dict(
            stats,
            waiting=max(0, len(waiting) - 1),
            busy=bool(waiting),
            threads=int(threads),
        )
    try:
        with open(f"/proc/{model.pid}/status") as proc:
            for line in proc:
                if line.startswith("VmRSS:"):
                    data["rssMiB"] = round(int(line.split()[1]) / 1024)
    except OSError:
        pass
    return data


recent = deque()
context = 8192
threads = os.getenv("PIANO_THREADS", "1")
if threads not in ("1", "2"):
    raise ValueError("PIANO_THREADS must be 1 or 2")
sampling = dict(
    max_tokens=1024, temperature=0.7, top_p=0.8, top_k=20, repeat_penalty=1.05
)
system = dict(
    role="system",
    content="你是知音，擅长钢琴与音乐教学，也回答其他领域的问题。根据问题自然作答，准确简洁，不确定时说明限制。",
)


def request(path, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = Request(
        "http://127.0.0.1:18081/" + path,
        data=data,
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
    )
    return urlopen(req, timeout=180)


def backend(path, payload=None):
    with request(path, payload) as r:
        return json.load(r)


def fit(messages, template):
    # Count the templated prompt with the same tokenizer, preserving whole turns.
    low, high = 0, len(messages) // 2
    best = None
    while low <= high:
        cut = 0 if high == len(messages) // 2 and low == 0 else (low + high) // 2
        turns = [system, *messages[2 * cut :]]
        prompt = backend(
            "apply-template", dict(messages=turns, chat_template_kwargs=template)
        )["prompt"]
        count = len(
            backend(
                "tokenize", dict(content=prompt, parse_special=True, add_special=True)
            )["tokens"]
        )
        if count <= context - sampling["max_tokens"] - 8:
            best = (turns, cut, count)
            high = cut - 1
        else:
            low = cut + 1
    return best


class Handler(BaseHTTPRequestHandler):
    timeout = 10
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def reply(self, status, **data):
        self.close_connection = True
        raw = json.dumps(data, ensure_ascii=False).encode() if status != 204 else b""
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Connection", "close")
        if status != 204:
            self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def allowed(self):
        return self.path == "/api/tutor/qwen" and self.headers.get("Origin") == origin

    def do_OPTIONS(self):
        self.reply(204 if self.allowed() else 403)

    def do_GET(self):
        if self.path != "/health":
            return self.reply(404)
        self.reply(
            200,
            ok=True,
            model="Qwen3-0.6B + PianoLM LoRA",
            stream="ndjson",
            context=context,
            variants=True,
            seeded=True,
            stats=snapshot(),
        )

    def do_POST(self):
        if not self.allowed():
            return self.reply(403)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if (
                not 0 < n <= 160000
                or self.headers.get_content_type() != "application/json"
            ):
                return self.reply(413)
            data = json.loads(self.rfile.read(n))
            stream = data.get("stream") is True
            if stream:
                variant = data.get("variant", "piano")
                seed = data.get("seed")
                if seed is not None and (type(seed) is not int or not 0 <= seed < 2**31):
                    return self.reply(400)
                thinking = data.get("thinking", False)
                if variant not in ("piano", "base") or type(thinking) is not bool:
                    return self.reply(400)
                messages = data["messages"]
                if (
                    not isinstance(messages, list)
                    or len(messages) % 2 != 1
                    or len(messages) > 201
                ):
                    return self.reply(400)
                for i, m in enumerate(messages):
                    if (
                        set(m) != {"role", "content"}
                        or m["role"] != ("user", "assistant")[i % 2]
                        or not isinstance(m["content"], str)
                        or not m["content"].strip()
                        or "<|" in m["content"]
                    ):
                        return self.reply(400)
            else:
                q = data["q"]
                if not isinstance(q, str) or not 1 <= len(q.strip()) <= 100:
                    return self.reply(400)
        except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
            return self.reply(400)
        ticket = object()
        with condition:
            now = time.monotonic()
            while recent and recent[0] < now - 60:
                recent.popleft()
            if len(recent) >= 10 or len(waiting) >= 4 or (waiting and not stream):
                return self.reply(429)
            recent.append(now)
            waiting.append(ticket)
        try:
            if stream:
                self.begin_stream()
                deadline = time.monotonic() + 180
                while True:
                    with condition:
                        ahead = waiting.index(ticket)
                    if not ahead:
                        break
                    if time.monotonic() >= deadline:
                        return self.emit(error="queue_timeout")
                    self.emit(queue=ahead)
                    with condition:
                        if waiting[0] is not ticket:
                            condition.wait(4)
                return self.stream_chat(messages, variant, thinking, seed)
            result = backend(
                "v1/chat/completions",
                dict(
                    messages=[system, dict(role="user", content=q.strip())],
                    **sampling,
                    chat_template_kwargs={"enable_thinking": False},
                ),
            )
            answer = result["choices"][0]["message"]["content"].strip()
            if not answer:
                return self.reply(502, error="empty")
        except Exception as e:
            print(type(e).__name__, flush=True)
            if stream:
                try:
                    self.emit(error="upstream")
                except OSError:
                    pass
                return
            return self.reply(502)
        finally:
            with condition:
                waiting.remove(ticket)
                condition.notify_all()
        self.reply(200, answer=answer)

    def begin_stream(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()

    def emit(self, **event):
        self.wfile.write((json.dumps(event, ensure_ascii=False) + "\n").encode())
        self.wfile.flush()

    def stream_chat(self, messages, variant, thinking, seed):
        template = {"enable_thinking": thinking}
        fitted = fit(messages, template)
        if not fitted:
            return self.emit(error="context")
        turns, cut, count = fitted
        payload = dict(
            messages=turns,
            stream=True,
            lora=[dict(id=0, scale=1.0 if variant == "piano" else 0.0)],
            **sampling,
            stream_options={"include_usage": True},
            chat_template_kwargs=template,
        )
        if seed is not None:
            payload["seed"] = seed
            payload["cache_prompt"] = False
        emit = self.emit
        started = time.monotonic()
        try:
            emit(tokens=count, removed=cut)
            with request("v1/chat/completions", payload) as response:
                first = None
                chunks = 0
                reason = None
                usage = {}
                timings = {}
                for line in response:
                    if not line.startswith(b"data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == b"[DONE]":
                        break
                    event = json.loads(raw)
                    if event.get("usage"):
                        usage = event["usage"]
                        timings = event.get("timings", {})
                    if not event.get("choices"):
                        continue
                    choice = event["choices"][0]
                    delta = choice.get("delta", {}).get("content")
                    if delta:
                        now = time.monotonic()
                        first = first or now
                        chunks += 1
                        speed = (
                            round((chunks - 1) / (now - first), 1)
                            if now - first > 0.5
                            else None
                        )
                        emit(delta=delta, speed=speed)
                    if choice.get("finish_reason"):
                        reason = choice["finish_reason"]
                if reason and first:
                    with condition:
                        stats.update(
                            served=stats["served"] + 1,
                            lastSeconds=round(time.monotonic() - started, 2),
                            firstSeconds=round(first - started, 2),
                            tokensPerSecond=round(
                                timings.get("predicted_per_second", 0), 1
                            ),
                        )
                    return emit(
                        done=True,
                        reason=reason,
                        output=usage.get("completion_tokens"),
                        speed=round(timings.get("predicted_per_second", 0), 1),
                    )
            emit(error="incomplete")
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception:
            emit(error="upstream")


def resume():
    """Idempotent entry point for a sandbox startup task."""
    from pathlib import Path
    import sys, fcntl

    root = Path(__file__).resolve().parent
    os.chdir(root)
    with open(".startup.lock", "w") as guard:
        fcntl.flock(guard, fcntl.LOCK_EX)

        def launch(name, cmd):
            with open(name + ".log", "ab") as log:
                proc = subprocess.Popen(
                    cmd,
                    stdin=subprocess.DEVNULL,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            Path(name + ".pid").write_text(str(proc.pid))
            return proc

        def health():
            try:
                port = int(os.getenv("PORT", "8787"))
                with urlopen(f"http://127.0.0.1:{port}/health", timeout=10) as res:
                    return json.load(res).get("variants") is True
            except (OSError, ValueError):
                return False

        if not health():
            child = launch("server", [sys.executable, "-u", "api.py"])
            for _ in range(30):
                if child.poll() is not None:
                    sys.exit("Check server.log")
                if health():
                    break
                time.sleep(1)
            else:
                sys.exit("Not ready. Check server.log")
        token = root / "tunnel.token"
        if token.is_file():
            if token.stat().st_mode & 0o077:
                sys.exit("Run chmod 600 tunnel.token first")
            client = Path.home() / "cloudflared"
            args = [
                str(client),
                "tunnel",
                "--no-autoupdate",
                "run",
                "--token-file",
                str(token),
            ]
            try:
                pid = int(Path("named-tunnel.pid").read_text())
                running = Path(f"/proc/{pid}/cmdline").read_bytes().split(b"\0")[
                    :-1
                ] == [os.fsencode(x) for x in args]
            except (OSError, ValueError):
                running = False
            if not running:
                launch("named-tunnel", args)
        print("PianoLM ready | 8192 tokens | streaming")


def upgrade():
    """Run from the existing installation directory as python3 update.py --upgrade."""
    import sys
    import shutil
    from pathlib import Path

    root = Path.cwd()
    target = root / "api.py"
    source = Path(__file__).resolve()
    if source == target or not all(
        (root / f).is_file()
        for f in ["api.py", "llama-b13758/llama-server", "base.gguf", "piano.gguf"]
    ):
        sys.exit("Run the downloaded update.py from the existing zhiyin directory.")
    workers = []
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            args = (proc / "cmdline").read_bytes().split(b"\0")
            if (
                (proc / "cwd").resolve() == root
                and args[0].split(b"/")[-1].startswith(b"python")
                and args[1:3] in ([b"-u", b"api.py"], [b"api.py", b""])
            ):
                workers.append(int(proc.name))
        except (OSError, RuntimeError):
            pass
    if len(workers) > 1:
        sys.exit("Multiple API processes found. No changes made.")
    backup = root / ("api.py.backup-" + str(time.time_ns()))
    shutil.copy2(target, backup)
    for pid in workers:
        os.kill(pid, signal.SIGTERM)
        for _ in range(100):
            if not Path(f"/proc/{pid}/cwd").exists():
                break
            time.sleep(0.2)
        else:
            sys.exit("Previous process still running. No changes made.")

    def start():
        with open("server.log", "ab") as log:
            worker = subprocess.Popen(
                [sys.executable, "-u", "api.py"],
                start_new_session=True,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
            )
        (root / "server.pid").write_text(str(worker.pid))
        return worker

    source.replace(target)
    worker = start()
    for _ in range(60):
        if worker.poll() is not None:
            break
        try:
            port = int(os.getenv("PORT", "8787"))
            with urlopen(f"http://127.0.0.1:{port}/health", timeout=10) as res:
                info = json.load(res)
            if info.get("variants") and info.get("context") == 8192:
                print("PianoLM ready | 8192 tokens | streaming")
                return
        except (OSError, ValueError):
            pass
        time.sleep(1)
    worker.terminate()
    worker.wait(timeout=20)
    shutil.copy2(backup, target)
    if workers:
        start()
    sys.exit("Upgrade failed. Restored previous api.py. Check server.log.")


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["--resume"]:
        resume()
        sys.exit(0)
    if sys.argv[1:] == ["--upgrade"]:
        upgrade()
        sys.exit(0)
    signal.signal(signal.SIGTERM, lambda *_: exit(0))
    with ThreadingHTTPServer(
        ("0.0.0.0", int(os.getenv("PORT", "8787"))), Handler
    ) as http:
        failures = deque()
        while True:
            now = time.monotonic()
            while failures and now - failures[0] > 300:
                failures.popleft()
            if len(failures) >= 4:
                raise RuntimeError("Model repeatedly exited")
            failures.append(now)
            model = subprocess.Popen(
                [
                    "./llama-b13758/llama-server",
                    "-m",
                    "base.gguf",
                    "--lora",
                    "piano.gguf",
                    "-t",
                    threads,
                    "-tb",
                    threads,
                    "-c",
                    str(context),
                    "-np",
                    "1",
                    "--reasoning",
                    "auto",
                    "--reasoning-budget",
                    "256",
                    "--log-disable",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "18081",
                ],
                env=dict(os.environ, LLAMA_API_KEY=key),
            )
            try:
                for _ in range(120):
                    if model.poll() != None:
                        raise RuntimeError("llama-server failed")
                    try:
                        if backend("lora-adapters")[0]["scale"] == 1:
                            break
                    except Exception:
                        pass
                    time.sleep(1)
                else:
                    raise RuntimeError("LoRA unavailable")
                print("PianoLM ready", http.server_port, flush=True)
                http.timeout = 1
                while model.poll() is None:
                    http.handle_request()
            finally:
                model.terminate()
                model.wait()
            stats["restarts"] += 1
            time.sleep(2)
