"""ʻRead the sourceʼ opens the original article of a Telegram post, not the post."""

import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from src.ai.summarizer import DailySummarizer
from src.models import TelegramChannelConfig, TelegramConfig
from src.processing.deduplication import drop_published
from src.scrapers.telegram import TelegramScraper

ARTICLE = "The article says 61.7 percent. " * 30
FOOTER = '<br/><a href="http://t.me/zaihuanews">科技圈</a>· <a href="https://t.me/zaihuachat">茶馆</a>'


def _post(number, body):
    return (
        f'<div class="tgme_widget_message" data-post="news/{number}">'
        f'<div class="tgme_widget_message_text js-message_text">Story {number}<br/><br/>{body}{FOOTER}</div>'
        '<time datetime="2026-07-06T10:00:00Z"></time></div>'
    )


def _fetch(*bodies, article=ARTICLE, extractor="trafilatura"):
    html = "".join(_post(number, body) for number, body in enumerate(bodies, start=1))
    read = []

    class Extractors:
        def get(self, name):
            return self if name == "trafilatura" else None

        async def extract(self, url, client):
            read.append(url)
            return article

    async def run():
        config = TelegramConfig(channels=[TelegramChannelConfig(channel="news", content_extractor=extractor)])
        transport = httpx.MockTransport(lambda request: httpx.Response(200, text=html))
        async with httpx.AsyncClient(transport=transport) as client:
            return await TelegramScraper(config, client, Extractors()).fetch(datetime(2026, 7, 6, tzinfo=timezone.utc))

    items = sorted(asyncio.run(run()).items, key=lambda item: item.id)
    return items, read


def _link(url, text="Source"):
    return f'<a href="{url}">{text}</a>'


def _markdown(item):
    summarizer = DailySummarizer()
    return summarizer.render_view(summarizer.build_view([item], "it"), "2027-01-01", 1)


def test_one_link_becomes_the_story_link_and_the_article_is_the_text():
    (item,), read = _fetch(_link("https://www.mooth.ai/blog/report"))
    assert str(item.url) == "https://www.mooth.ai/blog/report"
    assert read == [str(item.url)]
    assert item.content == ARTICLE
    assert item.metadata["msg_url"] == "https://telegram.me/news/1"
    text = _markdown(item)
    assert "](https://www.mooth.ai/blog/report) ⭐️" in text
    assert "telegram · mooth.ai · " in text


def test_several_links_skip_ads_and_prefer_the_article_over_a_home_page():
    (item,), _ = _fetch(
        "Sponsor: " + _link("https://ads.example/buy") + "<br/>"
        + _link("https://maker.example/") + " | " + _link("https://maker.example/news/launch")
        + "<br/>" + _link("https://other.example/second")
    )
    assert str(item.url) == "https://maker.example/news/launch"


def test_an_article_is_preferred_over_a_social_message():
    (item,), _ = _fetch(_link("https://x.com/maker/status/1") + " | " + _link("https://news.example/story"))
    assert str(item.url) == "https://news.example/story"


def test_a_link_repeated_at_the_bottom_of_posts_is_ignored():
    footer = "<br/>" + _link("https://shop.example/daily")
    items, _ = _fetch(_link("https://a.example/one") + footer, _link("https://b.example/two") + footer, "No source" + footer)
    assert [str(item.url) for item in items] == [
        "https://a.example/one", "https://b.example/two", "https://telegram.me/news/3",
    ]


def test_without_a_link_the_post_stays_and_says_via_telegram():
    (item,), read = _fetch("Only text")
    assert str(item.url) == "https://telegram.me/news/1"
    assert read == []
    assert "telegram · via Telegram · " in _markdown(item)


@pytest.mark.parametrize("article", [None, "JavaScript is not available."])
def test_an_unreadable_article_keeps_the_link_and_uses_the_post_text(article):
    (item,), _ = _fetch(_link("https://x.com/Tesla/status/1"), article=article)
    assert str(item.url) == "https://x.com/Tesla/status/1"
    assert item.content.startswith("Story 1")


@pytest.mark.parametrize("before,after", [
    # published before this change: the headline linked the post
    ("No link", _link("https://a.example/one")),
    # published with the article link, which a later follow-up post repeats
    (_link("https://a.example/one"), "No link"),
])
def test_a_published_post_is_recognised_when_its_link_changes(tmp_path, before, after):
    (old,), _ = _fetch(before)
    (tmp_path / "2026-07-05-summary-it.md").write_text(_markdown(old), encoding="utf-8")
    (new,), _ = _fetch(after)
    assert str(new.url) != str(old.url)
    assert drop_published([new], tmp_path, "today.md") == []


def test_a_published_article_is_recognised_from_another_source(tmp_path):
    (old,), _ = _fetch(_link("https://a.example/one"))
    (tmp_path / "2026-07-05-summary-it.md").write_text(_markdown(old), encoding="utf-8")
    assert drop_published([old], tmp_path, "today.md") == []
