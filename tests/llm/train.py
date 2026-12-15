"""Local pilot, train on public sessions and lock rank penalties on validation."""

import argparse
import hashlib
import json
import time
from pathlib import Path

import torch
from model import BASE, FIRST, LIMIT, RANK, ROOT, Reranker
from safetensors.torch import load_file, save_file
from tokenizers import Tokenizer
from torch.nn import functional as F


def data(split, root=ROOT):
    return json.loads((root / (split + ".json")).read_text())


def tokens(tok, query, title):
    ids = tok.encode(
        "Query: " + query + "\nTitle: " + title, add_special_tokens=False
    ).ids
    suffix = tok.encode("\nMatch:", add_special_tokens=False).ids
    return [0] + ids[: LIMIT - 1 - len(suffix)] + suffix


def batch_ids(seqs, device):
    width = max(map(len, seqs))
    ids = torch.tensor([s + [0] * (width - len(s)) for s in seqs], device=device)
    return ids, torch.tensor([len(s) - 1 for s in seqs], device=device)


def pairs(rows, tok):
    seqs, labels = [], []
    for row in rows:
        for j, title in zip(row["candidates"], row["titles"], strict=True):
            seqs.append(tokens(tok, row["query"], title))
            labels.append(
                1.0 if j in row["best"] else 0.3 if j in row["partial"] else 0.0
            )
    return seqs, labels


@torch.no_grad()
def cache(model, seqs, device, bs):
    # Length bucketing limits wasted CPU work. Store the frozen prefix in RAM.
    order = sorted(range(len(seqs)), key=lambda j: len(seqs[j]))
    cached = torch.empty((len(seqs), LIMIT, 576), dtype=model.cos.dtype, device=device)
    ends = torch.empty(len(seqs), dtype=torch.long, device=device)
    start = time.monotonic()
    for n in range(0, len(order), bs):
        idx = order[n : n + bs]
        ids, last = batch_ids([seqs[j] for j in idx], device)
        cached[idx, : ids.shape[1]] = model.prefix(ids)
        ends[idx] = last
        if n % (bs * 6) == 0:
            print(
                "prefix",
                n + len(idx),
                len(order),
                round(time.monotonic() - start, 1),
                flush=True,
            )
    return cached, ends


def features(model, cache, idx, adapt):
    x, last = cache
    ends = last[idx]
    return model.features(x[idx, : int(ends.max()) + 1], ends, adapt)


@torch.no_grad()
def all_features(model, cache, adapt, bs):
    return torch.cat(
        [
            features(model, cache, slice(n, n + bs), adapt)
            for n in range(0, len(cache[1]), bs)
        ]
    )


def metrics(rows, scores=None, penalty=0, threshold=0):
    first = reject = hits = positive = offset = 0
    for row in rows:
        ids = row["ids"]
        if scores is not None:
            vals = [scores[offset + i] - i * penalty for i in range(len(ids))]
            offset += len(ids)
            ids = [
                ids[i]
                for i in sorted(range(len(ids)), key=lambda i: -vals[i])
                if vals[i] >= threshold
            ]
        best = row["best"]
        positive += bool(best)
        reject += not best and not ids
        first += bool(ids and ids[0] in best)
        hits += bool(set(ids).intersection(best))
    if scores is not None:
        assert offset == len(scores)
    return {
        "total": len(rows),
        "positive": positive,
        "correct": first + reject,
        "first": first,
        "top3": hits,
        "reject": reject,
    }


def calibrate(rows, scores):
    candidates = []
    for p in [0, 0.25, 0.5, 1, 2, 4]:
        for t in range(-12, 9):
            m = metrics(rows, scores, p, t / 4)
            candidates.append((m["correct"], m["first"], m["top3"], -p, -abs(t), t))
    *_, negp, _, t = max(candidates)
    return {"penalty": -negp, "threshold": t / 4}


def run(device, bs, root=ROOT):
    out = root / "runs" / device
    out.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(17)
    torch.set_num_threads(6)
    info = Path("/proc/cpuinfo")
    use_bf16 = (
        torch.cuda.is_bf16_supported()
        if device == "cuda"
        else info.is_file() and "avx512_bf16" in info.read_text()
    )
    dtype = torch.bfloat16 if use_bf16 else torch.float32
    model = Reranker(device, dtype)
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    train, dev = data("train", root), data("validation", root)
    seqs, labels = pairs(train, tok)
    y = torch.tensor(labels, device=device)
    print(device, dtype, len(train), len(seqs), flush=True)
    tc = cache(model, seqs, device, bs)
    dc = cache(model, pairs(dev, tok)[0], device, bs)
    init = all_features(model, tc, False, bs)
    reports = {}
    for adapt in (False, True):
        name = "lora" if adapt else "head"
        torch.manual_seed(91)
        with torch.no_grad():
            model.head.weight.zero_()
            model.head.bias.zero_()
        params = [{"params": model.head.parameters(), "lr": 0.002}]
        if adapt:
            params.append({"params": model.adapters.parameters(), "lr": 0.001})
        optimizer = torch.optim.AdamW(params, weight_decay=0.01)
        for epoch in range(3):
            for idx in torch.randperm(len(y), device=device).split(32):
                h = features(model, tc, idx, True) if adapt else init[idx]
                loss = F.binary_cross_entropy_with_logits(
                    model.head(h).flatten(), y[idx]
                )
                optimizer.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(
                    model.parameters(), 1.0, error_if_nonfinite=True
                )
                optimizer.step()
            print(name, epoch + 1, float(loss.detach()), flush=True)
        if adapt:
            assert all(a.count_nonzero() for a in model.adapters.values())
        scores = model.head(all_features(model, dc, adapt, bs)).flatten().tolist()
        settings = calibrate(dev, scores)
        reports[name] = {
            "settings": settings,
            "validation": metrics(dev, scores, **settings),
        }
        save_file(model.state_dict(), out / (name + ".safetensors"))
    # Neither test targets nor test scores are used for training or calibration.
    test = data("test", root)
    testseq, _ = pairs(test, tok)
    cc = cache(model, testseq, device, bs)
    for name in ("head", "lora"):
        model.load_state_dict(load_file(out / (name + ".safetensors")))
        scores = (
            model.head(all_features(model, cc, name == "lora", bs)).flatten().tolist()
        )
        reports[name]["test"] = metrics(test, scores, **reports[name]["settings"])
    reports["production"] = {"validation": metrics(dev), "test": metrics(test)}
    report = {
        "base": "HuggingFaceTB/SmolLM2-135M",
        "device": device,
        "hardware": torch.cuda.get_device_name() if device == "cuda" else "CPU",
        "dtype": str(dtype),
        "torch": torch.__version__,
        "trainingQueries": len(train),
        "trainingPairs": len(seqs),
        "rank": RANK,
        "firstLayer": FIRST,
        "trainable": sum(p.numel() for p in model.parameters()),
        "results": reports,
        "inputHashes": {
            s: hashlib.sha256((root / (s + ".json")).read_bytes()).hexdigest()
            for s in ["train", "validation", "test"]
        },
    }
    (out / "metrics.json").write_text(json.dumps(report, indent=2) + "\n")
    print(report)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--device",
        choices=["cpu", "cuda"],
        default="cuda" if torch.cuda.is_available() else "cpu",
    )
    parser.add_argument("--batch", type=int, default=32)
    parser.add_argument(
        "--full-pilot",
        action="store_true",
        help="Run the top-three pilot with every training query",
    )
    args = parser.parse_args()
    run(
        args.device,
        args.batch,
        Path("artifacts/full/control") if args.full_pilot else ROOT,
    )
