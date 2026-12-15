"""Score the separate short-prompt challenge without recalibrating."""

import json

import cross
import llm
import torch
from evaluate import ROOT, metrics, predict, rank, read
from safetensors.torch import load_file
from tokenizers import Tokenizer


def score(rows, predictions, pairs):
    def hit(i):
        return (
            predictions[i][0] in rows[i]["best"]
            if predictions[i]
            else not rows[i]["best"]
        )

    return {
        **metrics(rows, predictions),
        "bothCorrect": sum(hit(i) and hit(i + 1) for i in pairs),
        "identicalFirst": sum(
            predictions[i][:1] == predictions[i + 1][:1] for i in pairs
        ),
        "identicalList": sum(predictions[i] == predictions[i + 1] for i in pairs),
    }


@torch.no_grad()
def main():
    torch.set_num_threads(3)
    rows = read(ROOT / "short.json")
    raw = read(ROOT / "short-scores.json")
    thresholds = read(ROOT / "results.json")["thresholds"]
    pairs = raw["pairs"]
    assert len(pairs) == 30 and len(rows) == 180
    prompts = {r["query"] for r in rows}
    for split in ("train", "validation", "test"):
        assert not prompts.intersection(
            r["query"] for r in read(ROOT / (split + ".json"))
        )
    model = llm.Model()
    model.load_state_dict(load_file(llm.OUT / "adapter.safetensors"))
    inputs = llm.dataset("short", Tokenizer.from_file(str(llm.BASE / "tokenizer.json")))
    logits, _ = llm.evaluate(model, inputs, 4)
    tiny = cross.CrossEncoder()
    tiny.load_state_dict(load_file(cross.OUT / "adapter.safetensors"))
    encoded, _ = cross.encode("short")
    scores = {
        "static": raw["staticLogits"],
        "llm": logits,
        "cross": cross.predict(tiny, encoded).tolist(),
    }
    result = {"production": score(rows, raw["production"], pairs)}
    for name, values in scores.items():
        predictions = predict(rank(values, len(rows)), thresholds[name])
        result[name] = score(rows, predictions, pairs)
    (ROOT / "short-results.json").write_text(json.dumps(result, indent=2) + "\n")
    print(result)


if __name__ == "__main__":
    main()
