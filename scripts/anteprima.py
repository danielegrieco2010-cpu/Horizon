"""Build the site without Jekyll and serve it on the local network, to try it on a phone.

    uv run --with python-liquid==3.0.0 python scripts/anteprima.py

Shows the editions that are online (read from origin/gh-pages) with the local look.
python-liquid renders the same templates Jekyll does; the browser test uses build() too.
"""

import json
import shutil
import socket
import subprocess
import tempfile
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import liquid
import markdown

ROOT = Path(__file__).parents[1]
DOCS = ROOT / "docs"


def build(out: Path, posts: list[dict], editions: int = 2) -> None:
    """Write the site with these posts (newest first) into ``out``, served as /Horizon/."""
    env = liquid.Environment()
    env.filters["relative_url"] = lambda *args: "/Horizon" + str(args[-1])
    env.filters["jsonify"] = lambda *args: json.dumps(args[-1], default=str, ensure_ascii=False)
    head = (DOCS / "_includes/head-custom.html").read_text(encoding="utf-8")
    layout = (DOCS / "_layouts/default.html").read_text(encoding="utf-8")
    layout = layout.replace("{% seo %}", "<title>Horizon</title>").replace("{% include head-custom.html %}", head)
    site = {"posts": posts, "lang": "it", "github": {"build_revision": "1"},
            "data": {"editions": {"count": editions}}}
    shutil.copytree(DOCS / "assets", out / "assets", dirs_exist_ok=True)
    shutil.copy(DOCS / "sw.js", out)
    shutil.copy(DOCS / "manifest.webmanifest", out)
    index = (DOCS / "index.md").read_text(encoding="utf-8").split("---\n", 2)[2]
    pages = [({"url": "/", "title": "Horizon"}, env.render(index, {"site": site, "page": {}}), "index.html")]
    pages += [(post, post["content"], post["url"].lstrip("/")) for post in posts]
    for page, content, name in pages:
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(env.render(layout, {"site": site, "page": page, "content": content}), encoding="utf-8")


def post_from(name: str, text: str) -> dict:
    """A post as Jekyll would give it to the templates; ``name`` is its file name."""
    _, front, body = text.split("---\n", 2)
    meta = dict(line.split(": ", 1) for line in front.strip().splitlines())
    day, _, clock = meta["date"].partition(" ")
    slug = name.removesuffix(".md")[11:]
    body = body.replace("{% raw %}", "").replace("{% endraw %}", "")
    return {"date": datetime.fromisoformat(f"{day}T{clock or '00:00:00'}"), "lang": meta["lang"].strip('"'),
            "title": meta["title"].strip('"'), "missing": meta.get("missing", "").strip('"'),
            "url": f"/{day.replace('-', '/')}/{slug}.html",
            "content": markdown.markdown(body, extensions=["extra"])}


def online_posts() -> list[dict]:
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True, text=True).stdout

    git("fetch", "-q", "origin", "gh-pages")
    names = git("ls-tree", "--name-only", "origin/gh-pages", "_posts/").split()
    posts = [post_from(name.removeprefix("_posts/"), git("show", f"origin/gh-pages:{name}")) for name in names]
    return sorted(posts, key=lambda post: post["date"], reverse=True)


def main() -> None:
    folder = Path(tempfile.mkdtemp(prefix="horizon-"))
    build(folder / "Horizon", online_posts())
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect(("10.255.255.255", 1))  # sends nothing: only picks the local network address
        address = probe.getsockname()[0]
    server = ThreadingHTTPServer(("0.0.0.0", 8765), partial(SimpleHTTPRequestHandler, directory=str(folder)))
    print(f"\nDal telefono, sulla stessa rete Wi-Fi:  http://{address}:8765/Horizon/\nPer fermare: Ctrl+C\n", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
