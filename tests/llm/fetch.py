"""Fetch just the pinned public SmolLM2 model assets and verify SHA-256."""

import hashlib
import shutil
import urllib.request
from pathlib import Path

BASE = Path("artifacts/llm/base")
REVISION = "93efa2f097d58c2a74874c7e644dbc9b0cee75a2"
FILES = {
    "config.json": "1d556eab73b69c7f11f64c557a2f9c6f440bd4c6b89bb2584a6b498c92603843",
    "tokenizer.json": "9ca9acddb6525a194ec8ac7a87f24fbba7232a9a15ffa1af0c1224fcd888e47c",
    "model.safetensors": "80521b40281d6ce74e35c9282c22539e75aa0ac8578892b2a59955ef78d55da1",
}


def verify(path):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


if __name__ == "__main__":
    BASE.mkdir(parents=True, exist_ok=True)
    for name, expected in FILES.items():
        path = BASE / name
        if not path.exists():
            url = f"https://huggingface.co/HuggingFaceTB/SmolLM2-135M/resolve/{REVISION}/{name}"
            pending = path.with_suffix(".part")
            with (
                urllib.request.urlopen(url, timeout=120) as response,
                pending.open("wb") as dst,
            ):
                shutil.copyfileobj(response, dst)
            if verify(pending) != expected:
                raise ValueError(f"Invalid download for {name}")
            pending.replace(path)
        if verify(path) != expected:
            raise ValueError(f"Wrong asset for {name}")
        print("Verified", name)
