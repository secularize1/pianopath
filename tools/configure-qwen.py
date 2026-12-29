"""Update the public inference origin before publishing index.html."""
import os
import re
from pathlib import Path

origin = os.getenv("QWEN_API_ORIGIN", "").strip().rstrip("/")
if origin and not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?", origin):
    raise SystemExit("QWEN_API_ORIGIN must be an HTTPS origin without a path")
page = Path("index.html")
html, count = re.subn(r'<meta name="qwen-api" content="[^"]*">',
                      f'<meta name="qwen-api" content="{origin}">', page.read_text("utf8"))
if count != 1:
    raise SystemExit("Missing or duplicate qwen-api meta tag")
page.write_text(html, encoding="utf8")
