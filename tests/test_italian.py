from src.ai.localization import get_labels
from src.ai.prompting.enrichment import artifact_language_suffix
from src.services.pages import save_pages_post


def test_italian_labels_prompt_and_post_title(tmp_path, monkeypatch):
    assert get_labels("it")["tags"] == "Etichette"
    assert "Italian" in artifact_language_suffix("it")
    monkeypatch.chdir(tmp_path)
    assert 'title: "Riassunto Horizon: 2027-01-01 (IT)"' in save_pages_post("x", "2027-01-01", "it").read_text()

