"""Read-only piano cards and a bounded Wikipedia search. No prompts are retained."""
import json
import re
import threading
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

WEB = "https://zh.wikipedia.org/w/rest.php/v1/search/page?"
SLOTS = threading.BoundedSemaphore(4)


def seed(connection):
    source = Path(__file__).with_name("knowledge.js").read_text(encoding="utf8")
    cards = json.loads(source.split("=", 1)[1].strip().rstrip(";"))
    connection.execute("""CREATE TABLE IF NOT EXISTS tutor_cards (
        title TEXT PRIMARY KEY, category TEXT NOT NULL, keywords TEXT NOT NULL,
        answer TEXT NOT NULL, tip TEXT NOT NULL)""")
    connection.execute("DELETE FROM tutor_cards")
    connection.executemany("INSERT INTO tutor_cards VALUES (?,?,?,?,?)",
        [(title, cat, "|".join(terms), answer, tip) for cat, title, terms, answer, tip in cards])


def lookup(connection, query):
    results = []
    for title, cat, words, answer, tip in connection.execute("SELECT * FROM tutor_cards"):
        terms = [title, *words.split("|")]
        key = "".join(query.lower().split())
        rank = max((100 if key == t else len(t)+5 if t in key else
                    1 if len(key)>=2 and key in t else 0)
                   for t in ("".join(term.lower().split()) for term in terms))
        if rank:
            results.append((rank, dict(title=title, category=cat, answer=answer, tip=tip)))
    return [r for _, r in sorted(results, key=lambda pair: -pair[0])[:3]]


def web(query):
    if not SLOTS.acquire(blocking=False):
        return 429, {"error": "busy"}
    try:
        request = Request(WEB + urlencode({"q": query, "limit": 5}),
                          headers={"User-Agent": "PianoPath/2.4 (https://github.com/secularize1/pianopath)"})
        with urlopen(request, timeout=5) as response:
            pages = json.loads(response.read(256_000))["pages"]
        if not isinstance(pages, list):
            raise ValueError("invalid results")
        results = []
        for page in pages[:5]:
            if isinstance(page, dict) and isinstance(page.get("title"), str) and page["title"]:
                results.append(dict(title=page["title"][:180],
                                    excerpt=re.sub("<[^>]*>", "", str(page.get("excerpt") or ""))[:220]))
        return 200, {"pages": results}
    except (OSError, ValueError, TypeError, KeyError):
        return 502, {"error": "search_unavailable"}
    finally:
        SLOTS.release()
