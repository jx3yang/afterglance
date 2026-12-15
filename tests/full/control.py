"""Diagnose the original top-three reranker while changing only training coverage."""

import hashlib
import json
import sys
from pathlib import Path

import torch
from safetensors.torch import load_file
from tokenizers import Tokenizer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "llm"))
from train import BASE, ROOT, Reranker, all_features, cache, data, metrics, pairs

FULL = Path("artifacts/full/control")


@torch.no_grad()
def main():
    rows = data("test", FULL)
    assert len(rows) == 360
    for split in ("validation", "test"):
        assert (ROOT / (split + ".json")).read_bytes() == (
            FULL / (split + ".json")
        ).read_bytes()
    sample = {r["query"] for r in data("train", ROOT)}
    complete = {r["query"] for r in data("train", FULL)}
    assert len(sample) == 700 and len(complete) == 5040 and sample < complete
    model = Reranker("cuda", torch.bfloat16)
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    ids, _ = pairs(rows, tok)
    saved = cache(model, ids, "cuda", 32)
    report = {}
    for folder in [ROOT, FULL]:
        out = folder / "runs/cuda"
        info = json.loads((out / "metrics.json").read_text())
        for s, expected in info["inputHashes"].items():
            assert (
                hashlib.sha256((folder / (s + ".json")).read_bytes()).hexdigest()
                == expected
            )
        model.load_state_dict(load_file(out / "lora.safetensors"))
        scores = model.head(all_features(model, saved, True, 32)).flatten().tolist()
        result = info["results"]["lora"]
        settings = result["settings"]
        observed = metrics(rows, scores, **settings)
        assert observed == result["test"], (observed, result["test"])
        report[str(info["trainingQueries"])] = {
            "pairs": info["trainingPairs"],
            "settings": settings,
            "calibrated": observed,
            "withoutRankPenalty": metrics(rows, scores, 0, settings["threshold"]),
            "forceAvailable": metrics(rows, scores, 0, -float("inf")),
            "scoringHead": info["results"]["head"]["test"],
        }
    (FULL / "summary.json").write_text(json.dumps(report, indent=2) + "\n")
    print(report)


if __name__ == "__main__":
    main()
