#!/usr/bin/env python3
"""Build the double-clickable, single-file PianoPath app."""
from __future__ import annotations

import base64
import mimetypes
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "琴阶PianoPath.html"


def data_uri(relative_path: str) -> str:
    path = ROOT / relative_path
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    payload = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{payload}"


def main() -> None:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    data = (ROOT / "data.js").read_text(encoding="utf-8")
    app = (ROOT / "app.js").read_text(encoding="utf-8")

    for script in ("coach-model.js", "knowledge.js", "tutor.js", "tutor-guide.js", "assets/chat-render.js", "tutor-ui.js", "lake.js"):
        code = (ROOT / script).read_text(encoding="utf-8")
        pattern = r'<script src="' + re.escape(script) + r'(?:\?[^"]*)?"' + (' defer' if script == 'lake.js' else '') + r'></script>'
        html, count = re.subn(pattern, lambda _: '<script>' + code + '</script>', html, count=1)
        if count != 1:
            raise SystemExit(f"Standalone script not found: {script}")
    html = html.replace('</head>', '<!-- ' + (ROOT / 'assets/OFL.txt').read_text(encoding='utf8') + ' -->\n</head>')

    # The web build derives piano sample paths from a zone manifest. A single-file
    # build needs literal data URIs so the file can be opened directly from disk.
    piano_start = app.index("  const PIANO_SAMPLE_ZONES =")
    piano_end = app.index("  const PIANO_VELOCITY_LAYERS =", piano_start)
    zones = re.findall(r"\['([^']+)', '([^']+)', (\d+)\]", app[piano_start:piano_end])
    if not zones:
        raise SystemExit("Piano zone manifest not found.")
    layers = (3, 7, 11, 13, 16)
    samples: list[str] = []
    for name, file, midi in zones:
        for layer in layers:
            relative = f"assets/audio/piano/{file}v{layer}.mp3"
            samples.append(f'    ["{name}", "{data_uri(relative)}", {midi}, {layer}]')
    sources_line = '  const PIANO_SAMPLE_SOURCES = PIANO_SAMPLE_ZONES.flatMap(([name, file, midi]) => (\n    PIANO_VELOCITY_LAYERS.map((layer) => [name, `assets/audio/piano/${file}v${layer}.mp3`, midi, layer])\n  ));\n'
    if sources_line not in app:
        raise SystemExit("Piano sample manifest line not found.")
    app = app.replace(sources_line, "  const PIANO_SAMPLE_SOURCES = [\n" + ",\n".join(samples) + "\n  ];\n", 1)
    local_assets = sorted(
        {asset for asset in set(re.findall(r"assets/[A-Za-z0-9_./-]+", html + css + data + app))
         if not asset.startswith("assets/audio/piano/")}
    )
    replacements: dict[str, str] = {}
    for relative in local_assets:
        if (ROOT / relative).is_file():
            replacements[relative] = data_uri(relative)

    for relative, uri in replacements.items():
        html = html.replace(relative, uri)
        css = css.replace(relative, uri)
        data = data.replace(relative, uri)
        app = app.replace(relative, uri)

    html = re.sub(r"\s*<link rel=\"manifest\"[^>]*>", "", html)
    html = re.sub(
        r"\s*<script>\s*if \('serviceWorker' in navigator.*?</script>",
        "",
        html,
        count=1,
        flags=re.S,
    )
    html, count = re.subn(r'<link rel="stylesheet" href="styles\.css(?:\?[^"]*)?">',
        lambda _: "<style>\n" + css + "\n</style>", html, count=1)
    if count != 1:
        raise SystemExit("Standalone stylesheet not found")
    html = html.replace(
        '<script src="data.js"></script>',
        "<script>\n" + data + "\n</script>",
        1,
    )
    html = html.replace(
        '<script src="app.js"></script>',
        "<script>\n" + app + "\n</script>",
        1,
    )

    html = html.replace(
        '<span id="storageStatus" aria-live="polite">正在准备离线</span>',
        '<span id="storageStatus" aria-live="polite" data-state="local">单文件离线版</span>',
        1,
    )

    # Local documentation pages cannot be opened from a single-file build.
    # Point those links at the embedded, accessible in-app legal view instead.
    html = html.replace('href="privacy.html"', 'href="#privacy"')
    html = html.replace('href="terms.html"', 'href="#terms"')

    if re.search(r'(?:src|href)="assets/', html):
        raise SystemExit("Standalone build still contains local asset references.")
    if 'src="data.js"' in html or 'href="styles.css"' in html or 'src="app.js"' in html:
        raise SystemExit("Standalone build still contains external app-shell files.")

    OUTPUT.write_bytes(html.encode("utf-8"))
    print(f"Built {OUTPUT.name}: {OUTPUT.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
