"""Score the full evaluation lists with the unmodified TinyBERT checkpoint."""

import json

import torch
from cross import (
    ASSETS,
    LIMIT,
    MODEL,
    REV,
    ROOT,
    CrossEncoder,
    digest,
    encode,
    fetch,
    predict,
    write,
)

OUT = ROOT / "cross_base"


def main():
    torch.set_num_threads(5)
    fetch()
    model = CrossEncoder()
    OUT.mkdir(parents=True, exist_ok=True)
    for split in ["validation", "test"]:
        encoded, _ = encode(split)
        write(split, predict(model, encoded), OUT)
    metadata = {
        "model": MODEL,
        "revision": REV,
        "assetHashes": ASSETS,
        "trainable": 0,
        "maxTokens": LIMIT,
        "device": "cpu",
        "torch": torch.__version__,
        "inputHashes": {
            s: digest(ROOT / (s + ".json")) for s in ["validation", "test"]
        },
    }
    (OUT / "meta.json").write_text(json.dumps(metadata, indent=2) + "\n")


if __name__ == "__main__":
    main()
