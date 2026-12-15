"""Merge TinyBERT adapters for offline FP32 browser inference."""

import argparse
import json

import numpy as np
import onnx
import torch
from cross import BASE, LIMIT, OUT, ROOT, CrossEncoder, batch, fetch
from onnx import TensorProto as T
from onnx import helper as H
from onnx import numpy_helper as NH
from onnx.reference import ReferenceEvaluator
from safetensors.torch import load_file
from tokenizers import Tokenizer


@torch.no_grad()
def export(model, directory):
    nodes = []
    tensors = []

    def const(data):
        name = "w" + str(len(tensors))
        tensors.append(NH.from_array(np.asarray(data), name))
        return name

    def op(kind, *args, **attrs):
        name = "x" + str(len(nodes))
        nodes.append(H.make_node(kind, list(args), [name], **attrs))
        return name

    def lookup(name, idx):
        return op(
            "Gather",
            const(model.w["bert.embeddings." + name + "_embeddings.weight"]),
            idx,
            axis=0,
        )

    def norm(x, name):
        return op(
            "LayerNormalization",
            x,
            const(model.w[name + ".weight"]),
            const(model.w[name + ".bias"]),
            axis=-1,
            epsilon=1e-12,
        )

    def project(x, name, update=0):
        weights = model.w[name + ".weight"] + update
        return op(
            "Add", op("MatMul", x, const(weights.T)), const(model.w[name + ".bias"])
        )

    length = op("Gather", op("Shape", "ids"), const(np.int64(1)), axis=0)
    positions = op("Range", const(np.int64(0)), length, const(np.int64(1)))
    x = op("Add", lookup("word", "ids"), lookup("token_type", "types"))
    x = norm(op("Add", x, lookup("position", positions)), "bert.embeddings.LayerNorm")
    # Boolean attention selection becomes an additive mask [batch,1,1,length].
    penalty = op("Sub", op("Cast", "mask", to=T.FLOAT), const(np.float32(1)))
    mask = op("Unsqueeze", op("Mul", penalty, const(np.float32(1e4))), const([1, 2]))
    updates = 2 * (model.b @ model.a)
    for layer in range(2):
        p = f"bert.encoder.layer.{layer}."
        residual = x
        if layer == 1:
            residual = op("Gather", x, const([0]), axis=1)
        projections = []
        for j, key in enumerate(["query", "key", "value"]):
            z = project(
                residual if j == 0 else x,
                p + "attention.self." + key,
                updates[layer, j],
            )
            z = op("Reshape", z, const([0, 0, 2, 64]))
            projections.append(
                op("Transpose", z, perm=[0, 2, 3, 1] if j == 1 else [0, 2, 1, 3])
            )
        q, k, v = projections
        raw = op("Mul", op("MatMul", q, k), const(np.float32(0.125)))
        weights = op("Softmax", op("Add", raw, mask), axis=-1)
        y = op("Transpose", op("MatMul", weights, v), perm=[0, 2, 1, 3])
        y = op("Reshape", y, const([0, 0, 128]))
        y = project(y, p + "attention.output.dense", updates[layer, 3])
        h = norm(op("Add", residual, y), p + "attention.output.LayerNorm")
        f = project(h, p + "intermediate.dense")
        cdf = op(
            "Add",
            const(np.float32(1)),
            op("Erf", op("Mul", f, const(np.float32(2**-0.5)))),
        )
        gelu = op("Mul", op("Mul", f, const(np.float32(0.5))), cdf)
        x = norm(
            op("Add", h, project(gelu, p + "output.dense")), p + "output.LayerNorm"
        )
    cls = op("Gather", x, const(np.int64(0)), axis=1)
    pooled = op("Tanh", project(cls, "bert.pooler.dense"))
    logits = op("Add", op("MatMul", pooled, const(model.head.T)), const(model.bias))
    nodes.append(H.make_node("Squeeze", [logits, const([1])], ["scores"]))
    info = H.make_tensor_value_info
    graph = H.make_graph(
        nodes,
        "TinyBERT relevance",
        [info(k, T.INT32, ["batch", "length"]) for k in ["ids", "types", "mask"]],
        [info("scores", T.FLOAT, ["batch"])],
        tensors,
    )
    proto = H.make_model(graph, opset_imports=[H.make_opsetid("", 17)], ir_version=9)
    onnx.checker.check_model(proto, full_check=True)
    onnx.save(proto, directory / "rank.onnx")


@torch.no_grad()
def samples(model, directory):
    tok = Tokenizer.from_file(str(BASE / "tokenizer.json"))
    # Cover 12 distinct validation sessions. The first five also benchmark SmolLM2.
    reference = ReferenceEvaluator(onnx.load(directory / "rank.onnx"))
    examples = []
    rows = json.loads((ROOT / "validation.json").read_text())
    for idx in [0, 72, 144, 216, 288, 24, 48, 96, 120, 168, 192, 240]:
        row = rows[idx]
        query, titles = row["query"], row["titles"]
        encoded = tok.encode_batch([(query, t) for t in titles])
        if max(len(e.ids) for e in encoded) > LIMIT:
            continue
        parts = [(e.ids, e.type_ids) for e in encoded]
        ids, types = batch([parts], [0])
        logits = model(ids, types)
        torch.testing.assert_close(
            logits, model(ids, types, cls_only=False), rtol=1e-4, atol=1e-4
        )
        # Validate several batch and sequence lengths before browser replay.
        if len(examples) < 3:
            n = (1, 4, 32)[len(examples)]
            width = int((ids[:n] != 0).sum(1).max())
            x = ids[:n, :width].int().numpy()
            feeds = {
                "ids": x,
                "types": types[:n, :width].int().numpy(),
                "mask": (x != 0).astype("int32"),
            }
            scores = reference.run(None, feeds)[0]
            np.testing.assert_allclose(
                scores, logits[0, :n].numpy(), atol=1e-4, rtol=1e-4
            )
        examples.append(
            {
                "query": query,
                "titles": titles,
                "tokens": [e.ids for e in encoded],
                "types": [e.type_ids for e in encoded],
                "reference": logits[0, :32].tolist(),
            }
        )
    assert len(examples) == 12
    (directory / "samples.json").write_text(json.dumps(examples, allow_nan=False))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", action="store_true")
    args = parser.parse_args()
    torch.set_num_threads(1)
    fetch()
    model = CrossEncoder()
    directory = ROOT / "cross_base" if args.base else OUT
    directory.mkdir(exist_ok=True)
    if not args.base:
        model.load_state_dict(load_file(OUT / "adapter.safetensors"))
    export(model, directory)
    samples(model, directory)
    print(directory, (directory / "rank.onnx").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
