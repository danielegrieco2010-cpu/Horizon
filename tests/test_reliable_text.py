"""Numbers checked against the source, shorter news, and the trending repository box."""

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from src.ai.enricher import ContentEnricher, UnsupportedNews
from src.ai.facts import sentences, unsupported
from src.ai.summarizer import DailySummarizer
from src.models import Comment, Config, ContentItem, SourceType
from src.orchestrator import HorizonOrchestrator
from src.processing.deduplication import drop_published, merge_cross_source_duplicates
from src.processing.selection import DigestSelector
from src.services.pages import style_metadata_line
from src.storage.manager import StorageManager
from tests.test_enricher import PROFILES, make_item
from tests.test_summarizer import _make_item

GROK = (Path(__file__).parent / "fixtures" / "grok5_excerpt.txt").read_text(encoding="utf-8")


def _news(summary, background=None, title="Grok 5 in beta"):
    blocks = [{"id": "summary", "title": "Notizia", "content": summary}]
    if background is not None:
        blocks.append({"id": "background", "title": "Contesto", "content": background})
    return json.dumps({"title": title, "blocks": blocks})


def _enrich(*answers, content=GROK, comments=None):
    item = make_item()
    item.title, item.content = "Grok 5", content
    item.comments = comments or []
    complete = AsyncMock(side_effect=['{"tool_requests": []}', *answers])
    enricher = ContentEnricher(SimpleNamespace(complete=complete), PROFILES, ["it"])
    asyncio.run(enricher._enrich_item(item))
    artifact = item.processing.artifacts["it"]
    return artifact.title, {b.id: b.content for b in artifact.blocks}, complete


def test_grok_5_eight_months_is_removed_and_logged(caplog):
    wrong = _news("xAI lancia Grok 5, addestrato in 11 giorni. Il lavoro ha richiesto 8 mesi.")
    _, blocks, complete = _enrich(wrong, wrong)
    assert blocks == {"summary": "xAI lancia Grok 5, addestrato in 11 giorni."}
    assert complete.await_count == 3  # planning, first answer, one retry
    assert 'does not confirm: "8"' in complete.await_args.kwargs["user"]
    assert 'removed from summary "Il lavoro ha richiesto 8 mesi."' in caplog.text


def test_invented_number_gets_one_retry_that_can_fix_it():
    _, blocks, complete = _enrich(_news("Addestrato su 500.000 GPU."), _news("Addestrato su 220.000 GPU."))
    assert blocks["summary"] == "Addestrato su 220.000 GPU."
    assert complete.await_count == 3


def test_number_found_only_in_comments_is_removed():
    comments = [Comment(author="a", text="It cost 900 million dollars")]
    content = GROK + "\n\n--- Top Comments ---\n\n[a]: It cost 900 million dollars"
    wrong = _news("Grok 5 è in beta. È costato 900 milioni di dollari.")
    _, blocks, _ = _enrich(wrong, wrong, content=content, comments=comments)
    assert blocks["summary"] == "Grok 5 è in beta."


def test_wrong_title_falls_back_to_the_original_and_empty_summary_discards_the_news():
    wrong = _news("Grok 5 è in beta.", title="Grok 5 addestrato in 8 mesi")
    assert _enrich(wrong, wrong)[0] == "Grok 5"
    with pytest.raises(UnsupportedNews):
        _enrich(_news("Ha richiesto 8 mesi."), _news("Ha richiesto 8 mesi."))


def test_trillion_is_mille_miliardi_never_trilioni():
    title, blocks, complete = _enrich(_news("Grok 5 ha 1,8 trilioni di parametri.", title="Grok 5: 1,8 trilioni"))
    assert blocks["summary"] == "Grok 5 ha 1.800 miliardi di parametri."
    assert title == "Grok 5: 1.800 miliardi"
    assert complete.await_count == 2


@pytest.mark.parametrize("claim,source,ok", [
    ("1.800 miliardi", "1.8 trillion", True), ("1,8 mila miliardi", "1.8T parameters", True),
    ("1,5 miliardi di dollari", "raised $1.5B", True), ("42.260 utenti", "42,260 users", True),
    ("sconto del 50%", "pricing is 50% off", True), ("dal 25 al 40%", "~25-40% faster", True),
    ("il 12 marzo", "on March 12th", True), ("il 12 aprile", "on March 12th", False),
    ("otto mesi", "eight months", True), ("ventuno giorni", "21 days", True),
    ("8 mesi", "8 hours on 8 GB", False), ("8%", "8 users", False), ("5 miliardi", "5 million", False),
    ("50 milioni di euro", "$50 million", False),
])
def test_value_and_unit_must_match(claim, source, ok):
    assert (not unsupported(claim, source, "it")) is ok


def test_version_in_a_name_must_be_in_the_source():
    assert not unsupported("Esce MiniCPM-o 5.5 con GB300.", "MiniCPM-o 5.5 runs on GB300.", "it")
    assert unsupported("Esce MiniCPM-o 5.5.", "MiniCPM-o 4.5, benchmarked for 5.5 hours.", "it")
    assert unsupported("Arriva Grok 6.", GROK, "it") == ["Grok 6"]
    assert unsupported("Arriva Grok 5.", "Grok 5.5 is out.", "it") == ["Grok 5"]


def test_context_is_omitted_when_empty_or_a_definition():
    assert list(_enrich(_news("Grok 5 è in beta."))[1]) == ["summary"]
    assert list(_enrich(_news("Grok 5 è in beta.", ""))[1]) == ["summary"]
    definition = "L'IA multimodale si riferisce a sistemi capaci di capire immagini."
    assert list(_enrich(_news("Grok 5 è in beta.", definition))[1]) == ["summary"]


def test_published_definition_of_grok_5_is_removed():
    published = (r"I modelli di linguaggio di grandi dimensioni (LLM) sono caratterizzati dal numero di parametri e dalla "
                 "quantità di dati su cui sono addestrati; Grok 5 utilizza un trasformatore a loop e un nuovo stack C++ per il training.")
    assert list(_enrich(_news("Grok 5 è in beta.", published))[1]) == ["summary"]
    fact = "Rispetto a Grok 4.7 il motore serve 5x più token."
    assert _enrich(_news("Grok 5 è in beta.", fact), content=GROK + " 5x more tokens per GPU than with Grok 4.7.")[1]["background"] == fact


def test_a_dated_context_is_kept():
    fact = "Annunciato il 12 marzo."
    assert _enrich(_news("Grok 5 è in beta.", fact), content=GROK + " Announced on March 12.")[1]["background"] == fact


def test_summary_and_context_are_cut_to_two_and_one_sentences():
    _, blocks, _ = _enrich(_news("Prima. Seconda. Terza.", "Rispetto a prima. Rispetto a dopo."))
    assert blocks == {"summary": "Prima. Seconda.", "background": "Rispetto a prima."}


def _trending(name="acme/tool", score=9.0):
    item = _make_item(1)
    item.id, item.title, item.url = f"github:trending:2027-01-01:{name}", name, f"https://github.com/{name}"
    item.source_type = SourceType.GITHUB
    item.metadata = {"stars_total": "12,345", "repo_card": {"it": "Converte i file in testo.", "en": "Converts files."}}
    item.processing.analysis.score = score
    return item


def _select(items):
    config = Config(ai={"provider": "openai", "model": "m", "api_key_env": "K"}, sources={}, digest={"max_items": 8})
    selector = DigestSelector(config, SimpleNamespace(print=lambda *a, **k: None), {}, get_analyzer=lambda: None)
    return asyncio.run(selector.select(items, topic_dedup=False, expand_discussions=False, log=False))


def test_trending_repositories_are_not_news_and_do_not_count():
    news = [_make_item(i) for i in range(1, 10)]
    result = _select([_trending("a/low", 8.0), _trending("b/best", 9.5), *news])
    assert len(result.items) == 8 and result.threshold_count == 9
    assert not any(item.id.startswith("github:trending:") for item in result.items)
    assert result.repo.title == "b/best"


def test_a_story_merged_with_a_trending_repository_stays_news():
    repo, story = _trending(), _make_item(2)
    repo.content, story.url = "long description " * 20, repo.url
    [merged] = merge_cross_source_duplicates([repo, story])
    assert merged.id == story.id


def _render(items, repo, language="it", **kwargs):
    summarizer = DailySummarizer()
    for item in items:
        item.processing.artifacts["it"] = item.processing.artifacts["en"]
    return summarizer.render_view(summarizer.build_view(items, language), "2027-01-01", 40, repo=repo, **kwargs)


def test_box_has_no_date_or_score_and_the_repository_is_not_repeated(tmp_path):
    page = _render([_make_item(1)], _trending(), style_line=style_metadata_line)
    box = page[page.index('<a id="repo-of-day">'):]
    assert "Repo del giorno" in box and "Converte i file in testo." in box and "⭐ 12.345 stelle" in box
    assert "⭐️" not in box and "2027" not in box and "###" not in box
    assert page.count("\n### ") == 1
    (tmp_path / "2027-01-01-summary-it-08.md").write_text(page, encoding="utf-8")
    assert drop_published([_trending(), _trending("new/one")], tmp_path, "now.md")[0].title == "new/one"


def test_an_edition_with_only_the_box_has_no_news_to_publish():
    page = _render([], _trending())
    # the workflow keeps a post only if it has a "### … ⭐️" headline
    assert "repo-of-day" not in page and "### " not in page


def test_repo_line_rejects_news_words_dates_and_invented_numbers():
    item = _trending()
    item.content = "Description: Converts files to text"
    answers = [json.dumps({"description": text}) for text in (
        "Acme rilascia un convertitore.", "Supporta 300 formati.",  # both tries fail: no box
        "Converts files to text.", "Converts files to text.",
    )]
    complete = AsyncMock(side_effect=answers)
    enricher = ContentEnricher(SimpleNamespace(complete=complete), PROFILES, ["it", "en"])
    asyncio.run(enricher.describe_repo(item))
    assert item.metadata["repo_card"] == {"en": "Converts files to text."}


def test_a_run_with_only_a_repository_publishes_no_box(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    config = Config(ai={"provider": "openai", "model": "m", "api_key_env": "K", "languages": ["it"]}, sources={})
    orchestrator = HorizonOrchestrator(config, StorageManager(str(tmp_path / "data")), profiles=PROFILES)
    repo = _trending()
    report = SimpleNamespace(status="success", total_fetched=1, unreached=[], outcomes=[])
    monkeypatch.setattr(orchestrator, "collect_for_digest", AsyncMock(return_value=(report, [repo])))
    monkeypatch.setattr(orchestrator, "analyze_items", AsyncMock(return_value=[repo]))
    monkeypatch.setattr("src.cli.summary.RunSummary.collection", lambda *args: None)
    describe = AsyncMock()
    monkeypatch.setattr(orchestrator, "enrich_repo", describe)
    asyncio.run(orchestrator.run(force_hours=24))
    describe.assert_not_awaited()
    [post] = (tmp_path / "docs/_posts").glob("*.md")
    assert "repo-of-day" not in post.read_text(encoding="utf-8") and "⭐️" not in post.read_text(encoding="utf-8")


def test_number_words_belong_to_one_language():
    assert unsupported("Costa 2 dollari.", "Delayed due to demand, $ pricing.", "it") == ["2"]
    assert unsupported("Sono 2 modelli.", "Delayed due to demand.", "it") == ["2"]
    assert not unsupported("Delayed due to demand.", "Delayed.", "en")
    assert not unsupported("Sono due modelli.", "Two models.", "it")


def test_due_to_does_not_make_a_context_specific():
    assert list(_enrich(_news("Grok 5 è in beta.", "Delayed due to demand."), content=GROK)[1]) == ["summary"]


@pytest.mark.parametrize("claim,source", [
    ("31 dicembre", "Dec 31"), ("31 dicembre", "31 Dec"), ("31 dicembre", "Dec. 31"),
    ("3 settembre", "Sept. 3"), ("3 gennaio 2027", "3 Jan 2027"), ("3 gennaio 2027", "2027-01-03"),
    ("3 gennaio 2027", "Jan. 3, 2027"), ("gennaio 2027", "Released 2027-01-03"),
])
def test_abbreviated_and_iso_dates(claim, source):
    assert not unsupported(claim, source, "it")


def test_the_year_and_month_of_a_date_must_be_confirmed():
    assert unsupported("3 gennaio 2027", "Jan 3", "it") == ["2027"]
    assert unsupported("3 gennaio 2027", "2026-01-03", "it") == ["2027"]
    assert unsupported("3 febbraio 2027", "3 Jan 2027", "it") == ["3"]
    assert sentences("Out on Sept. 3 in beta. Done.") == ["Out on Sept. 3 in beta.", "Done."]


@pytest.mark.parametrize("claim,source,ok", [
    ("metà 2026", "mid-2026", True), ("nel 2027", "mid-2026", False),
    ("4 persone", "a four-person team", True), ("quattro persone", "four-person", True),
    ("90 minuti", "1.5 hours", True), ("1,5 ore", "90 minutes", True), ("2 settimane", "14 days", True),
    ("24 mesi", "2 years", True), ("90 minuti", "1.5 days", False), ("8 mesi", "8 hours", False),
    ("30 giorni", "1 month", False),
])
def test_compounds_and_exact_time_conversions(claim, source, ok):
    assert (not unsupported(claim, source, "it")) is ok


@pytest.mark.parametrize("languages", [["it", "en"], ["en", "it"]])
def test_a_language_without_a_verifiable_summary_is_dropped_alone(languages):
    answers = {"it": _news("Ha richiesto 8 mesi."), "en": _news("Grok 5 is in beta.")}

    async def complete(**kwargs):
        if kwargs["system"].startswith("# Tool planning"):
            return '{"tool_requests": []}'
        return answers["it" if "Italian" in kwargs["user"] else "en"]

    item = make_item()
    item.title, item.content = "Grok 5", GROK
    asyncio.run(ContentEnricher(SimpleNamespace(complete=complete), PROFILES, languages)._enrich_item(item))
    assert list(item.processing.artifacts) == ["en"]

    answers["en"] = _news("It took 8 months.")
    with pytest.raises(UnsupportedNews):
        asyncio.run(ContentEnricher(SimpleNamespace(complete=complete), PROFILES, languages)._enrich_item(item))
    assert not item.processing.artifacts
