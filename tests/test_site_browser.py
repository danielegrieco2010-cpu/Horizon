"""The site in a real browser: language switch, editions, missing notes, offline and weak network.

Jekyll is not needed: python-liquid renders the same templates. Runs only where both extras are
installed (see ci.yml):  uv run --extra dev --with playwright --with python-liquid==3.0.0 python -m pytest tests/test_site_browser.py
"""

import json
import os
import shutil
import threading
import time
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import markdown
import pytest

liquid = pytest.importorskip("liquid")
sync_api = pytest.importorskip("playwright.sync_api")

from src.ai.summarizer import DailySummarizer  # noqa: E402
from src.models import ContentArtifact, ContentBlock  # noqa: E402
from src.services.pages import save_pages_post, style_metadata_line  # noqa: E402
from tests.test_reliable_text import _trending  # noqa: E402
from tests.test_summarizer import _make_item  # noqa: E402

DOCS = Path(__file__).parents[1] / "docs"


def _posts(tmp_path, monkeypatch):
    """Posts written by the real publishing code: two languages on 1 January, Italian only the day before."""
    monkeypatch.chdir(tmp_path)
    item = _make_item(1)
    summarizer = DailySummarizer()
    posts = []
    for day, hour, lang, missing in [("2027-01-01", "08", "it", ["CNBC Finance"]), ("2027-01-01", "08", "en", []),
                                     ("2026-12-31", "20", "it", [])]:
        item.processing.artifacts[lang] = ContentArtifact(language=lang, title=f"Story {lang}", blocks=[
            ContentBlock(id="summary", title="Summary", content="Body", primary=True)])
        monkeypatch.setenv("HORIZON_EDITION", hour)
        view = summarizer.build_view([item], lang)
        text = save_pages_post(summarizer.render_view(view, day, 40, style_line=style_metadata_line,
                                                     repo=_trending() if day == "2027-01-01" else None), day, lang, missing)
        body = text.read_text(encoding="utf-8").split("---\n", 2)[2].replace("{% raw %}", "").replace("{% endraw %}", "")
        posts.append({"date": datetime.fromisoformat(f"{day}T{hour}:00"), "lang": lang, "title": "Horizon",
                      "missing": ", ".join(missing), "url": f"/{day.replace('-', '/')}/summary-{lang}-{hour}.html",
                      "content": markdown.markdown(body, extensions=["extra"])})
    return posts


def _build(out, posts):
    env = liquid.Environment()
    env.filters["relative_url"] = lambda *args: "/Horizon" + str(args[-1])
    env.filters["jsonify"] = lambda *args: json.dumps(args[-1], default=str, ensure_ascii=False)
    head = (DOCS / "_includes/head-custom.html").read_text(encoding="utf-8")
    layout = (DOCS / "_layouts/default.html").read_text(encoding="utf-8")
    layout = layout.replace("{% seo %}", "").replace("{% include head-custom.html %}", head)
    site = {"posts": posts, "lang": "it", "data": {"editions": {"count": 2}}, "github": {"build_revision": "1"}}
    shutil.copytree(DOCS / "assets", out / "assets")
    shutil.copy(DOCS / "sw.js", out)
    shutil.copy(DOCS / "manifest.webmanifest", out)
    index = (DOCS / "index.md").read_text(encoding="utf-8").split("---\n", 2)[2]
    pages = [({"url": "/", "title": "Horizon"}, env.render(index, {"site": site, "page": {}}), "index.html")]
    pages += [(post, post["content"], post["url"].lstrip("/")) for post in posts]
    for page, content, name in pages:
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        (out / name).write_text(env.render(layout, {"site": site, "page": page, "content": content}), encoding="utf-8")


def test_site_in_a_browser(tmp_path, monkeypatch):
    out = tmp_path / "www" / "Horizon"
    out.mkdir(parents=True)
    _build(out, _posts(tmp_path, monkeypatch))
    slow = threading.Event()

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if slow.is_set():
                time.sleep(20)
            super().do_GET()

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(out.parent)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/Horizon/"
    edition = base + "2027/01/01/summary-it-08.html"

    with sync_api.sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.environ.get("BROWSER_CHANNEL"))
        context = browser.new_context(**playwright.devices["iPhone 13"])
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        page.goto(base)
        # two editions a day: only the 8 and 20 circles
        assert page.locator(".orb b").all_inner_texts() == ["8", "20"]
        page.click(".lang button[data-lang=en]")
        assert "edition" in page.locator("#home .hero").inner_text()

        page.locator(".orb.on").click()
        page.wait_for_selector("article")
        assert page.url.endswith("summary-en-08.html")
        page.click(".lang button[data-lang=it]")
        page.wait_for_url("**/summary-it-08.html")
        page.wait_for_selector("article a.open")
        assert "CNBC Finance" in page.locator(".only").inner_text()
        # the repository box survives the rebuild, after the news, and is not counted as one
        assert page.locator("article").count() == 1
        box = page.locator("main .repo-day-line")
        assert "Repo del giorno" in box.inner_text() and "12.345 stelle" in box.inner_text()
        assert box.bounding_box()["y"] > page.locator("article").bounding_box()["y"]
        if shot := os.environ.get("HORIZON_SCREENSHOT"):
            page.screenshot(path=shot, full_page=True)

        page.evaluate("localStorage.setItem('horizon-lang', 'en')")
        page.goto(base + "2026/12/31/summary-it-20.html")
        page.wait_for_selector("article")
        assert "only available in Italian" in page.locator(".only").inner_text()

        page.goto(edition)
        page.evaluate("navigator.serviceWorker.ready")
        page.reload()
        page.wait_for_load_state("networkidle")
        context.set_offline(True)
        page.reload()
        page.wait_for_selector("article")
        context.set_offline(False)

        page.reload()
        page.wait_for_load_state("networkidle")
        slow.set()
        start = time.time()
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector("article")
        assert time.time() - start < 9, "a weak network must fall back to the saved copy"
        slow.clear()

        assert errors == []
        browser.close()
    server.shutdown()
