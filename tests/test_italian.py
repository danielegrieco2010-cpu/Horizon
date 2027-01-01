from types import SimpleNamespace

from src.ai.localization import get_labels
from src.ai.prompting.enrichment import artifact_language_suffix
from src.services.pages import save_pages_post
from src.processing.deduplication import drop_published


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

    kept = drop_published(items, tmp_path, today="2027-01-02")

    assert [item.url for item in kept] == urls[1:]
