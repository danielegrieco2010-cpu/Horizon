"""Run Horizon's real scoring and Italian writing on a few live items, with timings.

Usage: python scripts/bench_model.py MODEL [ITEMS]
"""

import asyncio
import json
import sys
import time
from datetime import datetime, timedelta, timezone

from src.models import Config
from src.orchestrator import HorizonOrchestrator
from src.storage.manager import StorageManager


async def main(model: str, count: int) -> None:
    raw = json.load(open("data/config.github.json"))
    raw["ai"]["model"] = model
    horizon = HorizonOrchestrator(Config.model_validate(raw), StorageManager("data"))
    _, items = await horizon.collect_for_digest(datetime.now(timezone.utc) - timedelta(hours=48))
    # Same kind of input for every model: Hacker News and blog articles with text.
    items = sorted((i for i in items if len(i.content or "") > 800), key=lambda i: str(i.url))[:count]

    start = time.monotonic()
    items = await horizon.analyze_items(items)
    scored = time.monotonic()
    result = await horizon.enrich_items(items)
    done = time.monotonic()

    print(f"RESULT model={model} items={len(items)} score_s_per_item={(scored - start) / len(items):.0f} "
          f"write_s_per_item={(done - scored) / len(items):.0f} failed={result.failed_count}")
    for item in items:
        artifact = item.processing.artifacts.get("it")
        print(f"\n=== {item.title}\n{item.url}")
        if artifact:
            print("TITOLO:", artifact.title)
            for block in artifact.blocks:
                print(f"[{block.title}] {block.content}")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 2))
