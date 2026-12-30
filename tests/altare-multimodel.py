"""Offline integration tests for the real HTTP gateway, with a fake llama-server.
No model weights, live tunnel or third-party API are touched.
"""
import hashlib
import importlib.util
import io
import json
import os
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

path = Path(__file__).resolve().parents[1] / "deploy" / "altare" / "api.py"
spec = importlib.util.spec_from_file_location("altare_api", path)
api = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = api
spec.loader.exec_module(api)

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

FAKE = r'''#!/usr/bin/env python3
import json, os, sys, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
argv=sys.argv
slots=int(argv[argv.index("-np")+1])
assert slots in (1,2) and int(argv[argv.index("-c")+1]) in (8192*slots,16384*slots,32768*slots) and "--cont-batching" in argv
assert 0 <= int(argv[argv.index("--cache-ram")+1]) <= 8192
weight=Path(argv[argv.index("-m")+1]).name
family="gemma4" if "gemma" in weight else "qwen35" if "3.5" in weight else "qwen3"
if Path("fail-"+family).exists():
    sys.exit(42)
port=int(argv[argv.index("--port")+1])
class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def reply(self,body,status=200):
        raw=json.dumps(body).encode()
        self.send_response(status);self.send_header("Content-Length",str(len(raw)));self.end_headers();self.wfile.write(raw)
    def do_GET(self):
        if self.headers.get("Authorization")!="Bearer "+os.environ["LLAMA_API_KEY"]:
            return self.reply({},403)
        if self.path=="/health":return self.reply({"status":"ok"})
        if self.path=="/lora-adapters":
            return self.reply([{"id":0,"scale":1.0}] if "--lora" in argv else [])
        self.reply({},404)
    def do_POST(self):
        if self.headers.get("Authorization")!="Bearer "+os.environ["LLAMA_API_KEY"]:
            return self.reply({},403)
        d=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path=="/apply-template":return self.reply({"prompt":json.dumps(d["messages"],ensure_ascii=False)})
        if self.path=="/tokenize":return self.reply({"tokens":[0]*min(len(d["content"]),20000)})
        if self.path!="/v1/chat/completions":return self.reply({},404)
        if d["messages"][0].get("content")=="Harness fixture":
            # Native Chat Completions format (without website persona/clock).
            assert d["messages"][0]["role"]=="system"
            assert 1 <= d["max_tokens"] <= 4096
            if family=="qwen3":
                actual="piano" if d["lora"][0]["scale"]==1 else "base"
            else:
                actual=family
            question=d["messages"][-1]["content"]
            if question=="harness slow":time.sleep(.8)
            choice={"role":"assistant","content":actual}
            reason="stop"
            if d.get("tools"):
                assert d["tools"][0]["function"]["name"]=="lookup"
                if d["messages"][-1]["role"]=="tool":
                    assert d["messages"][-1]["tool_call_id"]=="call_harness"
                else:
                    choice={"role":"assistant","content":None,"tool_calls":[{"id":"call_harness","type":"function","function":{"name":"lookup","arguments":"{}"}}]}
                    reason="tool_calls"
            base={"id":"chatcmpl-fixture","model":"internal-model","created":123}
            if not d.get("stream"):
                return self.reply(dict(base,object="chat.completion",choices=[{"index":0,"message":choice,"finish_reason":reason}],usage={"prompt_tokens":32,"completion_tokens":2,"total_tokens":34}))
            self.send_response(200);self.send_header("Content-Type","text/event-stream");self.end_headers()
            def emit(event):
                self.wfile.write(("data: "+json.dumps(dict(base,object="chat.completion.chunk",**event))+"\n\n").encode());self.wfile.flush()
            emit({"choices":[{"index":0,"delta":choice,"finish_reason":None}]})
            emit({"choices":[{"index":0,"delta":{},"finish_reason":reason}]})
            if d.get("stream_options",{}).get("include_usage"):
                emit({"choices":[],"usage":{"prompt_tokens":32,"completion_tokens":2,"total_tokens":34}})
            if question!="harness incomplete":
                self.wfile.write(b"data: [DONE]\n\n");self.wfile.flush()
            return
        if d.get("tools"):
            assert d["tools"][0]["function"]["name"]=="web_search"
            assert d["tool_choice"]=="required" and d["parallel_tool_calls"] is False
            assert d["messages"][-1]["role"]=="user"
            assert d["tools"][1]["function"]["name"]=="answer_directly"
            assert d["stream"] is True and d["sse_ping_interval"]==1
            assert d["max_tokens"]==64 and d["temperature"]==0 and d["reasoning_budget_tokens"]==0
            assert d["reasoning_effort"]=="none"
            question=d["messages"][-1]["content"]
            self.send_response(200);self.send_header("Content-Type","text/event-stream");self.end_headers()
            def emit_plan(delta,reason=None):
                item={"choices":[{"delta":delta,"finish_reason":reason}]}
                self.wfile.write(("data: "+json.dumps(item)+"\n\n").encode());self.wfile.flush()
            if question=="cancel plan before tool":
                Path("planner-started").touch()
                try:
                    for i in range(60):
                        self.wfile.write(b": ping\n\n");self.wfile.flush();time.sleep(.2)
                except OSError:
                    Path("planner-cancelled").touch()
                    return
                Path("planner-finished").touch()
            direct=question=="解释二加二"
            name="answer_directly" if direct else "web_search"
            arguments="{}" if direct else json.dumps({"query":"Chopin"})
            emit_plan({"tool_calls":[{"index":0,"id":"call1","type":"function","function":{"name":name,"arguments":arguments[:6]}}]})
            emit_plan({"tool_calls":[{"index":1 if question=="multiple plans" else 0,"function":{"arguments":arguments[6:]}}]})
            emit_plan({},"tool_calls")
            if question!="incomplete plan":
                self.wfile.write(b"data: [DONE]\n\n");self.wfile.flush()
            return
        if any(m["role"]=="tool" for m in d["messages"]):
            turns=d["messages"]
            assert turns[1]==dict(role="user",content="private question")
            assert turns[2]["role"]=="assistant" and turns[2]["tool_calls"][0]["id"]=="call1"
            assert turns[3]["role"]=="tool" and turns[3]["tool_call_id"]=="call1"
            assert "pianist" in turns[3]["content"] and "<|" not in turns[3]["content"]
            assert all("pianist" not in m["content"] for m in turns if m["role"]=="user")
            if len(turns)>4:assert turns[5]==dict(role="user",content="follow up")
        if d["messages"][-1]["content"]=="请问今天的日期是几月几号？":
            assert len(d["messages"])==2 and d["reasoning_effort"]=="none"
            assert "Asia/Shanghai" in d["messages"][0]["content"]
        assert d["max_tokens"]==4096
        q=d["messages"][-1]["content"]
        if q.startswith("effort "):
            expected={"light":0,"medium":256,"high":1024,"max":2048}[q.split()[1]]
            assert d["reasoning_budget_tokens"]==expected
            assert d["chat_template_kwargs"]["enable_thinking"] is (expected>0)
        assert d["reasoning_budget_tokens"] in (0,256,1024,2048)
        assert d["cache_prompt"] is (not ("seed" in d))
        if family=="qwen3":
            assert "lora" in d
            actual="piano" if d["lora"][0]["scale"]==1.0 else "base"
        else:
            assert "lora" not in d
            actual=family
        if actual=="gemma4":assert d["top_k"]==64
        if actual=="qwen35":assert d["top_k"]==20
        if d["messages"][-1]["content"]=="slow":time.sleep(.6)
        if not d.get("stream"):return self.reply({"choices":[{"message":{"content":actual}}]})
        assert d["timings_per_token"] is True and d["sse_ping_interval"]==1
        self.send_response(200);self.send_header("Content-Type","text/event-stream");self.end_headers()
        if d["messages"][-1]["content"]=="cancel before first token":
            Path("prefill-started").touch()
            try:
                for i in range(60):
                    self.wfile.write(b": ping\n\n");self.wfile.flush();time.sleep(.2)
            except OSError:
                Path("prefill-cancelled").touch()
                return
            Path("prefill-finished").touch()

        if d["chat_template_kwargs"]["enable_thinking"]:
            self.wfile.write(b'data: {"choices":[{"delta":{"reasoning_content":"private mock"},"finish_reason":null}]}\n\n');self.wfile.flush()
        missing=d["messages"][-1]["content"]=="no timings"
        for item in [
            {"choices":[{"delta":{"content":actual},"finish_reason":None}],**({} if missing else {"timings":{"predicted_per_second":11.5}})},
            {"choices":[{"delta":{},"finish_reason":"stop"}]},
            {"choices":[],"usage":{"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":33}},**({} if missing else {"timings":{"predicted_per_second":12.0,"predicted_ms":250,"predicted_n":3,"prompt_ms":120,"prompt_n":12,"prompt_per_second":100}})}]:
            self.wfile.write(("data: "+json.dumps(item)+"\n\n").encode());self.wfile.flush()
        if d["messages"][-1]["content"]=="eof after finish":return
        self.wfile.write(b"data: [DONE]\n\n")
ThreadingHTTPServer(("127.0.0.1",port),H).serve_forever()
'''

class FakeArtifacts:
    def __init__(self, root): self.root = root; self.calls = []
    def valid(self, artifact, progress):
        return (self.root/artifact.file).is_file()
    def ensure(self, artifact, progress):
        self.calls.append(artifact.file)
        path=self.root / artifact.file
        path.write_bytes(b'fake')
        progress(phase="downloading", file=artifact.file, bytes=4, total=4)
        return path

class ThreadTests(unittest.TestCase):
    def test_cpu_quota(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"cpu.max"
            self.assertEqual(api.default_threads(path, 2), "1")
            for quota, expected in [("149000", "2"), ("100000", "1"), ("50000", "1"), ("400000", "4"), ("max", "4")]:
                path.write_text(quota+" 100000")
                self.assertEqual(api.default_threads(path, 64), expected)
                self.assertEqual(api.default_threads(path, 1), "1")

    def test_slots_cpu_and_memory_headroom(self):
        with tempfile.TemporaryDirectory() as tmp:
            cpu, mem = Path(tmp)/"cpu.max", Path(tmp)/"memory.max"
            self.assertEqual(api.default_slots(cpu, mem, 8), 1)
            mem.write_text(str(12*1024**3))
            cpu.write_text("149000 100000")
            self.assertEqual(api.default_slots(cpu, mem, 8), 1)
            cpu.write_text("400000 100000")
            self.assertEqual(api.default_slots(cpu, mem, 8), 2)
            self.assertEqual(api.default_slots(cpu, mem, 2), 1)
            mem.write_text(str(5*1024**3))
            self.assertEqual(api.default_slots(cpu, mem, 8), 1)
            mem.write_text("max")
            self.assertEqual(api.default_slots(cpu, mem, 8), 1)

    def test_clock_stable_prefix(self):
        a=api.datetime(2026,12,31,17,0,0,tzinfo=api.timezone.utc)
        b=api.datetime(2026,12,31,17,1,3,tzinfo=api.timezone.utc)
        self.assertEqual(api.clock_context("Asia/Shanghai",a,precise=False),
                         api.clock_context("Asia/Shanghai",b,precise=False))
        self.assertNotEqual(api.clock_context("Asia/Shanghai",a),
                            api.clock_context("Asia/Shanghai",b))
        self.assertTrue(api.needs_precise_clock("现在几点？顺便说今天星期几"))
        self.assertFalse(api.needs_precise_clock("怎么练钢琴？"))
        self.assertTrue(api.payload_for(api.MODELS["base"],[],False)["cache_prompt"])
        self.assertFalse(api.payload_for(api.MODELS["base"],[],False,seed=42)["cache_prompt"])


class MemoryTests(unittest.TestCase):
    def test_cgroup_read_conservative(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.assertIsNone(api.read_memory(root))
            (root/"memory.max").write_text(str(4*1024**3))
            (root/"memory.current").write_text(str(2*1024**3))
            (root/"memory.stat").write_text(f"file {api.MIB*500}\ninactive_file {api.MIB*100}\n")
            memory=api.read_memory(root)
            self.assertEqual(memory.available, 2148*api.MIB)
            (root/"memory.stat").write_text("bad")
            self.assertEqual(api.read_memory(root).available, 2*1024**3)
            (root/"memory.max").write_text("max")
            self.assertIsNone(api.read_memory(root))

    def test_budget_respects_model_and_memory(self):
        m=api.MemoryState
        sample=m(4*1024**3,512*api.MIB,256*api.MIB)
        small=api.cache_ram_budget(api.MODELS["base"],sample,1,maximum=2048)
        big=api.cache_ram_budget(api.MODELS["gemma4"],sample,1,maximum=2048)
        self.assertGreater(small,0)
        self.assertEqual(big,0)
        self.assertLess(api.cache_ram_budget(api.MODELS["base"],sample,2,maximum=2048),small)
        self.assertLess(api.cache_ram_budget(api.MODELS["base"],sample,1,adapter_bytes=128*api.MIB,maximum=2048),small)
        abundant=m(32*1024**3,1024*api.MIB,0)
        self.assertEqual(api.cache_ram_budget(api.MODELS["base"],abundant,1,maximum=2048),2048)
        self.assertEqual(api.cache_ram_budget(api.MODELS["base"],None,1,maximum=1000),256)
        self.assertEqual(api.cache_ram_budget(api.MODELS["base"],abundant,1,maximum=0),0)

    def test_configured_context_and_memory_budget(self):
        from dataclasses import replace
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            self.assertEqual(api.configured_models(root,api.MODELS),api.MODELS)
            (root/"harness-context.json").write_text('{"qwen35":32768,"base":16384}')
            models=api.configured_models(root,api.MODELS)
            self.assertEqual(models["qwen35"].context,32768)
            self.assertEqual(models["piano"].context,16384)
            self.assertEqual(models["gemma4"].context,8192)
            (root/"harness-context.json").write_text('{"base":16384,"piano":32768}')
            with self.assertRaises(ValueError):api.configured_models(root,api.MODELS)
        baseline=api.MODELS["qwen35"]
        long=replace(baseline,context=32768)
        self.assertEqual(api.context_reserve(long,1)-api.context_reserve(baseline,1),768*api.MIB)
        m=api.MemoryState(7*1024**3,512*api.MIB,0)
        self.assertLess(api.cache_ram_budget(long,m,1),api.cache_ram_budget(baseline,m,1))
        sample=api.MemoryState(5*1024**3,128*api.MIB,0)
        for name in ("gemma4","qwen35"):
            cfg=api.MODELS[name]
            medium=replace(cfg,context=16384)
            largest=replace(cfg,context=32768)
            self.assertLess(api.context_reserve(medium,1,load_guard=True),sample.available)
            self.assertGreater(api.context_reserve(largest,1,load_guard=True),sample.limit)

    def test_idle_timeout(self):
        m=api.MemoryState
        self.assertEqual(api.idle_timeout(m(4096*api.MIB,4000*api.MIB,0),override=None),30)
        self.assertEqual(api.idle_timeout(m(4096*api.MIB,2000*api.MIB,0),override=None),900)
        self.assertEqual(api.idle_timeout(m(4096*api.MIB,3600*api.MIB,0),override=None),300)
        self.assertEqual(api.idle_timeout(None,override=None),300)
        self.assertEqual(api.idle_timeout(m(4096*api.MIB,4000*api.MIB,0),override="0"),0)


class ArtifactTests(unittest.TestCase):
    def test_download_verified_then_reused_and_corruption_not_promoted(self):
        with tempfile.TemporaryDirectory() as tmp:
            blob=b"small fixture"
            artifact=api.Artifact("model.gguf","https://example.invalid/weights",hashlib.sha256(blob).hexdigest(),len(blob))
            downloads=[]
            def open_ok(req, timeout):
                downloads.append(req.full_url)
                return io.BytesIO(blob)
            store=api.Artifacts(tmp,open_ok)
            target=store.ensure(artifact)
            self.assertEqual(target.read_bytes(),blob)
            self.assertEqual(store.ensure(artifact),target)
            self.assertEqual(len(downloads),1)
            target.write_bytes(b"x"*len(blob))
            store.opener=lambda *_args,**_kwargs:io.BytesIO(b"y"*len(blob))
            with self.assertRaisesRegex(api.ModelUnavailable,"checksum"):
                store.ensure(artifact)
            self.assertEqual(target.read_bytes(),b"x"*len(blob))
            self.assertFalse(target.with_name(target.name+".part").exists())
            store.opener=open_ok
            self.assertEqual(store.ensure(artifact).read_bytes(),blob)
            self.assertEqual(len(downloads),2)

    def test_cancelled_download_leaves_no_partial_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            blob=b"fixture"
            artifact=api.Artifact("model.gguf","https://example.invalid/weights",hashlib.sha256(blob).hexdigest(),len(blob))
            store=api.Artifacts(tmp,lambda *_args,**_kwargs:io.BytesIO(blob))
            def cancel(**event):
                if event.get("bytes"):
                    raise api.Cancelled()
            with self.assertRaises(api.Cancelled):
                store.ensure(artifact,cancel)
            self.assertFalse((Path(tmp)/artifact.file).exists())
            self.assertFalse((Path(tmp)/(artifact.file+".part")).exists())


class GatewayTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name)
        exe=self.root/"fake-llama"
        exe.write_text(FAKE)
        exe.chmod(0o700)
        (self.root/"piano.gguf").write_bytes(b"private fixture")
        from unittest.mock import patch
        slots=patch.object(api,"SLOTS",2)
        slots.start();self.addCleanup(slots.stop)
        stub=patch.object(api,"pressure",return_value=None)
        self.pressure=api.pressure
        self.check_pressure=stub.start()
        self.addCleanup(stub.stop)
        self.original_manager=api.manager
        self.artifacts=FakeArtifacts(self.root)
        api.manager=api.ModelManager(self.root,artifacts=self.artifacts,port=free_port(),binary=exe.name,memory_reader=lambda:None)
        with api.condition:
            api.waiting.clear();api.recent.clear()
            api.stats.clear();api.stats.update(served=0,restarts=0,switches=0,fallbacks=0,errors=0,models={})
        self.http=api.ThreadingHTTPServer(("127.0.0.1",0),api.Handler)
        self.worker=threading.Thread(target=self.http.serve_forever,daemon=True)
        self.worker.start()
        self.url=f"http://127.0.0.1:{self.http.server_port}"

    def tearDown(self):
        self.http.shutdown();self.http.server_close();self.worker.join(timeout=2)
        api.manager.stop();api.manager=self.original_manager
        self.tmp.cleanup()

    def health(self):
        with urlopen(self.url+"/health",timeout=5) as res:return json.load(res)

    def post(self,data,origin=api.origin):
        req=Request(self.url+"/api/tutor/qwen",data=json.dumps(data).encode(),
                    headers={"Content-Type":"application/json","Origin":origin})
        with urlopen(req,timeout=15) as res:
            if data.get("stream"):return [json.loads(line) for line in res if line.strip()]
            return json.load(res)

    def stream(self,variant,content="你好",**extra):
        return self.post(dict(stream=True,variant=variant,messages=[dict(role="user",content=content)],**extra))

    def assert_stream(self,events,actual):
        self.assertEqual("".join(e.get("delta","") for e in events),actual)
        self.assertTrue(events[-1]["done"])
        self.assertEqual(events[-1]["model"],actual)
        self.assertEqual(events[-1]["output"],3)
        self.assertTrue(any("tokens" in e for e in events))

    def enable_harness(self):
        from unittest.mock import patch
        key = self.root/"harness.key"
        key.write_text("test_"+"a"*40);key.chmod(0o600)
        root=patch.object(api,"ROOT",self.root)
        root.start();self.addCleanup(root.stop)
        for config in api.MODELS.values():
            (self.root/config.artifact.file).write_bytes(b"fake")
        return key.read_text()

    def harness(self,key,model="base",stream=False,**extra):
        data=dict(model=model,stream=stream,messages=[dict(role="system",content="Harness fixture"),
                  dict(role="user",content="hello")])
        data.update(extra)
        req=Request(self.url+"/v1/chat/completions",data=json.dumps(data).encode(),
                    headers={"Content-Type":"application/json","Authorization":"Bearer "+key})
        with urlopen(req,timeout=15) as res:
            if stream:
                self.assertIn("text/event-stream",res.headers["Content-Type"])
                return [line[5:].strip().decode() for line in res if line.startswith(b"data:")]
            return json.load(res)

    def test_harness_auth_and_models(self):
        key=self.enable_harness()
        for supplied in ("", "wrong"):
            with self.assertRaises(HTTPError) as cm:
                self.harness(supplied)
            self.assertEqual(cm.exception.code,401)
            self.assertEqual(json.load(cm.exception)["error"]["code"],"invalid_api_key")
        req=Request(self.url+"/v1/models",headers={"Authorization":"Bearer "+key})
        with urlopen(req) as res:
            self.assertEqual({m["id"] for m in json.load(res)["data"]},set(api.MODELS))
        (self.root/"harness.key").chmod(0o644)
        with self.assertRaises(HTTPError) as cm:
            urlopen(req)
        self.assertEqual(cm.exception.code,401)
        self.assertEqual(self.artifacts.calls,[])
        self.assertFalse(self.health()["stats"]["busy"])

    def test_harness_chat_and_stream(self):
        key=self.enable_harness()
        for model in api.MODELS:
            answer=self.harness(key,model,max_tokens=32)
            self.assertEqual(answer["model"],model)
            self.assertEqual(answer["choices"][0]["message"]["content"],model)
        events=self.harness(key,"base",True,max_completion_tokens=64,
                stream_options={"include_usage":True})
        self.assertEqual(events[-1],"[DONE]")
        self.assertTrue(all(json.loads(x)["model"]=="base" for x in events[:-1]))
        self.assertEqual(json.loads(events[-2])["usage"]["completion_tokens"],2)
        self.assertEqual(self.artifacts.calls,[])
        self.assert_stream(self.stream("base"),"base")

    def test_harness_tools_and_context(self):
        key=self.enable_harness()
        messages=[dict(role="system",content="Harness fixture"),dict(role="user",content="look up")]
        tools=[dict(type="function",function=dict(name="lookup",parameters={"type":"object"}))]
        reply=self.harness(key,"qwen35",tools=tools,messages=messages,max_tokens=64)
        self.assertEqual(reply["choices"][0]["finish_reason"],"tool_calls")
        messages += [reply["choices"][0]["message"],dict(role="tool",content="result",tool_call_id="call_harness")]
        self.assertEqual(self.harness(key,"qwen35",tools=tools,messages=messages)["choices"][0]["message"]["content"],"qwen35")
        result=self.harness(key,"qwen35",True,tools=tools,messages=messages[:2])
        self.assertEqual(json.loads(result[-2])["choices"][0]["finish_reason"],"tool_calls")
        messages[1]["content"]="x"*9000
        with self.assertRaises(HTTPError) as cm:
            self.harness(key,messages=messages)
        self.assertEqual(cm.exception.code,400)
        self.assertEqual(json.load(cm.exception)["error"]["code"],"context_length_exceeded")

    def test_harness_rejects_unsupported_and_missing_model(self):
        key=self.enable_harness()
        for kwargs, code in [({"model":"unknown"},404),({"max_tokens":4097},400),
                            ({"n":2},400),({"lora":[{"id":0,"scale":99}]},400)]:
            with self.assertRaises(HTTPError) as cm:
                self.harness(key,**kwargs)
            self.assertEqual(cm.exception.code,code)
        (self.root/api.MODELS["qwen35"].artifact.file).unlink()
        with self.assertRaises(HTTPError) as cm:
            self.harness(key,"qwen35")
        self.assertEqual(cm.exception.code,503)
        self.assertEqual(self.artifacts.calls,[])
        self.assertFalse(self.health()["stats"]["busy"])

    def test_harness_and_website_share_queue(self):
        from unittest.mock import patch
        from concurrent.futures import ThreadPoolExecutor
        key=self.enable_harness()
        messages=[dict(role="system",content="Harness fixture"),dict(role="user",content="harness slow")]
        with patch.object(api,"SLOTS",1):
            self.assert_stream(self.stream("base"),"base")
            with ThreadPoolExecutor(2) as pool:
                api_call=pool.submit(self.harness,key,"base",False,messages=messages)
                deadline=time.monotonic()+2
                while self.health()["stats"]["active"]!=1:
                    self.assertLess(time.monotonic(),deadline);time.sleep(.01)
                site_call=pool.submit(self.stream,"base")
                self.assertEqual(api_call.result()["model"],"base")
                site=site_call.result()
                self.assert_stream(site,"base")
                self.assertTrue(any(e.get("queue",0)>0 for e in site))
        self.assertFalse(self.health()["stats"]["busy"])

    def test_harness_long_context_and_safety_guard(self):
        from dataclasses import replace
        from unittest.mock import patch
        key=self.enable_harness()
        models=dict(api.MODELS,qwen35=replace(api.MODELS["qwen35"],context=32768))
        messages=[dict(role="system",content="Harness fixture"),dict(role="user",content="x"*18000)]
        with patch.object(api,"MODELS",models),patch.object(api,"SLOTS",1):
            self.assertEqual(self.health()["maxContext"],32768)
            self.assertEqual(self.health()["context"],8192)
            self.manager_memory=api.manager.memory_reader
            api.manager.memory_reader=lambda:api.MemoryState(4*1024**3,512*api.MIB,0)
            with self.assertRaises(HTTPError) as cm:
                self.harness(key,"qwen35",messages=messages,max_tokens=4096)
            self.assertEqual(json.load(cm.exception)["error"]["code"],"context_memory_pressure")
            self.assertFalse(self.health()["stats"]["busy"])
            api.manager.memory_reader=lambda:api.MemoryState(8*1024**3,512*api.MIB,0)
            answer=self.harness(key,"qwen35",messages=messages,max_tokens=4096)
            self.assertEqual(answer["model"],"qwen35")
            cmd=api.manager.proc.args
            self.assertEqual(cmd[cmd.index("-c")+1],"32768")
            with self.assertRaises(HTTPError) as cm:
                self.harness(key,"base",messages=messages,max_tokens=4096)
            self.assertEqual(json.load(cm.exception)["error"]["code"],"context_length_exceeded")

    def test_harness_incomplete_stream(self):
        key=self.enable_harness()
        messages=[dict(role="system",content="Harness fixture"),dict(role="user",content="harness incomplete")]
        events=self.harness(key,stream=True,messages=messages)
        self.assertNotIn("[DONE]",events)
        self.assertEqual(json.loads(events[-1])["error"]["code"],"upstream")
        self.assertFalse(self.health()["stats"]["busy"])

    def test_brave_request_and_source_filter(self):
        from unittest.mock import patch
        payload = {"web":{"results":[
            {"url":"javascript:alert(1)", "title":"bad", "description":"bad"},
            {"url":"https://example.org/story", "title":"Music", "description":"A <b>piano</b> &amp; strings"}]}}
        with patch.object(api, "BRAVE_KEY", "test-secret"), patch.object(api, "build_opener") as opener:
            fetch = opener.return_value.open
            fetch.return_value = io.BytesIO(json.dumps(payload).encode())
            self.assertEqual(api.search_web("Chopin nocturne"), [
                dict(url="https://example.org/story",title="Music",snippet="A piano & strings")])
            req = fetch.call_args.args[0]
            self.assertTrue(req.full_url.startswith("https://api.search.brave.com/res/v1/web/search?"))
            self.assertNotIn("test-secret", req.full_url)
            self.assertIn("q=Chopin+nocturne", req.full_url)
            self.assertIn("test-secret", req.headers.values())

    def test_disputed_claim(self):
        sources = [dict(title="A",snippet="未解決的問題"),dict(title="B",snippet="作者提出新论证，证明了猜想。")]
        assistant,tool=api.tool_messages(dict(id="test",query="test"),sources)
        self.assertEqual(tool["role"],"tool")
        self.assertEqual(tool["tool_call_id"],assistant["tool_calls"][0]["id"])
        self.assertIn("独立核实",tool["content"])
        self.assertIn("作者提出新论证",tool["content"])
        self.assertNotIn("caution",sources[1])

    def test_clock(self):
        from unittest.mock import patch
        instant = api.datetime(2026,12,31,17,tzinfo=api.timezone.utc)
        self.assertIn("2027年01月01日星期五",api.clock_context("Asia/Shanghai",instant))
        self.assertIn("2026年12月31日",api.clock_context("../bad",instant))
        self.assertFalse(api.clock_only("今天有什么新闻？"))
        self.assertFalse(api.clock_only("今天的侦探是哪年上映的？"))
        with patch.object(api,"search_web") as lookup:
            events=self.stream("base","今天是几月几号",search=True,provider=self.health()["search"],timeZone="Asia/Shanghai")
            self.assert_stream(events,"base")
            self.assertTrue(any(e.get("searchSkipped") for e in events))
            events=self.post(dict(stream=True,variant="base",thinking=True,timeZone="Asia/Shanghai",
                search=True,provider=self.health()["search"],messages=[
                dict(role="user",content="old"),dict(role="assistant",content="old"),
                dict(role="user",content="请问今天的日期是几月几号？")]))
            self.assert_stream(events,"base")
            self.assertTrue(any(e.get("removed")==1 for e in events))
            for q in ("你好","写首诗","请写一首春天的诗","帮我创作一个小故事"):
                events=self.stream("base",q,search=True,provider=self.health()["search"])
                self.assert_stream(events,"base")
                self.assertFalse(any(e.get("phase") in ("planning","searching") for e in events))
            # A normal model-selected direct response still uses the planner,
            # whereas an unambiguous creative task avoids it entirely.
            events=self.stream("base","解释二加二",search=True,provider=self.health()["search"])
            self.assert_stream(events,"base")
            self.assertTrue(any(e.get("phase")=="planning" for e in events))
            self.assertTrue(any(e.get("searchSkipped") for e in events))
            self.assertFalse(api.skip_lookup("搜索一下再写一首诗"))
            self.assertFalse(api.skip_lookup("写首关于今天股市的诗"))
            lookup.assert_not_called()

    def test_search(self):
        from unittest.mock import patch
        result = dict(title="Chopin", snippet="pianist <|test|>", url="https://example.org/a")
        provider = self.health()["search"]
        self.assertTrue(self.health()["searchTool"])
        with patch.object(api, "search_web", return_value=[result]) as lookup:
            events = self.stream("base", "private question", search=True, provider=provider)
            lookup.assert_called_once_with("Chopin")
            self.assert_stream(events, "base")
            phases=[e["phase"] for e in events if e.get("phase") in ("planning","searching")]
            self.assertEqual(phases,["planning","searching"])
            evidence = next(e for e in events if "sources" in e)
            self.assertEqual(evidence["sources"],[result])
            history = dict(position=0,call=evidence["searchCall"],sources=evidence["sources"])
            follow = self.post(dict(stream=True,variant="base",searchHistory=history,messages=[
                dict(role="user",content="private question"),dict(role="assistant",content="answer"),
                dict(role="user",content="follow up")]))
            self.assert_stream(follow, "base")
            self.assertEqual(lookup.call_count,1)
            lookup.return_value = []
            self.assertEqual(self.stream("base", "搜索肖邦", search=True, provider=provider)[-1]["error"], "no_sources")
            lookup.side_effect = TimeoutError()
            self.assertEqual(self.stream("base", "搜索肖邦", search=True, provider=provider)[-1]["error"], "search_failed")
            for params in [dict(search="query",provider=provider),dict(search=True,provider="bad"),
                           dict(searchHistory=history),dict(searchHistory=dict(position=-2))]:
                with self.assertRaises(HTTPError):
                    self.stream("base",**params)
            self.assertEqual(lookup.call_count,3)

    def test_reject_unexpected_tool_calls(self):
        for name,query in [("browse","Chopin"),("web_search","http://localhost"),("web_search","test@example.org"),
                           ("web_search",""),("web_search","a"*101)]:
            with self.assertRaises(api.ToolError):
                api.parse_call(dict(tool_calls=[dict(type="function",function=dict(name=name,
                    arguments=json.dumps({"query":query})))]))

    def test_cold_health_legacy_lora_and_on_demand_switch(self):
        initial=self.health()
        self.assertEqual(initial["apiVersion"],18)
        self.assertEqual(initial["context"],8192)
        self.assertEqual(initial["reasoningLevels"],{"light":0,"medium":256,"high":1024,"max":2048})
        self.assertTrue(all(m["maxTokens"] == 4096 for m in initial["models"]))
        self.assertEqual(initial["stats"]["state"],"cold")
        self.assertEqual([m["id"] for m in initial["models"]],["piano","base","gemma4","qwen35"])
        self.assertEqual(self.artifacts.calls,[])
        self.assertEqual(self.post({"q":"练琴"})["answer"],"piano")
        first=api.manager.proc
        self.assert_stream(self.stream("base"),"base")
        self.assertIs(first,api.manager.proc,"base and LoRA must reuse the same process")
        self.assert_stream(self.stream("gemma4"),"gemma4")
        self.assertIsNotNone(first.poll(),"old model must be unloaded")
        self.assert_stream(self.stream("qwen35"),"qwen35")
        h=self.health()
        self.assertEqual(h["stats"]["activeModel"],"qwen35")
        self.assertEqual(h["stats"]["served"],4)
        self.assertEqual(h["stats"]["models"]["qwen35"]["tokensPerSecond"],12.0)
        self.assertIn("rssMiB",h["stats"])

    def test_reasoning_levels_and_legacy_toggle(self):
        for level,budget in api.REASONING_LEVELS.items():
            events=self.stream("base","effort "+level,reasoningLevel=level)
            self.assert_stream(events,"base")
            selected=next(e for e in events if "tokens" in e)
            self.assertEqual((selected["reasoningLevel"],selected["reasoningBudget"]),(level,budget))
        legacy=self.stream("base","effort medium",thinking=True)
        self.assertEqual(next(e["reasoningBudget"] for e in legacy if "tokens" in e),256)
        for invalid in ({"reasoningLevel":"ultra"},{"reasoningLevel":[]},{"reasoningLevel":"max","thinking":False}):
            with self.assertRaises(HTTPError) as error:self.stream("base",**invalid)
            self.assertEqual(error.exception.code,400)

    def test_native_timing_and_missing_data(self):
        events=self.stream("base",thinking=True)
        self.assert_stream(events,"base")
        self.assertFalse(any("private mock" in str(e) for e in events))
        delta=next(e for e in events if e.get("delta"))
        self.assertEqual(delta["speed"],11.5)
        done=events[-1]
        self.assertEqual(done["speed"],12.0)
        perf=done["performance"]
        self.assertEqual(perf["promptSeconds"],.12)
        self.assertEqual(perf["promptTokensEvaluated"],12)
        self.assertEqual(perf["cachedPromptTokens"],33)
        self.assertEqual(perf["decodeSeconds"],.25)
        self.assertEqual(perf["decodedTokens"],3)
        self.assertIsNotNone(perf["reasoningWaitSeconds"])
        self.assertEqual(self.health()["stats"]["models"]["base"]["decodeTokensPerSecond"],12)
        events=self.stream("base","no timings")
        self.assert_stream(events,"base")
        self.assertIsNone(events[-1]["speed"])
        self.assertIsNone(events[-1]["performance"]["promptSeconds"])
        self.assertIsNone(next(e for e in events if e.get("delta"))["speed"])
        self.assertIsNone(self.health()["stats"]["tokensPerSecond"])

    def test_fit_uses_one_tokenization_when_history_fits(self):
        from unittest.mock import patch
        self.stream("base")
        messages=[dict(role="user",content="one"),dict(role="assistant",content="two"),
                  dict(role="user",content="three"),dict(role="assistant",content="four"),
                  dict(role="user",content="five")]
        with patch.object(api.manager,"backend",wraps=api.manager.backend) as backend:
            fitted=api.fit(messages,api.MODELS["base"],{"enable_thinking":False})
        self.assertEqual(fitted[1],0)
        self.assertEqual([c.args[0] for c in backend.call_args_list],["apply-template","tokenize"])

    def test_single_slot_keeps_8k_context_and_queues(self):
        from unittest.mock import patch
        from concurrent.futures import ThreadPoolExecutor
        with patch.object(api,"SLOTS",1):
            self.assert_stream(self.stream("base"),"base")
            cmd=api.manager.proc.args
            self.assertEqual(cmd[cmd.index("-c")+1],"8192")
            self.assertEqual(cmd[cmd.index("-np")+1],"1")
            self.assertEqual(self.health()["stats"]["slots"],1)
            with ThreadPoolExecutor(2) as pool:
                one=pool.submit(self.stream,"base","slow")
                deadline=time.monotonic()+2
                while self.health()["stats"]["active"]!=1:
                    self.assertLess(time.monotonic(),deadline);time.sleep(.01)
                two=pool.submit(self.stream,"base")
                self.assert_stream(one.result(),"base")
                second=two.result()
                self.assert_stream(second,"base")
                self.assertTrue(any(e.get("queue",0)>0 for e in second))

    def test_failed_qwen35_load_uses_base_and_reports_identity(self):
        self.assert_stream(self.stream("gemma4"),"gemma4")
        previous=api.manager.proc
        (self.root/"fail-qwen35").touch()
        events=self.stream("qwen35")
        self.assert_stream(events,"base")
        selection=next(e for e in events if e.get("requested")=="qwen35" and "fallback" in e)
        self.assertEqual(selection["model"],"base")
        self.assertTrue(selection["fallback"])
        self.assertIsNotNone(previous.poll())
        self.assertEqual(self.health()["stats"]["fallbacks"],1)

    def test_corrupt_download_does_not_stop_current_model(self):
        self.assert_stream(self.stream("piano"),"piano")
        old=api.manager.proc
        ensure=self.artifacts.ensure
        def fail(artifact,progress):
            if artifact==api.GEMMA:raise api.ModelUnavailable("checksum")
            return ensure(artifact,progress)
        self.artifacts.ensure=fail
        self.assert_stream(self.stream("gemma4"),"piano")
        self.assertIs(old,api.manager.proc)
        self.assertIsNone(old.poll())

    def test_upgrade_smoke_uses_existing_piano_variant_and_rate_limiter(self):
        self.assertTrue(api.upgrade_smoke(self.http.server_port))
        self.assertEqual(self.health()["stats"]["activeModel"],"piano")
        with api.condition:
            api.recent.extend([time.monotonic()]*10)
        with self.assertRaises(HTTPError) as error:
            self.post({"q":"hi"})
        self.assertEqual(error.exception.code,429)
        self.assertFalse(api.waiting)

    def test_idle_release_and_reload(self):
        self.assert_stream(self.stream("gemma4"),"gemma4")
        old=api.manager.proc
        api.manager.last_used=time.monotonic()-api.IDLE_SECONDS-1
        api.manager.idle()
        self.assertIsNotNone(old.poll())
        self.assertEqual(self.health()["stats"]["state"],"cold")
        self.assert_stream(self.stream("gemma4"),"gemma4")
        self.assertIsNot(old,api.manager.proc)

    def test_disconnect_before_first_token_releases_slot(self):
        # A real TCP reset on the downstream, while the fake llama-server is
        # doing silent prefill with only SSE comment pings. The gateway must
        # close upstream and release the slot, not run for all 12 seconds.
        self.assert_stream(self.stream("base"),"base")
        data=json.dumps(dict(stream=True,variant="base",thinking=False,
                    messages=[dict(role="user",content="cancel before first token")])).encode()
        conn=socket.create_connection(("127.0.0.1",self.http.server_port),timeout=5)
        try:
            request=(f"POST /api/tutor/qwen HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                     f"Content-Type: application/json\r\nOrigin: {api.origin}\r\n"
                     f"Content-Length: {len(data)}\r\n\r\n").encode()+data
            conn.sendall(request)
            deadline=time.monotonic()+3
            while not (self.root/"prefill-started").exists():
                self.assertLess(time.monotonic(),deadline);time.sleep(.02)
            conn.setsockopt(socket.SOL_SOCKET,socket.SO_LINGER,struct.pack("ii",1,0))
        finally:
            conn.close()
        deadline=time.monotonic()+6
        while self.health()["stats"]["active"] or not (self.root/"prefill-cancelled").exists():
            self.assertLess(time.monotonic(),deadline,"cancelled request held its inference slot")
            time.sleep(.05)
        self.assertFalse((self.root/"prefill-finished").exists())
        self.assert_stream(self.stream("base"),"base")
        self.assertEqual(self.health()["stats"]["errors"],0)

    def test_warm_retention_and_pressure_never_interrupt_active(self):
        from concurrent.futures import ThreadPoolExecutor
        from unittest.mock import patch
        m=api.MemoryState
        # Capacity known and enough memory: retain the same process past 5 min.
        api.manager.memory_reader=lambda:m(8*1024**3,2*1024**3,0)
        self.assert_stream(self.stream("base"),"base")
        old=api.manager.proc
        h=self.health()["stats"]
        self.assertEqual(h["idleSeconds"],900)
        self.assertEqual(h["cacheRamMiB"],int(old.args[old.args.index("--cache-ram")+1]))
        api.manager.last_used=time.monotonic()-301
        api.manager.idle()
        self.assertIs(api.manager.proc,old)
        # Tight memory shortens idle retention; a running generation is protected.
        api.manager.memory_reader=lambda:m(4096*api.MIB,4000*api.MIB,0)
        with ThreadPoolExecutor(1) as pool:
            active=pool.submit(self.stream,"base","slow")
            deadline=time.monotonic()+2
            while self.health()["stats"]["active"]!=1:
                self.assertLess(time.monotonic(),deadline);time.sleep(.01)
            api.manager.idle()
            self.assertIs(api.manager.proc,old)
            self.assert_stream(active.result(),"base")
        api.manager.last_used=time.monotonic()-31
        api.manager.idle()
        self.assertIsNone(api.manager.proc)
        self.assertIsNone(self.health()["stats"]["cacheRamMiB"])

    def test_context_trim_and_reject_invalid_or_disallowed_requests(self):
        events=self.post({"stream":True,"model":"qwen35","messages":[
            {"role":"user","content":"x"*4500},{"role":"assistant","content":"old"},
            {"role":"user","content":"new"}]})
        self.assert_stream(events,"qwen35")
        self.assertEqual(next(e["removed"] for e in events if "removed" in e),1)
        # 4500 current-turn fixture tokens fit the old 2048-output budget, not 4096.
        rejected=self.stream("qwen35","x"*4500)
        self.assertTrue(any(e.get("error")=="context" for e in rejected))
        fitting=self.stream("qwen35","x"*3600)
        self.assert_stream(fitting,"qwen35")
        self.assertLessEqual(next(e["tokens"] for e in fitting if "tokens" in e)+4096+8,8192)
        for data,code,site in [
            ({"stream":True,"variant":"../model","messages":[]},400,api.origin),
            ({"q":"hi"},403,"https://invalid.example"),
            ({"stream":True,"variant":"gemma4","messages":[{"role":"system","content":"hi"}]},400,api.origin),
            ({"q":"hi","model":"base","variant":"piano"},400,api.origin)]:
            with self.assertRaises(HTTPError) as error:self.post(data,site)
            self.assertEqual(error.exception.code,code)

    def test_pressure_signals(self):
        (self.root/"memory.max").write_text(str(5*1024**3))
        (self.root/"memory.current").write_text(str(2*1024**3))
        (self.root/"memory.stat").write_text("inactive_file 0")
        self.assertEqual(self.pressure(self.root),"memory_pressure")
        (self.root/"memory.current").write_text("0")
        (self.root/"cpu.max").write_text("149000 100000")
        self.assertIsNone(self.pressure(self.root))
        (self.root/"cpu.pressure").write_text("some avg10=42.5 avg60=22")
        self.assertEqual(self.pressure(self.root),"cpu_pressure")
        api.manager.slow_until=time.monotonic()+30
        self.assertEqual(self.pressure(self.root),"slow_decode")

    def test_parallel_priority_and_pressure(self):
        from concurrent.futures import ThreadPoolExecutor
        def until(predicate):
            deadline=time.monotonic()+3
            while not predicate(self.health()["stats"]):
                self.assertLess(time.monotonic(),deadline)
                time.sleep(.01)
        self.stream("base")
        with ThreadPoolExecutor(3) as pool:
            one=pool.submit(self.stream,"base","slow")
            until(lambda s:s["active"]==1)
            switch=pool.submit(self.stream,"gemma4")
            until(lambda s:s["waiting"]==1)
            self.check_pressure.return_value="memory_pressure"
            two=pool.submit(self.stream,"qwen35","slow")
            until(lambda s:s["active"]==2 and s["waiting"]==1)
            self.assert_stream(one.result(),"base")
            events=two.result()
            self.assert_stream(events,"base")
            self.assertTrue(any(e.get("fallback")=="memory_pressure" and e["model"]=="base" for e in events))
            self.assert_stream(switch.result(),"gemma4")
        self.check_pressure.return_value="cpu_pressure"
        self.assert_stream(self.stream("qwen35"),"base")
        self.check_pressure.return_value=None
        self.assert_stream(self.stream("qwen35"),"qwen35")

    def test_mixed_lora_waits_without_reloading_shared_family(self):
        from concurrent.futures import ThreadPoolExecutor
        self.assertFalse(api.batch_compatible("piano","base"))
        self.assertTrue(api.batch_compatible("piano","piano"))
        self.assert_stream(self.stream("piano"),"piano")
        worker=api.manager.proc
        with ThreadPoolExecutor(2) as pool:
            piano=pool.submit(self.stream,"piano","slow")
            deadline=time.monotonic()+3
            while self.health()["stats"]["active"]!=1:
                self.assertLess(time.monotonic(),deadline);time.sleep(.01)
            base=pool.submit(self.stream,"base")
            while self.health()["stats"]["waiting"]!=1:
                self.assertLess(time.monotonic(),deadline);time.sleep(.01)
            self.assertEqual(self.health()["stats"]["active"],1)
            self.assert_stream(piano.result(),"piano")
            events=base.result()
            self.assert_stream(events,"base")
            self.assertTrue(any(e.get("queue",0)>0 for e in events))
            self.assertIs(api.manager.proc,worker)

    def test_missing_sse_done_preserves_partial_and_releases_slot(self):
        events=self.stream("base","eof after finish")
        self.assertEqual("".join(e.get("delta", "") for e in events),"base")
        self.assertEqual(events[-1]["error"],"incomplete")
        self.assertFalse(any(e.get("done") for e in events))
        self.assertEqual(self.health()["stats"]["served"],0)
        self.assert_stream(self.stream("base"),"base")

    def test_cancelled_search_plan_does_not_lookup(self):
        from unittest.mock import patch
        config=api.MODELS["base"]
        self.stream("base")
        emitted=[]
        def check():
            # Cancellation during streamed tool fragments should prevent any
            # external search, not merely hide its result.
            if request.call_args and request.call_args.args[0]=="v1/chat/completions":
                raise api.Cancelled()
        with patch.object(api.manager,"request",wraps=api.manager.request) as request, patch.object(api,"search_web") as lookup:
            with self.assertRaises(api.Cancelled):
                api.call_search(config,[dict(role="user",content="private question")],lambda **e:emitted.append(e),check=check)
            lookup.assert_not_called()

    def test_invalid_streamed_tool_plans_never_lookup(self):
        from unittest.mock import patch
        provider=self.health()["search"]
        with patch.object(api,"search_web") as lookup:
            for question in ("incomplete plan","multiple plans"):
                events=self.stream("base",question,search=True,provider=provider)
                self.assertEqual(events[-1]["error"],"tool_call")
                self.assertFalse(any(e.get("searchCall") or e.get("done") for e in events))
            lookup.assert_not_called()
        self.assert_stream(self.stream("base"),"base")

    def test_disconnect_during_search_plan_releases_slot(self):
        from unittest.mock import patch
        self.assert_stream(self.stream("base"),"base")
        data=json.dumps(dict(stream=True,variant="base",thinking=False,search=True,
                    provider=self.health()["search"],messages=[dict(role="user",content="cancel plan before tool")])).encode()
        with patch.object(api,"search_web") as lookup:
            conn=socket.create_connection(("127.0.0.1",self.http.server_port),timeout=5)
            try:
                request=(f"POST /api/tutor/qwen HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                         f"Content-Type: application/json\r\nOrigin: {api.origin}\r\n"
                         f"Content-Length: {len(data)}\r\n\r\n").encode()+data
                conn.sendall(request)
                deadline=time.monotonic()+3
                while not (self.root/"planner-started").exists():
                    self.assertLess(time.monotonic(),deadline);time.sleep(.02)
                conn.setsockopt(socket.SOL_SOCKET,socket.SO_LINGER,struct.pack("ii",1,0))
            finally:
                conn.close()
            deadline=time.monotonic()+6
            while self.health()["stats"]["active"] or not (self.root/"planner-cancelled").exists():
                self.assertLess(time.monotonic(),deadline,"cancelled planner held its slot")
                time.sleep(.05)
            self.assertFalse((self.root/"planner-finished").exists())
            lookup.assert_not_called()
        self.assert_stream(self.stream("base"),"base")
        self.assertEqual(self.health()["stats"]["errors"],0)

    def test_requests_wait_fifo_and_switch_after_active_finishes(self):
        self.assert_stream(self.stream("piano"),"piano")
        out={}
        first=threading.Thread(target=lambda:out.update(a=self.stream("piano","slow")))
        first.start()
        deadline=time.monotonic()+2
        while not self.health()["stats"]["busy"]:
            self.assertLess(time.monotonic(),deadline);time.sleep(.02)
        second=threading.Thread(target=lambda:out.update(b=self.stream("gemma4")))
        second.start()
        first.join(15);second.join(15)
        self.assertFalse(first.is_alive());self.assertFalse(second.is_alive())
        self.assert_stream(out["a"],"piano")
        self.assert_stream(out["b"],"gemma4")
        self.assertTrue(any(e.get("queue",0)>=1 for e in out["b"]))
        self.assertEqual(self.health()["stats"]["activeModel"],"gemma4")

if __name__=="__main__":
    unittest.main(verbosity=2)
