"""Reproduce the offline English model using Python's standard library."""
from hashlib import sha256
import json
from pathlib import Path
from struct import pack, unpack_from
from sys import argv

SOURCE = Path(argv[1])
DEST = Path(__file__).resolve().parents[1] / "public" / "model"
DEST.mkdir(exist_ok=True, parents=True)


def read(name, digest):
    data = (SOURCE / name).read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected source hash for {name}")
    return data


vocab = json.loads(read("tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"))["model"]["vocab"]
weights = read("model.safetensors", "164fc63ee9f9267be7378fcbd7df99d09788a2f45244c92aa99ae5a574925716")
offset = 8 + unpack_from("<Q", weights)[0]
tensor = json.loads(weights[8:offset])["embedding.weight"]
assert tensor["shape"] == [len(vocab), 1024] and tensor["dtype"] == "F32"

# The model was trained with nested dimensions. Keep the first 256 dimensions
# and quantize each row independently to retain relative token magnitudes.
with (DEST / "vectors.bin").open("wb") as out:
    for i in range(len(vocab)):
        vector = unpack_from("<256f", weights, offset + i * 4096)
        scale = max(map(abs, vector)) / 127 or 1
        out.write(pack("<f256b", scale, *(round(x / scale) for x in vector)))
(DEST / "vocab.json").write_text(json.dumps(sorted(vocab, key=vocab.get), ensure_ascii=False))
