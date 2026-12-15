"""Checks using the pinned model assets. Run from repository root."""

import unittest

import torch
from model import Reranker
from train import calibrate, metrics


class RetrievalTest(unittest.TestCase):
    def test_rejection_and_rank_penalty(self):
        rows = [{"ids": [1, 2], "best": [2]}, {"ids": [0], "best": []}]
        scores = [0.1, 0.9, -0.4]
        self.assertEqual(metrics(rows)["correct"], 0)
        self.assertEqual(metrics(rows, scores, **calibrate(rows, scores))["correct"], 2)
        self.assertEqual(metrics(rows, scores, 1, 0)["correct"], 1)

    def test_causality_and_attention(self):
        torch.set_num_threads(4)
        model = Reranker()
        ids = torch.tensor([[0, 55, 9, 54, 21], [0, 55, 9, 66, 75]])
        ends = torch.tensor([2, 2])
        cache = model.prefix(ids)
        self.assertFalse(cache.requires_grad)
        h = model.features(cache, ends)
        torch.testing.assert_close(h, model.features(cache, ends, False))
        torch.testing.assert_close(h[0], h[1])
        h[0, 0].backward()
        for key, param in model.adapters.items():
            if key.endswith("B"):
                self.assertGreater(param.grad.abs().sum().item(), 0)


if __name__ == "__main__":
    unittest.main()
