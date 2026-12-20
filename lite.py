"""Optional local Qwen3 inference. Only bounded pitch data crosses the API."""
import json
import os
import threading
import time
from urllib.request import Request, urlopen

ENABLED = os.environ.get("PIANOPATH_LITE") == "1"
SLOT = threading.BoundedSemaphore(1)
RECENT = {}
SYSTEM = "你是钢琴老师。根据按键表现选最合适的一种练法。相邻键混淆或八度错误优先定位，反复错优先拆分，无错可用记忆。只输出带method字段的JSON。"
NAMES = "C C# D D# E F F# G G# A A# B".split()


def pitch(n):
    return NAMES[n % 12] + str(n // 12 - 1)


def summary(data):
    def valid(n):
        return type(n) is int and 48 <= n <= 74

    if set(data) != {"notes", "wrong", "target", "count"}:
        raise ValueError("invalid fields")
    notes, wrong, target, count = (data[k] for k in ("notes", "wrong", "target", "count"))
    if (not isinstance(notes, list) or not 1 <= len(notes) <= 3 or not all(map(valid, notes))
            or type(count) is not int or not 0 <= count <= 10000):
        raise ValueError("invalid notes")
    fragment = "、".join(map(pitch, notes))
    if count == 0 and wrong is None and target is None:
        return f"本轮没有错音。请用片段{fragment}设计一个巩固练习。"
    if not count or not valid(wrong) or not valid(target) or target not in notes or wrong == target:
        raise ValueError("invalid correction")
    direction = "左" if target < wrong else "右"
    return (f"练习片段{fragment}。目标{pitch(target)}重试{count}次，最后误按{pitch(wrong)}。"
            f"从误按的键往{direction}数{abs(target-wrong)}个半音到目标。请给出找准目标音的练法。")


def exercises(data):
    line = "、".join(map(pitch, data["notes"]))
    target, wrong = data["target"], data["wrong"]
    if target is None:
        return {
            "记忆": f"念一遍{line}，再遮住音名提示弹一次。连续两遍弹准就完成。",
            "预读": f"慢弹{line}，每次落键前先说出下一个音。连续两遍弹准就完成。",
        }
    side = "左" if target < wrong else "右"
    step = abs(target - wrong)
    return {
        "定位": f"从{pitch(wrong)}往{side}数{step}个半音到{pitch(target)}，黑白键都算，不数起点。再慢弹{line}，连续两遍弹准就完成。",
        "拆分": f"先单独找到并弹准{pitch(target)}三次，再把它放回{line}。连续两遍不按错键就完成。",
        "预读": f"先在键盘上指认{line}，在{pitch(target)}处稍停。再慢弹两遍，每遍都弹准就完成。",
    }


def advise(data):
    prompt = summary(data)
    if not SLOT.acquire(blocking=False):
        return 429, {"error": "busy"}
    try:
        now = time.monotonic()
        if RECENT.get("until", 0) <= now:
            RECENT.clear()
        RECENT.setdefault("until", now + 60)
        if RECENT.get("calls", 0) >= 12:
            return 429, {"error": "busy"}
        RECENT["calls"] = RECENT.get("calls", 0) + 1
        choices = exercises(data)
        body = {
            "model": "qwen3:1.7b", "temperature": 0, "max_tokens": 40,
            "chat_template_kwargs": {"enable_thinking": False},
            "response_format": {"type": "json_schema", "json_schema": {"name": "exercise", "schema": {
                "type": "object", "properties": {"method": {"type": "string", "enum": list(choices)}},
                "required": ["method"], "additionalProperties": False}}},
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": prompt + " 候选：" + "、".join(choices) + " /no_think"},
            ],
        }
        request = Request("http://127.0.0.1:8080/v1/chat/completions",
                          data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=26) as response:
            choice = json.loads(response.read(65536))["choices"][0]
        text = choice["message"]["content"].split("</think>")[-1].strip()
        if choice.get("finish_reason") == "length" or not text or "<think>" in text or len(text) > 220:
            raise ValueError("incomplete advice")
        method = json.loads(text)["method"]
        return 200, {"advice": choices[method]}
    except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        return 503, {"error": "unavailable"}
    finally:
        SLOT.release()
