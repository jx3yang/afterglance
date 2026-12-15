"""Offline unit tests for the shared full-pool evaluator."""

import json
import math
import unittest
from unittest.mock import patch

from evaluate import (
    PILOT,
    ROOT,
    calibrate,
    digest,
    evaluate,
    metrics,
    paired,
    predict,
    rank,
    split_rows,
)


def scores(a, b, empty=0):
    return [a, b] + [-100] * 30 + [empty]


class EvaluationTest(unittest.TestCase):
    def test_raw_fixed_and_calibration_preserve_order(self):
        rows = [{"best": [1]}, {"best": []}]
        ranked = rank([scores(0, 5, 1), scores(4, 3, 1)], 2)
        raw = predict(ranked, None)
        self.assertEqual(raw[0][:2], [1, 0])
        self.assertEqual(len(raw[0]), 32)
        self.assertEqual(predict(ranked, 0), [[1], [0, 1]])
        self.assertEqual(calibrate(rows, ranked), 3)
        self.assertEqual(predict(ranked, 3), [[1], []])
        # Adding the same offset to every logit leaves all decisions unchanged.
        shifted = rank([[v + 10 for v in scores(4, 3, 1)]], 1)
        self.assertEqual(shifted[0], ranked[1])

    def test_invalid_logits_and_ties(self):
        for bad in [
            scores(True, 1),
            scores(math.nan, 1),
            scores(0, 1, math.inf),
            [1] * 32,
            [1] * 34,
        ]:
            with self.assertRaises(ValueError):
                rank([bad], 1)
        with self.assertRaises(ValueError):
            rank([], 1)
        ranked = rank([scores(1, 1), scores(0, 0)], 2)
        self.assertEqual(predict(ranked, 0), [[0, 1], []])
        # Exact ties across a boundary cannot be split to inflate agreement.
        threshold = calibrate([{"best": [0]}, {"best": []}], [ranked[1]] * 2)
        self.assertLess(threshold, 0)

    def test_best_partial_rejected_and_late_hits(self):
        labels = [
            {"best": [1, 2], "partial": [0]},
            {"best": [5], "partial": []},
            {"best": [4], "partial": []},
            {"best": [], "partial": []},
            {"best": [], "partial": []},
        ]
        pred = [[0, 2, 1], list(range(6)), [], [3], []]
        result = metrics(labels, pred)
        self.assertEqual(result["correct"], 1)
        self.assertEqual(result["reject"], 1)
        self.assertEqual(result["top1"], 0)
        self.assertEqual(result["top3"], 1)
        self.assertEqual(result["top5"], 1)
        self.assertAlmostEqual(result["mrr5"], 1 / 6, places=6)
        self.assertAlmostEqual(result["mrr"], (1 / 2 + 1 / 6) / 3, places=6)
        got = 1 + 3 / math.log2(3) + 3 / 2
        ideal = 3 + 3 / math.log2(3) + 1 / 2
        self.assertAlmostEqual(result["ndcg5"], got / ideal / 3, places=6)
        with self.assertRaises(ValueError):
            metrics(labels, pred[:-1])

    def test_session_bootstrap_keeps_correlated_results_together(self):
        rows = [{"session": 1, "best": [0]}, {"session": 2, "best": []}] * 24
        result = paired(rows, [[1], []] * 24, [[0], [0]] * 24)
        self.assertEqual(
            result,
            {
                "changedFirst": 48,
                "wins": 24,
                "losses": 24,
                "points": 0,
                "interval95": [-100, 100],
            },
        )

    def test_validation_threshold_never_refit_on_test(self):
        rows = [
            {"session": 1, "query": "first", "best": [0], "partial": []},
            {"session": 2, "query": "second", "best": [], "partial": []},
        ]
        files = {
            PILOT / "summary.json": {},
            PILOT / "predictions.json": {},
            ROOT / "example" / "validation.json": [scores(4, 0), scores(3, 0)],
            ROOT / "example" / "test.json": [scores(2, 0), scores(1, 0)],
        }
        for split in ("validation", "test"):
            ids = [[0], []]
            files[PILOT / "predictions.json"][split] = {"production": ids}
            files[PILOT / "summary.json"][split] = {"digest": "mock"}
            files[PILOT / "summary.json"][split + "Metrics"] = {
                "production": metrics(rows, ids)
            }
        test = [{**r, "session": 3, "query": r["query"] + " test"} for r in rows]
        calibrated = False

        def check_rows(split):
            if split == "validation":
                return rows, "mock"
            self.assertTrue(calibrated)
            return test, "mock"

        def check_files(path):
            if path.name != "validation.json":
                self.assertTrue(calibrated)
            return files[path]

        def check_calibration(dev, ranked):
            nonlocal calibrated
            self.assertFalse(calibrated)
            self.assertIs(dev, rows)
            calibrated = True
            return calibrate(dev, ranked)

        with (
            patch("evaluate.read", side_effect=check_files),
            patch("evaluate.split_rows", side_effect=check_rows),
            patch("evaluate.calibrate", side_effect=check_calibration),
        ):
            report = evaluate(["example"])
        self.assertEqual(report["thresholds"]["example"], 3)
        self.assertEqual(report["validation"]["example"]["calibrated"]["correct"], 2)
        self.assertEqual(report["test"]["example"]["calibrated"]["correct"], 1)
        self.assertNotIn("query", json.dumps(report))

    def test_misaligned_session_order_is_rejected(self):
        labels = [{"query": f"item {i}", "best": [0], "partial": []} for i in range(24)]
        titles = [str(i) for i in range(32)]
        packets = [
            {"i": i, "split": "test", "titles": titles, "rows": labels}
            for i in range(15)
        ]
        rows = [
            {"session": p["i"], "titles": titles, **row}
            for p in packets
            for row in labels
        ]
        with patch("evaluate.read", return_value=rows):
            self.assertEqual(split_rows("test"), (rows, digest(packets)))
            rows[0], rows[1] = rows[1], rows[0]
            self.assertNotEqual(split_rows("test")[1], digest(packets))
            rows[0] = {**rows[0], "session": 120}
            with self.assertRaises(ValueError):
                split_rows("test")


if __name__ == "__main__":
    unittest.main()
