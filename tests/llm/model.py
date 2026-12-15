"""SmolLM2-135M causal decoder with trainable attention adapters and a relevance head."""

import json
import math
from pathlib import Path

import torch
import torch.nn.functional as F
from safetensors.torch import load_file
from torch import nn

ROOT = Path("artifacts/llm")
BASE = ROOT / "base"
LIMIT = 48
RANK = 4
FIRST = 28


class Reranker(nn.Module):
    def __init__(self, device="cpu", dtype=torch.float32):
        super().__init__()
        cfg = json.loads((BASE / "config.json").read_text())
        assert (
            cfg["num_hidden_layers"],
            cfg["num_attention_heads"],
            cfg["num_key_value_heads"],
            cfg["hidden_size"],
        ) == (30, 9, 3, 576)
        self.w = {
            k.removeprefix("model.").removesuffix(".weight"): v.to(device, dtype)
            for k, v in load_file(BASE / "model.safetensors").items()
        }
        self.eps = cfg["rms_norm_eps"]
        theta = cfg["rope_theta"] ** (-torch.arange(0, 64, 2).float() / 64)
        angles = torch.outer(torch.arange(LIMIT), theta).repeat(1, 2)
        self.cos = angles.cos().to(device, dtype)
        self.sin = angles.sin().to(device, dtype)
        self.adapters = nn.ParameterDict()
        for i in range(FIRST, 30):
            for key, width in [("q", 576), ("v", 192)]:
                self.adapters[f"{i}{key}A"] = nn.Parameter(
                    torch.randn(RANK, 576) / math.sqrt(576)
                )
                self.adapters[f"{i}{key}B"] = nn.Parameter(torch.zeros(width, RANK))
        self.head = nn.Linear(576, 1)
        nn.init.zeros_(self.head.weight)
        nn.init.zeros_(self.head.bias)
        self.to(device)

    def norm(self, x, key):
        # Accumulate the variance in fp32, as in LlamaRMSNorm.
        y = x.float()
        return (y * torch.rsqrt(y.square().mean(-1, keepdim=True) + self.eps)).to(
            x.dtype
        ) * self.w[key]

    def layers(self, x, start, end, adapt=True):
        batch, length, _ = x.shape

        def rotate(z):
            return (
                z * self.cos[:length]
                + torch.cat((-z[..., 32:], z[..., :32]), -1) * self.sin[:length]
            )

        for i in range(start, end):
            p = f"layers.{i}."
            h = self.norm(x, p + "input_layernorm")

            def project(key, heads, p=p, i=i, h=h):
                y = F.linear(h, self.w[p + "self_attn." + key + "_proj"])
                if adapt and i >= FIRST and key in ("q", "v"):
                    a, b = (self.adapters[f"{i}{key}{suffix}"] for suffix in "AB")
                    y = y + 2 * F.linear(F.linear(h.float(), a), b).to(y.dtype)
                return y.view(batch, length, heads, 64).transpose(1, 2)

            q, k, v = rotate(project("q", 9)), rotate(project("k", 3)), project("v", 3)
            context = F.scaled_dot_product_attention(
                q, k.repeat_interleave(3, 1), v.repeat_interleave(3, 1), is_causal=True
            )
            x = x + F.linear(
                context.transpose(1, 2).reshape(batch, length, 576),
                self.w[p + "self_attn.o_proj"],
            )
            h = self.norm(x, p + "post_attention_layernorm")
            gate = F.silu(F.linear(h, self.w[p + "mlp.gate_proj"]))
            x = x + F.linear(
                gate * F.linear(h, self.w[p + "mlp.up_proj"]),
                self.w[p + "mlp.down_proj"],
            )
        return x

    def prefix(self, ids):
        return self.layers(F.embedding(ids, self.w["embed_tokens"]), 0, FIRST)

    def features(self, x, ends, adapt=True):
        x = self.layers(x, FIRST, 30, adapt)
        last = x[torch.arange(len(ends), device=x.device), ends]
        return F.layer_norm(self.norm(last, "norm").float(), (576,))

    def forward(self, ids, ends):
        return self.head(self.features(self.prefix(ids), ends)).flatten()
