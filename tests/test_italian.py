import asyncio
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from src.ai.enricher import ContentEnricher
from src.extractors.registry import ExtractorRegistry
from src.ai.localization import get_labels
from src.ai.summarizer import DailySummarizer
from src.models import ContentArtifact, ContentBlock, HackerNewsConfig
from src.scrapers.collector import FetchReport, SourceFetchOutcome
from src.scrapers.hackernews import HackerNewsScraper
from src.ai.prompting.enrichment import artifact_language_suffix
from src.services.pages import save_pages_post, style_metadata_line
from src.processing.deduplication import drop_published
from tests.test_enricher import PROFILES, FakeTools, make_item
from tests.test_summarizer import _make_item


def test_italian_labels_prompt_and_post_title(tmp_path, monkeypatch):
    assert get_labels("it")["tags"] == "Etichette"
    assert "Italian" in artifact_language_suffix("it")
    monkeypatch.chdir(tmp_path)
    assert 'title: "Riassunto Horizon: 2027-01-01 (IT)"' in save_pages_post("x", "2027-01-01", "it").read_text()



def test_headlines_of_recent_editions_are_not_repeated(tmp_path):
    old = "### [Story](https://example.com/a?x=1&amp;y=2) ⭐️ 8/10\n- [ref](https://example.com/ref)\n"
    (tmp_path / "2027-01-01-summary-it.md").write_text(old, encoding="utf-8")
    (tmp_path / "2027-01-02-summary-it.md").write_text("### [Today](https://example.com/today) ⭐️ 8/10\n", encoding="utf-8")
    urls = ["https://example.com/a?x=1&y=2", "https://example.com/today", "https://example.com/ref"]
    items = [SimpleNamespace(url=url) for url in urls]

    kept = drop_published(items, tmp_path, current="2027-01-02-summary-it.md")

    assert [item.url for item in kept] == urls[1:]


def test_each_edition_of_a_day_gets_its_own_post(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for hour in ("08", "20"):
        monkeypatch.setenv("HORIZON_EDITION", hour)
        post = save_pages_post("x", "2027-01-01", "it")
        assert post.name == f"2027-01-01-summary-it-{hour}.md"
        assert f'date: 2027-01-01 {hour}:00:00\nedition: "ore {hour}:00"\n' in post.read_text(encoding="utf-8")
        english = save_pages_post("x", "2027-01-01", "en").read_text(encoding="utf-8")
        assert f'edition: "{hour}:00"\n' in english
    monkeypatch.setenv("HORIZON_DATE", "2026-12-31")
    late = save_pages_post("x", "2027-01-01", "it")
    assert late.name == "2026-12-31-summary-it-20.md" and "date: 2026-12-31 20:00:00" in late.read_text(encoding="utf-8")


@pytest.mark.parametrize("cron, per_day, now, expected", [
    ("7 5 * * *", "3", "07", "slot=08 back=0 done=false"),
    ("37 10 * * *", "3", "11", "slot=12 back=0 done=false"),
    ("7 9 * * *", "2", "09", "slot=12 back=0 done=true"),
    ("7 17 * * *", "2", "17", "slot=20 back=0 done=false"),
    ("37 18 * * *", "1", "19", "slot=20 back=0 done=true"),
    ("7 5 * * *", "", "09", "slot=08 back=0 done=false"),  # unset variable: three editions
    ("", "1", "13", "slot=12 back=0 done=false"),  # manual runs are never skipped
    ("37 18 * * *", "2", "01", "slot=20 back=1 done=false"),  # started after midnight
])
def test_edition_plan(cron, per_day, now, expected):
    script = Path(__file__).parents[1] / "scripts" / "edition.sh"
    out = subprocess.run(["bash", str(script), cron, per_day, now], capture_output=True, text=True, check=True).stdout
    assert " ".join(out.split()) == expected


def test_failed_translation_keeps_the_language_already_written():
    good = json.dumps({"title": "Titolo", "blocks": [
        {"id": "summary", "title": "Notizia", "content": "Testo"},
        {"id": "background", "title": "Contesto", "content": "Testo"},
    ]})
    replies = iter([json.dumps({"tool_requests": []}), good, "not json", "not json"])

    async def complete(**kwargs):
        return next(replies)

    item = make_item()
    enricher = ContentEnricher(SimpleNamespace(complete=complete), PROFILES, ["it", "en"], tools=FakeTools())
    asyncio.run(enricher._enrich_item(item))

    assert list(item.processing.artifacts) == ["it"]


@pytest.mark.parametrize("lang", ["it", "en"])
def test_post_keeps_the_marks_the_site_script_reads(lang, tmp_path, monkeypatch):
    """docs/assets/js/horizon.js and docs/index.md rebuild the page from these."""
    item = _make_item(1)
    item.processing.artifacts[lang] = ContentArtifact(language=lang, title="Title", blocks=[
        ContentBlock(id="summary", title="Summary", content="Body", primary=True),
        ContentBlock(id="background", title="Background", content="More"),
    ])
    summarizer = DailySummarizer()
    body = summarizer.render_view(summarizer.build_view([item], lang), "2027-01-01", 40, style_line=style_metadata_line)
    monkeypatch.chdir(tmp_path)
    post = save_pages_post(body, "2027-01-01", lang).read_text(encoding="utf-8")

    quote = next(line for line in post.splitlines() if line.startswith("> "))
    assert re.search(r"\d+", quote).group() == "40"  # home: stories read
    assert '<a id="item-' in post
    assert re.search("^### \\[.+\\]\\(https://.+\\) \u2b50\ufe0f [\\d.]+/10$", post, re.M)
    assert "\n{: .source-line}" in post and " \u00b7 " in post
    assert "**\u300c" in post
    assert "\n{: .tag-line}" in post


def test_hacker_news_link_story_carries_the_article():
    story = {"type": "story", "id": 1, "score": 500, "time": 2_000_000_000, "title": "T", "url": "https://example.com/a"}

    class Extractors:
        def get(self, name):
            return self if name == "trafilatura" else None

        async def extract(self, url, client):
            return f"article at {url}"

    scraper = HackerNewsScraper(HackerNewsConfig(content_extractor="trafilatura"), None, Extractors())

    async def fetch_story(story_id):
        return story

    scraper._fetch_story = fetch_story
    (item,) = asyncio.run(scraper._fetch_story_item(1, datetime(2020, 1, 1, tzinfo=timezone.utc)))

    assert item.content == "article at https://example.com/a"


def test_source_times_follow_the_configured_zone_and_missing_sources_are_named(tmp_path, monkeypatch):
    monkeypatch.setenv("HORIZON_TIMEZONE", "Europe/Rome")
    monkeypatch.chdir(tmp_path)
    item = _make_item(1)  # published 2026-04-25 08:00 UTC
    item.processing.artifacts["it"] = item.processing.artifacts["en"]
    summarizer = DailySummarizer()
    body = summarizer.render_view(summarizer.build_view([item], "it"), "2027-01-01", 1)

    assert "25/04, 10:00" in body and "UTC" not in body
    post = save_pages_post(body, "2027-01-01", "it", ["CNBC Finance", "zaihuapd"]).read_text(encoding="utf-8")
    assert 'missing: "CNBC Finance, zaihuapd"\n' in post

    report = FetchReport([SourceFetchOutcome("RSS Feeds", "partial_failure", failures={"CNBC": "x", "Blog/entry:2": "y"}),
                          SourceFetchOutcome("Telegram", "failure"), SourceFetchOutcome("Hacker News", "partial_failure", failures={"story:1": "z"})])
    assert report.unreached == ["CNBC", "Telegram"]


@pytest.mark.parametrize("url", [
    "http://127.0.0.1:11434/api/tags", "http://localhost/", "http://[::1]/", "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",  # file: links are rejected earlier, with the story
    "http://93.184.216.34/redirects-inside",  # a public page that answers with a redirect to this machine
])
def test_hacker_news_article_reading_never_reaches_internal_addresses(url):
    """A submitted link is untrusted: the extractor must refuse it, on every redirect hop too."""
    requested = []

    def answer(request):
        requested.append(request.url.host)
        return httpx.Response(302, headers={"location": "http://127.0.0.1:11434/api/tags"})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as client:
            scraper = HackerNewsScraper(HackerNewsConfig(content_extractor="trafilatura"), client, ExtractorRegistry({}))
            story = {"type": "story", "id": 1, "score": 500, "time": 2_000_000_000, "title": "T", "url": url}

            async def fetch_story(story_id):
                return story

            scraper._fetch_story = fetch_story
            return await scraper._fetch_story_item(1, datetime(2020, 1, 1, tzinfo=timezone.utc))

    (item,) = asyncio.run(run())

    assert item.content is None
    assert set(requested) <= {"93.184.216.34"}
