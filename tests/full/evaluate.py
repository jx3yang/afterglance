"""Compare 32-title rankers against the shipped top five in identical session order."""

import argparse
import hashlib
import json
import math
import random
from collections import defaultdict
from pathlib import Path

ROOT = Path("artifacts/full")
PILOT = Path("artifacts/teacher/scale")
DRAWS = 10_000
SEED = 4242
WIDTH = 32


def read(path):
    return json.loads(path.read_bytes())


def digest(obj):
    data = json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    return hashlib.sha256(data.encode()).hexdigest()


def split_rows(split):
    # Restore the original packet structure so a changed query, label, title,
    # or order fails before comparisons with previously saved predictions.
    rows = read(ROOT / f"{split}.json")
    if len(rows) != 360:
        raise ValueError("Expected 15 sessions of 24 queries")
    packets = []
    for start in range(0, len(rows), 24):
        group = rows[start : start + 24]
        i, titles = group[0]["session"], group[0]["titles"]
        if len(titles) != WIDTH or any(
            row["session"] != i or row["titles"] != titles for row in group
        ):
            raise ValueError(f"Inconsistent {split} pool")
        labels = [{k: row[k] for k in ("query", "best", "partial")} for row in group]
        packets.append({"i": i, "split": split, "titles": titles, "rows": labels})
    return rows, digest(packets)


def rank(logits, count):
    """Sort title IDs solely by model scores. Ties keep ascending title IDs."""
    if len(logits) != count:
        raise ValueError("Wrong number of score rows")
    rankings = []
    for scores in logits:
        if len(scores) != WIDTH + 1 or any(
            type(x) not in (float, int) or not math.isfinite(x) for x in scores
        ):
            raise ValueError("Expected 32 finite title scores and a no-match score")
        ordered = sorted(range(WIDTH), key=scores.__getitem__, reverse=True)
        margins = [(j, scores[j] - scores[-1]) for j in ordered]
        if not all(math.isfinite(m) for _, m in margins):
            raise ValueError("Non-finite margin")
        rankings.append(margins)
    return rankings


def predict(rankings, threshold):
    if threshold is None:
        return [[j for j, _ in row] for row in rankings]
    return [[j for j, m in row[:5] if m > threshold] for row in rankings]


def calibrate(rows, rankings):
    """Choose among all distinct validation top-one abstention decisions."""
    margins = {row[0][1] for row in rankings}
    below = math.nextafter(min(margins), -math.inf)
    if math.isfinite(below):
        margins.add(below)
    margins.add(0.0)

    def objective(threshold):
        correct = first = top5 = 0
        for row, ids in zip(rows, predict(rankings, threshold), strict=True):
            best = row["best"]
            if best:
                hit = bool(ids) and ids[0] in best
                first += hit
                top5 += any(j in best for j in ids)
                correct += hit
            else:
                correct += not ids
        return correct, first, top5, -abs(threshold), -threshold

    return max(margins, key=objective)


def dcg(row, ids):
    return sum(
        (3 if j in row["best"] else 1 if j in row["partial"] else 0) / math.log2(i + 2)
        for i, j in enumerate(ids[:5])
    )


def metrics(rows, predictions):
    positive = top1 = top3 = top5 = reject = 0
    mrr = mrr5 = ndcg = 0.0
    for row, ids in zip(rows, predictions, strict=True):
        best = row["best"]
        if not best:
            reject += not ids
            continue
        positive += 1
        position = next((i for i, j in enumerate(ids, 1) if j in best), None)
        if position:
            top1 += position == 1
            top3 += position <= 3
            top5 += position <= 5
            mrr += 1 / position
            if position <= 5:
                mrr5 += 1 / position
        ndcg += dcg(row, ids) / dcg(row, best + row["partial"])
    return {
        "total": len(rows),
        "positive": positive,
        "absent": len(rows) - positive,
        "correct": top1 + reject,
        "agreement": round((top1 + reject) / len(rows), 6),
        "top1": top1,
        "top3": top3,
        "top5": top5,
        "reject": reject,
        "mrr": round(mrr / positive, 6) if positive else None,
        "mrr5": round(mrr5 / positive, 6) if positive else None,
        "ndcg5": round(ndcg / positive, 6) if positive else None,
    }


def paired(rows, baseline, predictions):
    """Paired percentage-point interval using whole sessions as sampling units."""
    blocks = defaultdict(list)
    changed = 0
    for row, old, new in zip(rows, baseline, predictions, strict=True):
        changed += old[:1] != new[:1]
        best = row["best"]
        a = bool(old) and old[0] in best if best else not old
        b = bool(new) and new[0] in best if best else not new
        blocks[row["session"]].append(b - a)
    totals = [(sum(block), len(block)) for block in blocks.values()]
    rng = random.Random(SEED)
    samples = []
    for _ in range(DRAWS):
        delta = count = 0
        for _ in totals:
            d, n = rng.choice(totals)
            delta += d
            count += n
        samples.append(100 * delta / count)
    samples.sort()
    diffs = [d for block in blocks.values() for d in block]
    return {
        "changedFirst": changed,
        "wins": diffs.count(1),
        "losses": diffs.count(-1),
        "points": round(100 * sum(diffs) / len(diffs), 2),
        "interval95": [round(samples[i], 2) for i in (249, 9749)],
    }


def evaluate(models):
    # Freeze every threshold before opening test data, model test scores,
    # or saved baseline files (which contain both splits).
    dev, dev_digest = split_rows("validation")
    validation = {
        name: rank(read(ROOT / name / "validation.json"), len(dev)) for name in models
    }
    thresholds = {name: calibrate(dev, scores) for name, scores in validation.items()}

    test, test_digest = split_rows("test")
    for field in ("session", "query"):
        if {r[field] for r in dev}.intersection(r[field] for r in test):
            raise ValueError(f"Overlapping validation and test {field}")
    summary = read(PILOT / "summary.json")
    shipped = read(PILOT / "predictions.json")
    report = {
        "calibration": "Validation first-choice agreement, then positive top1, top5, nearest zero, lower threshold",
        "cutoffs": "Raw forces 32 titles. Fixed and calibrated return up to five titles strictly above no-match plus threshold. Production retains its shipped top five.",
        "bootstrap": {"draws": DRAWS, "seed": SEED, "unit": "session"},
        "thresholds": thresholds,
    }
    for split, rows, key in (
        ("validation", dev, dev_digest),
        ("test", test, test_digest),
    ):
        if key != summary[split]["digest"]:
            raise ValueError(f"Wrong {split} labels or candidate order")
        base = shipped[split]["production"]
        if any(
            len(ids) > 5
            or len(set(ids)) != len(ids)
            or any(type(j) is not int or not 0 <= j < WIDTH for j in ids)
            for ids in base
        ):
            raise ValueError("Invalid production ranking")
        original = metrics(rows, base)
        expected = summary[split + "Metrics"]["production"]
        if any(
            original[k] != expected[k] for k in ("correct", "top1", "top5", "reject")
        ):
            raise ValueError("Mismatched shipped baseline")
        results = {"production": original}
        report[split] = results
        calibrated = {}
        for model in models:
            ranked = (
                validation[model]
                if split == "validation"
                else rank(read(ROOT / model / "test.json"), len(rows))
            )
            results[model] = {}
            for mode, threshold in (
                ("raw", None),
                ("fixed", 0),
                ("calibrated", report["thresholds"][model]),
            ):
                preds = predict(ranked, threshold)
                result = metrics(rows, preds)
                if split == "test":
                    result["paired"] = paired(rows, base, preds)
                results[model][mode] = result
                if mode == "calibrated":
                    calibrated[model] = preds
        if split == "test":
            report["comparisons"] = {
                f"{model}_vs_{other}": paired(
                    rows, calibrated[other], calibrated[model]
                )
                for model, other in [
                    ("llm", "static"),
                    ("cross", "static"),
                    ("llm", "cross"),
                    ("cross", "cross_base"),
                ]
                if model in calibrated and other in calibrated
            }
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "models",
        nargs="*",
        help="Optional model directories. Defaults to static cross llm, plus cross_base if available.",
    )

    args = parser.parse_args()
    if not args.models:
        args.models = ["static", "cross", "llm"]
        if (ROOT / "cross_base").is_dir():
            args.models.append("cross_base")
    if any(not name.isidentifier() or name == "production" for name in args.models):
        parser.error("Expected simple model directory names")
    report = evaluate(args.models)
    out = ROOT / "results.json"
    out.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print(out)
    print(json.dumps(report["test"], indent=2))


if __name__ == "__main__":
    main()
