"""Fixed-destination MadModel streaming adapter for PianoPath."""
import json
import os
import threading
import time
from collections import deque
from http.client import HTTPSConnection, HTTPException

TOKEN = os.environ.get('PIANOPATH_MADMODEL_TOKEN', '').strip()
MODEL = 'DeepSeek-V4.1-Flash'
HOST = 'madmodel.cs.tsinghua.edu.cn'
SYSTEM = (
    '你是琴阶的钢琴与乐理老师知音。使用简体中文纯文本，先给准确结论，再给简短练习。'
    '不确定请说明，不要假装听见了演奏。疼痛时请先停止引发疼痛的动作。'
    '左右手指法编号均从拇指1到小指5。C大调单八度上行右手12312345，左手54321321。'
)
slot = threading.BoundedSemaphore(1)
recent = deque()


def question(payload):
    text = payload.get('question')
    if set(payload) != {'question'} or not isinstance(text, str) or not 1 <= len(text.strip()) <= 800:
        raise ValueError('请输入 1 至 800 字的问题。')
    return text.strip()


def events(response):
    """Accept OpenAI-style SSE. Only pass visible assistant text to the client."""
    deadline = time.monotonic() + 90
    count = 0
    for _ in range(8192):
        line = response.readline(65537)
        if not line or len(line) > 65536 or time.monotonic() > deadline:
            break
        if not line.startswith(b'data:'):
            continue
        raw = line[5:].strip()
        if raw == b'[DONE]':
            if count:
                yield {'done': True}
                return
            break
        chunk = json.loads(raw)
        if 'error' in chunk:
            break
        if not chunk.get('choices'):
            continue
        choice = chunk['choices'][0]
        delta = (choice.get('delta') or {}).get('content')
        if isinstance(delta, str) and delta:
            count += len(delta)
            if count > 12000:
                break
            yield {'text': delta}
        reason = choice.get('finish_reason')
        if reason:
            if reason == 'stop' and count:
                yield {'done': True}
            else:
                yield {'error': '回答未完整生成，请缩短问题后重试。'}
            return
    yield {'error': '云端未返回完整回答，请稍后重试。'}


def stream(handler, text):
    if not slot.acquire(blocking=False):
        return handler.send_error_json(429, '正在回答另一个问题，请稍后再试。')
    connection = None
    started = False

    def emit(event):
        handler.wfile.write((json.dumps(event, ensure_ascii=False) + '\n').encode())
        handler.wfile.flush()

    try:
        now = time.monotonic()
        while recent and now - recent[0] >= 60:
            recent.popleft()
        if len(recent) >= 8:
            return handler.send_error_json(429, '每分钟最多 8 次，请稍后再试。')
        recent.append(now)
        payload = {
            'model': MODEL, 'temperature': 0.6, 'repetition_penalty': 1.2, 'stream': True,
            'messages': [{'role': 'system', 'content': SYSTEM}, {'role': 'user', 'content': text}],
        }
        connection = HTTPSConnection(HOST, timeout=35)
        connection.request('POST', '/v1/chat/completions', json.dumps(payload).encode(), {
            'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json',
            'Accept': 'text/event-stream',
        })
        response = connection.getresponse()
        # A campus sign-in redirect can indicate an additional network access requirement.
        # Never forward the bearer token to another URL.
        if 300 <= response.status < 400:
            return handler.send_error_json(502, '上游要求跳转，请检查校园网访问权限和 MadModel 登录状态。')
        if response.status in (401, 403):
            return handler.send_error_json(502, '上游登录令牌已过期或无权访问，请更新令牌并重启服务。')
        if response.status == 429:
            return handler.send_error_json(429, '云端限流或额度不足，请稍后重试。')
        if response.status != 200 or response.headers.get_content_type() != 'text/event-stream':
            return handler.send_error_json(502, '云端服务未返回预期的流式响应。')
        handler.send_response(200)
        handler.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
        handler.send_header('Cache-Control', 'no-store, no-transform')
        handler.send_header('X-Accel-Buffering', 'no')
        handler.send_header('Connection', 'close')
        handler.close_connection = True
        handler.end_headers()
        started = True
        for event in events(response):
            if TOKEN in event.get('text', ''):
                emit({'error': '回答异常，已停止。'})
                return
            emit(event)
    except (HTTPException, OSError, ValueError, TypeError, AttributeError, KeyError, IndexError):
        if not started:
            return handler.send_error_json(502, '暂时无法连接云端，请检查网络与上游服务。')
        try:
            emit({'error': '云端响应中断，请重试。'})
        except OSError:
            pass
    finally:
        if connection:
            connection.close()
        slot.release()
