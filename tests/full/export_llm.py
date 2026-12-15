"""Merge the all-layer CUDA adapters and prepare five disjoint validation pools."""

import hashlib
import json
import sys
from pathlib import Path

import torch
from safetensors.torch import load_file
from tokenizers import Tokenizer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "llm"))
from export import export
from model import BASE, Reranker

ROOT = Path("artifacts/full")
OUT = ROOT / "llm"


def merge(model, state):
    # The training model concatenates the three A projections along axis 0.
    # The final per-token readout uses LayerNorm without the pilot's RMSNorm.
    for i in range(30):
        p = f"blocks.{i}."
        factors = state.pop(p + "a").chunk(3, dim=0)
        for j, key in enumerate("qkvo"):
            if key == "o":
                a, b = state.pop(p + "oa"), state.pop(p + "ob")
            else:
                a, b = factors[j], state.pop(p + f"b.{j}")
            assert a.shape == (16, 576) and b.shape[1] == 16
            model.w[f"layers.{i}.self_attn.{key}_proj"].addmm_(b, a, alpha=2.0)
    model.head.load_state_dict(
        {key: state.pop("head." + key) for key in ("weight", "bias")}
    )
    if state:
        raise ValueError("Unexpected full checkpoint tensors")
    frequencies = 100000 ** (-torch.arange(0, 64, 2).float() / 64)
    angles = torch.outer(torch.arange(64), frequencies).repeat(1, 2)
    model.cos, model.sin = angles.cos(), angles.sin()


def samples():
    rows = json.loads((ROOT / "validation.json").read_bytes())
    logits = json.loads((OUT / "validation.json").read_bytes())
    assert len(rows) == len(logits) == 360
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))

    def encode(text):
        return tok.encode(text, add_special_tokens=False).ids

    result = []
    # One query from each of five distinct validation sessions, chosen by position.
    for i in range(0, 360, 72):
        row = rows[i]
        assert len(logits[i]) == 33 and logits[i][-1] == 0 and len(row["titles"]) == 32
        suffix = encode("\nQuery: " + row["query"])[:30] + encode("\nMatch:")
        ids = [
            ([0] + encode("Title: " + s))[: 64 - len(suffix)] + suffix
            for s in row["titles"]
        ]
        result.append(
            {
                "query": row["query"],
                "titles": row["titles"],
                "tokens": ids,
                "reference": logits[i][:-1],
            }
        )
    return result


@torch.no_grad()
def main():
    torch.set_num_threads(3)
    adapter = OUT / "adapter.safetensors"
    model = Reranker()
    merge(model, load_file(adapter))
    output = OUT / "rank.onnx"
    export(model, output=output, full=True)
    settings = {
        "full": True,
        "checkpoint": hashlib.sha256(adapter.read_bytes()).hexdigest(),
        "reference": "CUDA bfloat16 validation logits",
        "threshold": 0,
        "penalty": 0,
    }
    (OUT / "export.json").write_text(json.dumps(settings))
    (OUT / "samples.json").write_text(json.dumps(samples(), allow_nan=False))
    print(output, output.stat().st_size)


if __name__ == "__main__":
    main()
