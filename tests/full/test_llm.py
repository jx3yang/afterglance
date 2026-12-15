"""Offline label tests and CUDA packed-sequence checks using the pinned base."""

import unittest

import torch
from llm import Model, targets


class RankingTest(unittest.TestCase):
    def test_grades(self):
        y = targets({"best": [1, 2], "partial": [0]})
        self.assertEqual(y[:3], [0.1, 0.45, 0.45])
        self.assertEqual(sum(y), 1.0)
        self.assertEqual(targets({"best": [], "partial": []}), [0.0] * 32 + [1.0])

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required")
    def test_independent_attention_and_gradients(self):
        torch.manual_seed(265)
        model = Model()
        self.assertEqual(sum(p.numel() for p in model.parameters()), 1843777)
        first = [0, 55, 64, 1, 91]
        second = [0, 41, 365, 144, 21, 23, 57]
        scores = model([first, second])
        with torch.no_grad():
            changed = model([[0, 65, 23, 81, 99], second])
            torch.testing.assert_close(scores[1], changed[1], atol=0.001, rtol=0.001)
        scores.sum().backward()
        for block in model.blocks:
            for weight in [block.ob, *block.b]:
                self.assertTrue(torch.isfinite(weight.grad).all())
                self.assertGreater(weight.grad.abs().max().item(), 0)


if __name__ == "__main__":
    unittest.main()
