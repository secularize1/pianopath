import io
import json
import threading
import unittest
from email.message import Message
from http.client import HTTPConnection
from unittest.mock import patch

import madmodel
import server


def upstream(status=200):
    response = io.BytesIO((
        'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\n'
        'data: {"choices":[{"delta":{"content":"右手"}}]}\n\n'
        'data: {"choices":[{"delta":{"content":"12312345"}}]}\n\n'
        'data: [DONE]\n\n'
    ).encode())
    response.status = status
    response.headers = Message()
    response.headers['Content-Type'] = 'text/event-stream; charset=utf-8'
    return response


class CloudTest(unittest.TestCase):
    def setUp(self):
        http = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.server_close)
        self.addCleanup(http.shutdown)
        self.host = f'127.0.0.1:{http.server_port}'
        madmodel.recent.clear()
        self.addCleanup(madmodel.recent.clear)
        token = patch.object(madmodel, 'TOKEN', 'test-only')
        token.start()
        self.addCleanup(token.stop)
        client = patch.object(madmodel, 'HTTPSConnection')
        self.conn = client.start().return_value
        self.addCleanup(client.stop)

    def post(self, origin=None, **extra):
        client = HTTPConnection(self.host, timeout=5)
        self.addCleanup(client.close)
        body = json.dumps(dict(question='右手？', **extra))
        client.request('POST', '/api/coach/chat', body, {
            'Content-Type': 'application/json', 'Origin': origin or 'http://' + self.host})
        response = client.getresponse()
        return response.status, response.read().decode()

    def test_chat(self):
        self.conn.getresponse.return_value = upstream()
        status, body = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(list(map(json.loads, body.splitlines())), [
            {'text': '右手'}, {'text': '12312345'}, {'done': True}])
        method, path, data, headers = self.conn.request.call_args.args
        self.assertEqual((method, path), ('POST', '/v1/chat/completions'))
        self.assertEqual(headers['Authorization'], 'Bearer test-only')
        payload = json.loads(data)
        self.assertEqual(payload.pop('messages')[-1], {'role': 'user', 'content': '右手？'})
        self.assertEqual(payload, dict(model='DeepSeek-V4.1-Flash', temperature=0.6,
                                       repetition_penalty=1.2, stream=True))

    def test_rejected(self):
        self.assertEqual(self.post(origin='https://example.org')[0], 403)
        self.assertEqual(self.post(model='other')[0], 400)
        with patch.object(madmodel, 'TOKEN', ''):
            self.assertEqual(self.post()[0], 403)
        self.conn.request.assert_not_called()

    def test_login_redirect(self):
        response = upstream(307)
        response.headers['Location'] = 'https://example.org/login'
        self.conn.getresponse.return_value = response
        status, body = self.post()
        self.assertEqual(status, 502)
        self.assertIn('跳转', json.loads(body)['error'])
        self.conn.request.assert_called_once()

    def test_expired(self):
        self.conn.getresponse.return_value = upstream(401)
        status, body = self.post()
        self.assertEqual(status, 502)
        self.assertIn('过期', json.loads(body)['error'])
        self.assertNotIn('test-only', body)

    def test_incomplete(self):
        for end in (b'', b'data: {"choices":[{"finish_reason":"length"}]}\n'):
            events = list(madmodel.events(io.BytesIO(b'data: {"choices":[{"delta":{"content":"a"}}]}\n' + end)))
            self.assertIn('error', events[-1])
