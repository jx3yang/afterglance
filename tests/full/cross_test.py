"""Local tests after fetching the pinned TinyBERT checkpoint."""

import unittest

import torch
from cross import BASE, CrossEncoder, batch, targets
from tokenizers import Tokenizer


class CrossTest(unittest.TestCase):
    def test_targets(self):
        y = targets(
            [
                {"best": [1, 2], "partial": [0, 3]},
                {"best": [0, 2], "partial": []},
                {"best": [], "partial": []},
            ]
        )
        torch.testing.assert_close(y[0, :4], torch.tensor([0.05, 0.45, 0.45, 0.05]))
        torch.testing.assert_close(y[1, :3], torch.tensor([0.5, 0, 0.5]))
        self.assertEqual(y[2, 32], 1)

    def test_mask_and_adapters(self):
        torch.set_num_threads(1)
        torch.manual_seed(42)
        tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
        examples = tok.encode_batch(
            [("river boat", f"Mountain walk number {i}") for i in range(31)]
            + [("river boat", "Ride a boat up the river")]
        )
        ids, types = batch([[(p.ids, p.type_ids) for p in examples]], [0])
        model = CrossEncoder()
        scores = model(ids, types)
        self.assertEqual(scores.shape, (1, 33))
        self.assertGreater(scores[0, 31], scores[0, :31].max())
        # Attention to padding must vanish. Candidate ordering must affect
        # only column order, and the final CLS optimization must be exact.
        pad = lambda x: torch.nn.functional.pad(x.flip(0), (0, 3))
        full = model(pad(ids), pad(types), cls_only=False)
        torch.testing.assert_close(
            scores[0, :32].flip(0), full[0, :32], rtol=1e-4, atol=1e-4
        )
        loss = torch.nn.functional.cross_entropy(scores, torch.tensor([31]))
        loss.backward()
        for grad in model.b.grad.flatten(2).norm(dim=2).flatten():
            self.assertGreater(grad, 0)
        self.assertNotEqual(model.empty.grad.item(), 0)


if __name__ == "__main__":
    unittest.main()
