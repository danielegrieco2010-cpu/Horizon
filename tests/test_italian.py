import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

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


@pytest.mark.parametrize("cron, per_day, now, expected", [
    ("7 5 * * *", "3", "07", "slot=08 done=false"),
    ("37 10 * * *", "3", "11", "slot=12 done=false"),
    ("7 9 * * *", "2", "09", "slot=12 done=true"),
    ("7 17 * * *", "2", "17", "slot=20 done=false"),
    ("37 18 * * *", "1", "19", "slot=20 done=true"),
    ("7 5 * * *", "", "09", "slot=08 done=false"),  # unset variable: three editions
    ("", "1", "13", "slot=12 done=false"),  # manual runs are never skipped
])
def test_edition_plan(cron, per_day, now, expected):
    script = Path(__file__).parents[1] / "scripts" / "edition.sh"
    out = subprocess.run(["bash", str(script), cron, per_day, now], capture_output=True, text=True, check=True).stdout
    assert " ".join(out.split()) == expected
