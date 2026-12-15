"""All-session SmolLM2 rank-16 LoRA. Packed batches require CUDA Flash Attention."""

import argparse
import hashlib
import json
import math
import random
import time
from pathlib import Path

import torch
from safetensors.torch import load_file, save_file
from tokenizers import Tokenizer
from torch import nn
from torch.nn import functional as F
from torch.nn.attention.varlen import varlen_attn

BASE = Path("artifacts/llm/base")
ROOT = Path("artifacts/full")
OUT = ROOT / "llm"
RANK = 16
LIMIT = 64


def targets(row):
    best = row["best"] or [32]
    partial = row["partial"]
    y = [0.0] * 33
    for i in best:
        y[i] = (0.9 if partial else 1.0) / len(best)
    for i in partial:
        y[i] = 0.1 / len(partial)
    return y


def dataset(split, tok):
    rows = json.loads((ROOT / f"{split}.json").read_text())
    assert (
        len(rows)
        == {"train": 5040, "validation": 360, "test": 360, "short": 180}[split]
    )
    encode = lambda text: tok.encode(text, add_special_tokens=False).ids
    titles = {}
    result = []
    for r in rows:
        assert len(r["titles"]) == 32
        suffix = encode("\nQuery: " + r["query"])[:30] + encode("\nMatch:")
        examples = []
        for text in r["titles"]:
            if text not in titles:
                titles[text] = [0] + encode("Title: " + text)
            examples.append(titles[text][: LIMIT - len(suffix)] + suffix)
        result.append((examples, targets(r)))
    return result


class Block(nn.Module):
    def __init__(self, w, p):
        super().__init__()
        self.before = w[p + "input_layernorm.weight"]
        self.after = w[p + "post_attention_layernorm.weight"]
        self.qkv = torch.cat([w[p + "self_attn." + k + "_proj.weight"] for k in "qkv"])
        self.out = w[p + "self_attn.o_proj.weight"]
        self.up = torch.cat(
            [w[p + "mlp." + k + "_proj.weight"] for k in ("gate", "up")]
        )
        self.down = w[p + "mlp.down_proj.weight"]
        self.a = nn.Parameter(torch.randn(3 * RANK, 576) / math.sqrt(576))
        self.b = nn.ParameterList(
            [nn.Parameter(torch.zeros(n, RANK)) for n in (576, 192, 192)]
        )
        self.oa = nn.Parameter(torch.randn(RANK, 576) / math.sqrt(576))
        self.ob = nn.Parameter(torch.zeros(576, RANK))

    def forward(self, x, cos, sin, cu, width):
        def rotate(z):
            return z * cos + torch.cat((-z[..., 32:], z[..., :32]), -1) * sin

        def norm(x, w):
            return F.rms_norm(x, (576,), w, 1e-5)

        h = norm(x, self.before)

        def linear(x, w):
            return F.linear(x, w.to(x.dtype))

        # Independent low-rank updates, fused only on the shared input.
        u = linear(h, self.a).chunk(3, dim=1)
        qkv = F.linear(h, self.qkv) + 2 * torch.cat(
            [linear(z, b) for z, b in zip(u, self.b)], 1
        )
        q, k, v = qkv.view(-1, 15, 64).split((9, 3, 3), dim=1)
        att = varlen_attn(
            rotate(q), rotate(k), v, cu, cu, width, width, is_causal=True
        ).reshape(-1, 576)
        x = x + (F.linear(att, self.out) + 2 * linear(linear(att, self.oa), self.ob))
        gate, up = F.linear(norm(x, self.after), self.up).chunk(2, dim=1)
        return x + F.linear(F.silu(gate) * up, self.down)


class Model(nn.Module):
    def __init__(self):
        super().__init__()
        w = load_file(BASE / "model.safetensors", device="cuda:0")
        self.embedding = w["model.embed_tokens.weight"]
        assert self.embedding.dtype == torch.bfloat16
        self.blocks = nn.ModuleList([Block(w, f"model.layers.{i}.") for i in range(30)])
        self.head = nn.Linear(576, 1)
        nn.init.normal_(self.head.weight, std=0.005)
        nn.init.constant_(self.head.bias, -2.0)
        freqs = 100000 ** (-torch.arange(0, 64, 2).float() / 64)
        angles = torch.outer(torch.arange(LIMIT), freqs).repeat(1, 2)[:, None, :]
        self.cos = angles.cos().to(self.embedding)
        self.sin = angles.sin().to(self.embedding)
        self.cuda()

    def forward(self, seqs):
        width = max(map(len, seqs))
        cu = [0]
        pos = []
        flat = []
        for s in seqs:
            flat.extend(s)
            cu.append(len(flat))
            pos.extend(range(len(s)))
        cu = torch.tensor(cu, device="cuda", dtype=torch.int32)
        pos = torch.tensor(pos, device="cuda")
        x = self.embedding[torch.tensor(flat, device="cuda")]
        cos, sin = self.cos[pos], self.sin[pos]
        for block in self.blocks:
            x = block(x, cos, sin, cu, width)
        h = F.layer_norm(x[cu[1:] - 1].float(), (576,))
        return self.head(h).flatten()


def batch(model, rows):
    logits = model([s for seqs, _ in rows for s in seqs]).view(-1, 32)
    return F.pad(logits, (0, 1))


@torch.no_grad()
def evaluate(model, rows, bs):
    logits = torch.cat(
        [batch(model, rows[n : n + bs]) for n in range(0, len(rows), bs)]
    ).cpu()
    assert torch.isfinite(logits).all()
    y = torch.tensor([y for _, y in rows])
    return logits.tolist(), F.cross_entropy(logits, y).item()


def save_json(name, value):
    (OUT / (name + ".json")).write_text(json.dumps(value, allow_nan=False) + "\n")


def main(args):
    OUT.mkdir(exist_ok=True)
    start = time.monotonic()
    torch.manual_seed(265)
    torch.set_num_threads(2)
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    train = dataset("train", tok)
    dev = dataset("validation", tok)
    model = Model()
    print(
        torch.cuda.get_device_name(),
        len(train),
        sum(p.numel() for p in model.parameters()),
        flush=True,
    )
    opt = torch.optim.AdamW(
        [
            {"params": model.blocks.parameters(), "lr": 0.00012},
            {"params": model.head.parameters(), "lr": 0.001},
        ],
        weight_decay=0.01,
        fused=True,
    )
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        opt,
        [0.00012, 0.001],
        epochs=args.epochs,
        steps_per_epoch=math.ceil(len(train) / args.batch),
        pct_start=0.08,
    )
    best = math.inf
    losses = []
    for epoch in range(args.epochs):
        order = list(range(len(train)))
        random.Random(265 + epoch).shuffle(order)
        total = 0
        for n in range(0, len(train), args.batch):
            rows = [train[j] for j in order[n : n + args.batch]]
            y = torch.tensor([target for _, target in rows], device="cuda")
            opt.zero_grad(set_to_none=True)
            logits = batch(model, rows)
            loss = F.cross_entropy(logits, y)
            loss.backward()
            norm = torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            schedule.step()
            total += loss.detach() * len(rows)
            if n % (args.batch * 50) == 0 or n == args.batch:
                print(
                    epoch,
                    n + len(rows),
                    round(total.item() / (n + len(rows)), 4),
                    round(norm.item(), 3),
                    round(time.monotonic() - start, 1),
                    round(torch.cuda.max_memory_allocated() / 1e9, 2),
                    flush=True,
                )
                assert torch.isfinite(total)
            if args.smoke and n >= args.batch:
                assert all(
                    b.ob.count_nonzero() and all(w.count_nonzero() for w in b.b)
                    for b in model.blocks
                )
                return
        validation, val_loss = evaluate(model, dev, args.batch)
        losses.append({"training": total.item() / len(train), "validation": val_loss})
        print(losses, flush=True)
        if val_loss < best:
            best = val_loss
            save_file(model.state_dict(), OUT / "adapter.safetensors")
            save_json("validation", validation)
    model.load_state_dict(load_file(OUT / "adapter.safetensors"))
    test = dataset("test", tok)
    scores, _ = evaluate(model, test, args.batch)
    save_json("test", scores)
    save_json(
        "meta",
        {
            "model": "HuggingFaceTB/SmolLM2-135M",
            "losses": losses,
            "rank": RANK,
            "layers": 30,
            "projections": "QKVO",
            "parameters": sum(p.numel() for p in model.parameters()),
            "queries": len(train),
            "pairs": len(train) * 32,
            "batch": args.batch,
            "torch": torch.__version__,
            "gpu": torch.cuda.get_device_name(),
            "seconds": round(time.monotonic() - start, 1),
            "peakBytes": torch.cuda.max_memory_allocated(),
            "hashes": {
                s: hashlib.sha256((ROOT / (s + ".json")).read_bytes()).hexdigest()
                for s in ["train", "validation", "test"]
            },
        },
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=1)
    parser.add_argument("--batch", type=int, default=4)
    parser.add_argument("--smoke", action="store_true")
    main(parser.parse_args())
