"""Export merged attention adapters with int8 storage and float32 browser math."""

import argparse
import json

import numpy as np
import onnx
import torch
from model import FIRST, ROOT, Reranker
from onnx import TensorProto as T
from onnx import helper as H
from onnx import numpy_helper as NH
from safetensors.torch import load_file
from train import BASE, Tokenizer, batch_ids, data, pairs


def export(model, *, output=ROOT / "rank.onnx", full=False):
    nodes, tensors = [], []

    def const(value):
        name = "w" + str(len(tensors))
        tensors.append(NH.from_array(np.asarray(value), name))
        return name

    def op(kind, *args, **attrs):
        name = "x" + str(len(nodes))
        nodes.append(H.make_node(kind, list(args), [name], **attrs))
        return name

    def weight(w):
        # Symmetric per-output-channel quantization. Restore once on load.
        scale = w.abs().amax(dim=1, keepdim=True).clamp(min=1e-10) / 127
        q = torch.round(w / scale).clamp(-127, 127).to(torch.int8)
        return op("Mul", op("Cast", const(q.numpy()), to=T.FLOAT), const(scale.numpy()))

    def linear(x, w):
        return op("MatMul", x, op("Transpose", weight(w), perm=[1, 0]))

    def norm(x, key):
        variance = op("ReduceMean", op("Mul", x, x), axes=[-1], keepdims=1)
        rms = op("Sqrt", op("Add", variance, const(np.float32(model.eps))))
        return op("Mul", op("Div", x, rms), const(model.w[key].numpy()))

    cos, sin = [
        op("Gather", const(t.numpy()), "positions", axis=0)
        for t in (model.cos, model.sin)
    ]
    swap = const(np.r_[32:64, 0:32].astype("int64"))
    signs = const(np.repeat([-1, 1], 32).astype("float32"))
    groups = const(np.repeat(np.arange(3, dtype="int64"), 3))

    def rotate(x):
        r = op("Mul", op("Gather", x, swap, axis=3), signs)
        return op("Add", op("Mul", x, cos), op("Mul", r, sin))

    x = op("Gather", weight(model.w["embed_tokens"]), "ids", axis=0)
    for i in range(30):
        p = f"layers.{i}."
        h = norm(x, p + "input_layernorm")

        def project(key, heads, p=p, i=i, h=h):
            w = model.w[p + "self_attn." + key + "_proj"]
            if not full and i >= FIRST and key in ("q", "v"):
                w = w + 2 * model.adapters[f"{i}{key}B"] @ model.adapters[f"{i}{key}A"]
            z = op("Reshape", linear(h, w), const([0, 0, heads, 64]))
            z = op("Transpose", z, perm=[0, 2, 1, 3])
            if key != "v":
                z = rotate(z)
            return z if heads == 9 else op("Gather", z, groups, axis=1)

        q, k, v = project("q", 9), project("k", 3), project("v", 3)
        dot = op("MatMul", q, op("Transpose", k, perm=[0, 1, 3, 2]))
        att = op(
            "Softmax",
            op("Add", op("Mul", dot, const(np.float32(0.125))), "mask"),
            axis=-1,
        )
        ctx = op("Transpose", op("MatMul", att, v), perm=[0, 2, 1, 3])
        ctx = op("Reshape", ctx, const([0, 0, 576]))
        x = op("Add", x, linear(ctx, model.w[p + "self_attn.o_proj"]))
        h = norm(x, p + "post_attention_layernorm")
        gate = linear(h, model.w[p + "mlp.gate_proj"])
        up = linear(h, model.w[p + "mlp.up_proj"])
        product = op("Mul", op("Mul", gate, op("Sigmoid", gate)), up)
        x = op("Add", x, linear(product, model.w[p + "mlp.down_proj"]))
    x = op(
        "LayerNormalization",
        x if full else norm(x, "norm"),
        const(np.ones(576, dtype="float32")),
        axis=-1,
        epsilon=1e-5,
    )
    x = op(
        "Add",
        op("MatMul", x, const(model.head.weight.T.numpy())),
        const(model.head.bias.numpy()),
    )
    nodes.append(H.make_node("Identity", [x], ["scores"]))
    info = H.make_tensor_value_info
    graph = H.make_graph(
        nodes,
        "SmolLM2 relevance",
        [
            info("ids", T.INT32, ["batch", "length"]),
            info("positions", T.INT32, ["length"]),
            info("mask", T.FLOAT, ["length", "length"]),
        ],
        [info("scores", T.FLOAT, ["batch", "length", 1])],
        tensors,
    )
    proto = H.make_model(graph, opset_imports=[H.make_opsetid("", 17)], ir_version=9)
    onnx.checker.check_model(proto)
    onnx.save(proto, output)


@torch.no_grad()
def main():
    torch.set_num_threads(4)
    model = Reranker()
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", choices=["cpu", "cuda"], default="cpu")
    device = parser.parse_args().checkpoint
    run = ROOT / "runs" / device
    model.load_state_dict(load_file(run / "lora.safetensors"))
    settings = json.loads((run / "metrics.json").read_text())["results"]["lora"][
        "settings"
    ]
    (ROOT / "export.json").write_text(json.dumps(dict(checkpoint=device, **settings)))
    export(model)
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    samples = [r for r in data("validation") if len(r["titles"]) == 3][:12]
    assert len(samples) == 12
    for row in samples:
        ids, _ = pairs([row], tok)
        row["tokens"] = ids
        row["reference"] = model(*batch_ids(ids, "cpu")).tolist()
    (ROOT / "samples.json").write_text(json.dumps(samples))
    print("export", (ROOT / "rank.onnx").stat().st_size)


if __name__ == "__main__":
    main()
