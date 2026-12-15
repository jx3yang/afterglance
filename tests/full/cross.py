"""Train MS MARCO TinyBERT on complete lists of public title candidates."""

import hashlib
import json
import math
import time
from pathlib import Path

import torch
import torch.nn.functional as F
from safetensors.torch import load_file, save_file
from tokenizers import Tokenizer
from torch import nn

ROOT = Path("artifacts/full")
OUT = ROOT / "cross"
BASE = OUT / "base"
MODEL = "cross-encoder/ms-marco-TinyBERT-L2-v2"
REV = "81d1926f67cb8eee2c2be17ca9f793c7c3bd20cc"
ASSETS = {
    "config.json": "2144195e107cd7ea61556478e7add12986ebfbc3085f924fc0b90c2410604879",
    "tokenizer.json": "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
    "model.safetensors": "a0e7364ddf91ff7028f1102e1b91ac7a72e3db4061241bd84efe45c72c9af03a",
}
RANK = 16
LIMIT = 64
BATCH = 12
SEED = 2026
EPOCHS = 2
LR = 0.0007
PROJECTIONS = [
    "attention.self.query",
    "attention.self.key",
    "attention.self.value",
    "attention.output.dense",
]


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def fetch():
    import urllib.request

    BASE.mkdir(parents=True, exist_ok=True)
    for name, expected in ASSETS.items():
        file = BASE / name
        if not file.exists():
            url = f"https://huggingface.co/{MODEL}/resolve/{REV}/{name}"
            temp = file.with_suffix(".part")
            with urllib.request.urlopen(url, timeout=120) as source:
                temp.write_bytes(source.read())
            if digest(temp) != expected:
                raise ValueError("Asset mismatch " + name)
            temp.replace(file)
        if digest(file) != expected:
            raise ValueError("Invalid asset " + name)


class CrossEncoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.w = load_file(BASE / "model.safetensors")
        self.a = nn.Parameter(torch.randn(2, 4, RANK, 128) / math.sqrt(128))
        self.b = nn.Parameter(torch.zeros(2, 4, 128, RANK))
        self.head = nn.Parameter(self.w["classifier.weight"].clone())
        self.bias = nn.Parameter(self.w["classifier.bias"].clone())
        self.empty = nn.Parameter(torch.zeros(1))

    def forward(self, ids, types, cls_only=True):
        def norm(x, key):
            return F.layer_norm(
                x, (128,), self.w[key + ".weight"], self.w[key + ".bias"], 1e-12
            )

        def project(x, key, update=0):
            return F.linear(x, self.w[key + ".weight"] + update, self.w[key + ".bias"])

        b, l = ids.shape
        mask = (ids != 0)[:, None, None, :]
        x = F.embedding(ids, self.w["bert.embeddings.word_embeddings.weight"])
        x = x + F.embedding(
            types, self.w["bert.embeddings.token_type_embeddings.weight"]
        )
        x = x + self.w["bert.embeddings.position_embeddings.weight"][:l]
        x = norm(x, "bert.embeddings.LayerNorm")
        updates = 2 * (self.b @ self.a)
        for layer in range(2):
            p = f"bert.encoder.layer.{layer}."
            # Only the final CLS token reaches the pooling head. Its keys and
            # values still include every non-padding token of the pair.
            residual = x[:, :1] if cls_only and layer == 1 else x
            q, k, v = [
                project(
                    residual if j == 0 else x, p + PROJECTIONS[j], updates[layer, j]
                )
                .reshape(b, -1, 2, 64)
                .transpose(1, 2)
                for j in range(3)
            ]
            y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask)
            y = y.transpose(1, 2).reshape(b, -1, 128)
            h = norm(
                residual + project(y, p + PROJECTIONS[3], updates[layer, 3]),
                p + "attention.output.LayerNorm",
            )
            f = F.gelu(project(h, p + "intermediate.dense"))
            x = norm(h + project(f, p + "output.dense"), p + "output.LayerNorm")
        pooled = torch.tanh(project(x[:, 0], "bert.pooler.dense"))
        scores = F.linear(pooled, self.head, self.bias).reshape(-1, 32)
        return torch.cat([scores, self.empty.expand(scores.shape[0], 1)], dim=1)


def targets(rows):
    y = torch.zeros((len(rows), 33))
    for i, row in enumerate(rows):
        best, partial = row["best"], row["partial"]
        if not best:
            y[i, 32] = 1
        else:
            y[i, best] = (0.9 if partial else 1.0) / len(best)
            if partial:
                y[i, partial] = 0.1 / len(partial)
    torch.testing.assert_close(y.sum(1), torch.ones(len(rows)))
    return y


def encode(split):
    rows = json.loads((ROOT / (split + ".json")).read_text())
    assert (
        len(rows)
        == {"train": 5040, "validation": 360, "test": 360, "short": 180}[split]
    )
    assert all(len(row["titles"]) == 32 for row in rows)
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    tok.enable_truncation(max_length=LIMIT)
    # Cache the short token streams rather than padding the entire dataset
    # to the longest sequence.
    encoded = []
    for row in rows:
        parts = tok.encode_batch([(row["query"], t) for t in row["titles"]])
        encoded.append([(p.ids, p.type_ids) for p in parts])
    return encoded, targets(rows)


def batch(encoded, idx):
    rows = [row for i in idx for row in encoded[i]]
    width = max(len(a) for a, _ in rows)
    ids = torch.tensor([a + [0] * (width - len(a)) for a, _ in rows])
    types = torch.tensor([t + [0] * (width - len(t)) for _, t in rows])
    return ids, types


@torch.no_grad()
def predict(model, encoded):
    return torch.cat(
        [
            model(*batch(encoded, range(n, min(n + BATCH, len(encoded)))))
            for n in range(0, len(encoded), BATCH)
        ]
    )


def write(name, values, directory=OUT):
    if not torch.isfinite(values).all() or values.shape != (360, 33):
        raise ValueError("Invalid score matrix")
    (directory / (name + ".json")).write_text(
        json.dumps(values.tolist(), allow_nan=False)
    )


def main():
    torch.set_num_threads(5)
    torch.manual_seed(SEED)
    fetch()
    model = CrossEncoder()
    train, y = encode("train")
    dev, dy = encode("validation")
    optimizer = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=0.01)
    val_losses = []
    started = time.monotonic()
    for epoch in range(EPOCHS):
        order = torch.randperm(len(train)).tolist()
        assert sorted(order) == list(range(len(train)))
        total = 0.0
        for n in range(0, len(train), BATCH):
            idx = order[n : n + BATCH]
            scores = model(*batch(train, idx))
            loss = F.cross_entropy(scores, y[idx])
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(
                model.parameters(), 1.0, error_if_nonfinite=True
            )
            optimizer.step()
            total += loss.item() * len(idx)
            if n % (40 * BATCH) == 0:
                print(
                    "epoch",
                    epoch + 1,
                    "queries",
                    n + len(idx),
                    "loss",
                    round(total / (n + len(idx)), 4),
                    "seconds",
                    round(time.monotonic() - started, 1),
                    flush=True,
                )
        logits = predict(model, dev)
        val_loss = F.cross_entropy(logits, dy).item()
        print("validation loss", val_loss, flush=True)
        if not val_losses or val_loss < min(val_losses):
            save_file(model.state_dict(), OUT / "adapter.safetensors")
        val_losses.append(val_loss)
    model.load_state_dict(load_file(OUT / "adapter.safetensors"))
    write("validation", predict(model, dev))
    test, _ = encode("test")
    write("test", predict(model, test))
    metadata = {
        "model": MODEL,
        "revision": REV,
        "assetHashes": ASSETS,
        "rank": RANK,
        "scale": 2,
        "targets": PROJECTIONS,
        "layers": 2,
        "trainable": sum(p.numel() for p in model.parameters()),
        "maxTokens": LIMIT,
        "device": "cpu",
        "torch": torch.__version__,
        "seed": SEED,
        "optimizer": "AdamW",
        "learningRate": LR,
        "weightDecay": 0.01,
        "batchQueries": BATCH,
        "trainingQueries": len(train),
        "trainingPairs": len(train) * 32,
        "epochs": EPOCHS,
        "validationLosses": val_losses,
        "chosenEpoch": val_losses.index(min(val_losses)) + 1,
        "inputHashes": {
            s: digest(ROOT / (s + ".json")) for s in ["train", "validation", "test"]
        },
    }
    (OUT / "meta.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print("finished", time.monotonic() - started)


if __name__ == "__main__":
    main()
