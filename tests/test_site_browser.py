"""The site in a real browser: language switch, editions, missing notes, offline and weak network.

Jekyll is not needed: scripts/anteprima.py renders the same templates with python-liquid. Runs only where both extras are
installed (see ci.yml):  uv run --extra dev --with playwright --with python-liquid==3.0.0 python -m pytest tests/test_site_browser.py
"""

import os
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

pytest.importorskip("liquid")
sync_api = pytest.importorskip("playwright.sync_api")

from src.ai.summarizer import DailySummarizer  # noqa: E402
from src.models import ContentArtifact, ContentBlock  # noqa: E402
from src.services.pages import save_pages_post, style_metadata_line  # noqa: E402
from scripts.anteprima import build, post_from  # noqa: E402
from tests.test_reliable_text import _trending  # noqa: E402
from tests.test_summarizer import _make_item  # noqa: E402

DOCS = Path(__file__).parents[1] / "docs"


WRITTEN = [("2027-01-01", "08", "it", ["CNBC Finance"]), ("2027-01-01", "08", "en", []),
           ("2026-12-31", "20", "it", [])]


def _posts(tmp_path, monkeypatch, written=WRITTEN):
    """Posts written by the real publishing code: two languages on 1 January, Italian only the day before."""
    monkeypatch.chdir(tmp_path)
    items = [_make_item(i) for i in (1, 2, 3)]
    items[1].processing.analysis.score = 9.0  # the second one written is the most important
    for item in items:
        item.metadata["feed_name"] = "Simon Willison"
    summarizer = DailySummarizer()
    posts = []
    for day, hour, lang, missing in written:
        for number, item in enumerate(items, 1):
            item.processing.artifacts[lang] = ContentArtifact(language=lang, title=f"River-{number} story {lang}", blocks=[
                ContentBlock(id="summary", title="Summary", content="Body", primary=True),
                ContentBlock(id="background", title="Background", content="Some context")])
        monkeypatch.setenv("HORIZON_EDITION", hour)
        view = summarizer.build_view(items, lang)
        path = save_pages_post(summarizer.render_view(view, day, 40, style_line=style_metadata_line,
                                                     repo=_trending() if day == "2027-01-01" else None), day, lang, missing)
        posts.append(post_from(path.name, path.read_text(encoding="utf-8")))
    return posts


def test_site_in_a_browser(tmp_path, monkeypatch):
    out = tmp_path / "www" / "Horizon"
    out.mkdir(parents=True)
    build(out, _posts(tmp_path, monkeypatch))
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

        page.clock.set_fixed_time("2027-01-01T10:00:00+01:00")  # between the two editions of the day
        page.goto(base)
        # one drop per story, and the title of the most important one
        page.wait_for_selector(".drop", state="attached")
        assert page.locator(".drop").count() == 3
        assert page.inner_text(".bottom h1") == "River-2 story it"
        assert page.locator(".editions button").all_inner_texts() == ["8 am\n3 notizie", "8 pm\nin arrivo"]
        assert page.locator(".lang button").all_inner_texts() == ["IT", "EN"]
        page.click(".lang [data-lang=en]")
        assert page.get_attribute(".lang [data-lang=en]", "aria-pressed") == "true"
        assert page.locator(".editions button").all_inner_texts() == ["8 am\n3 stories", "8 pm\ncoming"]
        assert page.inner_text(".bottom h1") == "River-2 story en"
        assert "3 stories" in page.inner_text(".why")

        # a drop (here from the keyboard) changes the title, and the title opens that story
        page.wait_for_selector(".drop", state="attached")
        page.locator(".drop").nth(1).focus()
        page.keyboard.press("Enter")
        assert page.inner_text(".bottom h1") == "River-1 story en"
        page.click(".bottom h1 a")
        page.wait_for_selector("details[open]")
        assert "summary-en-08.html#item-" in page.url
        assert "River-1 story en" in page.inner_text("details[open]")

        # most important first and open, the others closed; no tags, no scores
        page.evaluate("localStorage.setItem('horizon-lang', 'it')")
        page.goto(edition)
        page.wait_for_selector(".story")
        assert page.locator(".story").count() == 3 and page.locator("details[open]").count() == 0
        assert page.inner_text(".story.lead h1") == "River-2 story it"
        text = page.inner_text("main")
        assert "Body" in text and "Some context" in text and "Simon Willison, 25 aprile. Leggi la fonte" in text
        assert "Background" not in text and "/10" not in text and "Etichette" not in text
        page.locator("summary").first.click()
        assert page.locator("details[open]").count() == 1
        # the repository and the unreached sources stay at the bottom, as plain text
        box = page.locator("main .repo-day-line")
        assert "Repo del giorno" in box.inner_text() and "12.345 stelle" in box.inner_text()
        assert box.bounding_box()["y"] > page.locator(".story").last.bounding_box()["y"]
        assert "CNBC Finance" in page.inner_text(".only")
        if shot := os.environ.get("HORIZON_SCREENSHOT"):
            page.screenshot(path=shot, full_page=True)

        page.goto(base + "#giorni")
        assert "Sera, 3 notizie" in page.inner_text("#home")

        page.evaluate("localStorage.setItem('horizon-lang', 'en')")
        page.goto(base + "2026/12/31/summary-it-20.html")
        page.wait_for_selector(".story")
        assert "only available in Italian" in page.inner_text("main")

        # reduced motion: a still drawing
        calm = browser.new_context(**playwright.devices["iPhone 13"], reduced_motion="reduce")
        still = calm.new_page()
        still.goto(base)
        still.wait_for_selector("canvas.ink[data-engine=still][data-running=false]")
        calm.close()

        page.goto(edition)
        page.evaluate("navigator.serviceWorker.ready")
        page.reload()
        page.wait_for_load_state("networkidle")
        context.set_offline(True)
        page.reload()
        page.wait_for_selector(".story")
        page.goto(base)  # the home page and its shapes are there too
        page.wait_for_function("[...document.querySelectorAll('.editions img')].every(i => i.complete && i.naturalWidth)")
        assert page.locator(".editions button").count() == 2
        page.goto(edition)
        context.set_offline(False)

        page.reload()
        page.wait_for_load_state("networkidle")
        slow.set()
        start = time.time()
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".story")
        assert time.time() - start < 9, "a weak network must fall back to the saved copy"
        slow.clear()

        assert errors == []
        browser.close()
    server.shutdown()


YESTERDAY = [("2026-12-31", "20", "it", [])]
MORNING = [("2027-01-01", "08", "it", []), ("2027-01-01", "08", "en", [])]
NOON = [("2027-01-01", "12", "it", [])]
EVENING = [("2027-01-01", "20", "it", []), ("2027-01-01", "20", "en", [])]


def test_edition_buttons_in_a_browser(tmp_path, monkeypatch):
    out = tmp_path / "www" / "Horizon"
    out.mkdir(parents=True)
    every = _posts(tmp_path, monkeypatch, YESTERDAY + MORNING + NOON + EVENING)
    written = dict(zip([(day, hour, lang) for day, hour, lang, _ in YESTERDAY + MORNING + NOON + EVENING], every))
    published = [time.time()]

    def publish(*groups, title=""):
        keys = [(day, hour, lang) for group in groups for day, hour, lang, _ in group]
        posts = sorted((written[key] for key in keys), key=lambda post: post["date"], reverse=True)
        build(out, [post | {"content": post["content"].replace("story it", "story it" + title)} for post in posts])
        published[0] += 2  # the test server compares whole seconds
        os.utime(out / "index.html", (published[0], published[0]))

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(out.parent)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/Horizon/"

    with sync_api.sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=os.environ.get("BROWSER_CHANNEL"))
        errors = []

        def open_at(clock, width=390, height=844, running=False, motion="reduce"):
            # one page at a time and still ink: pages left animating starve a machine without a graphics card
            for context in browser.contexts:
                context.close()
            context = browser.new_context(viewport={"width": width, "height": height}, has_touch=True,
                                          service_workers="block", reduced_motion=motion)
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            (page.clock.install if running else page.clock.set_fixed_time)(
                **{"time": f"2027-01-01T{clock}:00+01:00"})
            page.goto(base)
            page.wait_for_selector(".editions button")
            return page

        def buttons(page):
            return [(button.inner_text(), button.get_attribute("aria-pressed"), button.is_enabled())
                    for button in page.locator(".editions button").all()]

        # no edition today: yesterday's story, and two hours after its time the morning one "did not come out"
        publish(YESTERDAY)
        page = open_at("10:30")
        assert buttons(page) == [("8 am\nnon uscita", None, False), ("8 pm\nin arrivo", None, False)]
        assert "di ieri" in page.inner_text(".why")

        # the old midday edition has no button; alone, it still opens the home, and stays in the past days
        publish(YESTERDAY, NOON)
        page = open_at("13:00")
        assert "di mezzogiorno" in page.inner_text(".why")
        assert page.locator(".editions button").count() == 2 and "12 pm" not in page.inner_text("#home")
        page.click("text=Giorni passati")
        page.wait_for_selector("#home .back")  # the view changes a moment later
        assert "Mezzogiorno, 3 notizie" in page.inner_text("#home")

        # with the morning one out too, the home shows that and the midday one is only among the past days
        publish(YESTERDAY, MORNING, NOON)
        page = open_at("13:00")
        assert "di stamattina" in page.inner_text(".why")
        page.click("text=Giorni passati")
        page.wait_for_selector("#home .back")
        assert "Mezzogiorno, 3 notizie" in page.inner_text("#home") and "Mattina" not in page.inner_text("#home")

        # the morning edition arrives while the app is open: its shape fills with ink
        for motion, animation in [("no-preference", "ink-fill"), ("reduce", "none")]:
            publish(YESTERDAY)
            page = open_at("07:50", running=True, motion=motion)
            assert buttons(page)[0] == ("8 am\nin arrivo", None, False)
            publish(YESTERDAY, MORNING)
            page.clock.fast_forward("05:00")
            page.wait_for_selector('[data-slot="08"].fill')
            assert buttons(page)[0] == ("8 am\n3 notizie", "true", True)
            assert page.eval_on_selector('[data-slot="08"] .now', "img => getComputedStyle(img).animationName") == animation
            assert "di stamattina" in page.inner_text(".why")

        # both out: the evening is on screen; the morning button brings its story back, also from the keyboard
        publish(YESTERDAY, MORNING, NOON, EVENING)
        page = open_at("20:30")
        assert buttons(page) == [("8 am\n3 notizie", "false", True), ("8 pm\n3 notizie", "true", True)]
        page.locator('[data-slot="08"]').focus()
        page.keyboard.press("Enter")
        assert "di stamattina" in page.inner_text(".why")
        assert page.get_attribute(".bottom h1 a", "href").endswith("summary-it-08.html")
        assert buttons(page)[0][1] == "true" and buttons(page)[1][1] == "false"
        assert page.evaluate("document.activeElement.dataset.slot") == "08"
        page.tap('[data-slot="20"]')
        assert "di stasera" in page.inner_text(".why")
        page.click("text=Giorni passati")
        page.wait_for_selector("#home .back")  # the view changes a moment later
        assert "Mezzogiorno, 3 notizie" in page.inner_text("#home") and "Mattina, 3 notizie" in page.inner_text("#home")

        # the evening one that never came
        publish(YESTERDAY, MORNING)
        assert buttons(open_at("22:00"))[1] == ("8 pm\nnon uscita", None, False)

        # a title of five lines or more: title, buttons and past days are all on screen, the ink shrinks
        publish(YESTERDAY, MORNING, title=" con un titolo davvero molto lungo che va su molte righe, fino a cinque")
        for width, height in [(390, 844), (360, 640)]:
            page = open_at("10:00", width, height)
            title = page.locator(".bottom h1").bounding_box()
            assert title["height"] > 4.5 * 34
            assert title["y"] >= page.locator(".top").bounding_box()["y"] + 44
            last = page.locator("text=Giorni passati").bounding_box()
            assert last["y"] + last["height"] <= height
            assert page.evaluate("document.documentElement.scrollWidth") == width

        assert errors == []
        browser.close()
    server.shutdown()
