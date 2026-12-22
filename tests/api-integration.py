#!/usr/bin/env python3
"""Integration tests for PianoPath account and sync API. No third-party deps."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def request_html(base, path):
    with urllib.request.urlopen(base + path, timeout=10) as response:
        return response.status, response.read().decode("utf-8")


def request(base, path, method="GET", body=None, cookie=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if cookie:
        headers["Cookie"] = cookie
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            return response.status, json.loads(response.read().decode()), response.headers.get("Set-Cookie")
    except urllib.error.HTTPError as error:
        try:
            payload = json.loads(error.read().decode())
        except Exception:
            payload = {}
        return error.code, payload, error.headers.get("Set-Cookie")


def main():
    temp = Path(tempfile.mkdtemp(prefix="pianopath-test-"))
    port = free_port()
    env = {**os.environ, "PORT": str(port), "PIANOPATH_DATA_DIR": str(temp), "PIANOPATH_NO_BROWSER": "1"}
    process = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(50):
            try:
                status, health, _ = request(base, "/api/health")
                if status == 200:
                    break
            except Exception:
                pass
            time.sleep(.1)
        else:
            raise RuntimeError("server did not start")
        for script in ("app.js", "data.js", "sw.js", "tutor.js", "knowledge.js", "tutor-guide.js", "tutor-ui.js"):
            with urllib.request.urlopen(f"{base}/{script}", timeout=10) as response:
                assert response.headers.get_content_type() == "text/javascript"
                assert response.headers["X-Content-Type-Options"] == "nosniff"
        status, result, _ = request(base, "/api/tutor/lookup", "POST", {"q": "三连音怎么练"})
        assert status == 200 and "三份" in result["cards"][0]["answer"]
        for route in ("web", "lookup"):
            for invalid in ("", "a" * 101, 3):
                assert request(base, "/api/tutor/" + route, "POST", {"q": invalid})[0] == 400
        assert health["accounts"] is True
        assert health["legalVersion"] == "2026-11-08"
        privacy_status, privacy_html = request_html(base, "/privacy.html")
        terms_status, terms_html = request_html(base, "/terms.html")
        assert privacy_status == 200 and "隐私政策" in privacy_html and "账户" in privacy_html
        assert terms_status == 200 and "服务条款" in terms_html and "版权" in terms_html
        status, default_plan, _ = request(base, "/api/plan/default")
        assert status == 200 and default_plan["ok"] is True
        assert default_plan["profile"]["practiceDays"] == [1, 3, 5, 6]
        status, planned, _ = request(base, "/api/plan", "POST", {
            "daysPerWeek": 3,
            "sessionMinutes": 50,
            "level": "zero",
            "style": "classical",
            "practiceDays": [2, 4, 6],
            "practiceTime": "18:30",
        })
        assert status == 200 and planned["ok"] is True
        assert planned["profile"]["weeklyMinutes"] == 150
        assert planned["profile"]["practiceDays"] == [2, 4, 6]
        assert planned["profile"]["practiceTime"] == "18:30"
        assert sum(planned["allocation"].values()) > 0
        email = f"test-{time.time_ns()}@example.com"
        status, no_consent, _ = request(base, "/api/auth/register", "POST", {"email": email, "password": "PianoPath123!", "name": "Test User"})
        assert status == 400 and "同意" in no_consent["error"]
        status, stale_consent, _ = request(base, "/api/auth/register", "POST", {"email": email, "password": "PianoPath123!", "name": "Test User", "consentAccepted": True, "consentVersion": "old"})
        assert status == 400
        status, created, cookie = request(base, "/api/auth/register", "POST", {"email": email, "password": "PianoPath123!", "name": "Test User", "consentAccepted": True, "consentVersion": "2026-11-08"})
        assert status == 200, (status, created)
        assert created["user"]["name"] == "Test User"
        assert cookie and "HttpOnly" in cookie
        import sqlite3
        with sqlite3.connect(temp / "pianopath.db") as db:
            consent = db.execute("SELECT consent_version, consent_at FROM users WHERE email = ?", (email,)).fetchone()
        assert consent and consent[0] == "2026-11-08" and consent[1]
        cookie = cookie.split(";", 1)[0]
        status, me, _ = request(base, "/api/auth/me", cookie=cookie)
        assert status == 200 and me["authenticated"] is True
        state = {"profile": {"weeklyMinutes": 240}, "history": [{"id": "w1d1", "date": "2026-11-06", "minutes": 60}], "completed": {"w1d1": {"id": "w1d1"}}}
        status, saved, _ = request(base, "/api/sync", "POST", {"state": state, "baseRevision": 0}, cookie)
        assert status == 200 and saved["revision"] == 1
        status, pulled, _ = request(base, "/api/sync", cookie=cookie)
        assert status == 200 and pulled["state"]["history"][0]["id"] == "w1d1"
        status, conflict, _ = request(base, "/api/sync", "POST", {"state": {"x": 1}, "baseRevision": 0}, cookie)
        assert status == 409 and conflict["error"] == "conflict"
        status, logged, cookie2 = request(base, "/api/auth/login", "POST", {"email": email, "password": "PianoPath123!"})
        assert status == 200 and cookie2
        status, pulled2, _ = request(base, "/api/sync", cookie=cookie2.split(";", 1)[0])
        assert status == 200 and pulled2["revision"] == 1
        status, wrong_delete, _ = request(base, "/api/auth/delete", "POST", {"confirmation": "wrong"}, cookie)
        assert status == 400
        status, deleted, delete_cookie = request(base, "/api/auth/delete", "POST", {"confirmation": "DELETE"}, cookie)
        assert status == 200 and deleted["ok"] is True
        assert delete_cookie and "Max-Age=0" in delete_cookie
        status, deleted_me, _ = request(base, "/api/auth/me", cookie=cookie)
        assert status == 200 and deleted_me["authenticated"] is False
        status, deleted_login, _ = request(base, "/api/auth/login", "POST", {"email": email, "password": "PianoPath123!"})
        assert status == 401
        status, logged_out, _ = request(base, "/api/auth/logout", "POST", {}, cookie)
        assert status == 200
        status, unauthenticated, _ = request(base, "/api/auth/me", cookie=cookie)
        assert status == 200 and unauthenticated["authenticated"] is False
        status, db_probe, _ = request(base, "/data/pianopath.db")
        assert status == 404
        print(json.dumps({"ok": True, "checks": ["legal-pages", "plan-generation", "legal-consent-required", "register", "session", "sync", "revision-conflict", "login", "delete-account", "logout", "private-db"]}, ensure_ascii=False))
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
        shutil.rmtree(temp, ignore_errors=True)


if __name__ == "__main__":
    main()
