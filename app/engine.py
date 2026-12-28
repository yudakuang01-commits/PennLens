"""Immutable model and gallery shared by bounded CPU workers."""

import hashlib
from io import BytesIO
import json
from pathlib import Path
import time

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

STATIC = Path(__file__).resolve().parent / "static"
LIMIT = 12 * 1024**2


def decode(raw):
    if not raw or len(raw) > LIMIT:
        raise ValueError("Use a file up to 12 MiB.")
    try:
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
            if (
                max(im.size) > 12000
                or im.width * im.height > 24000000
                or getattr(im, "n_frames", 1) != 1
            ):
                raise ValueError("Use a still image up to 24 MP.")
            if im.mode not in ("L", "RGB", "RGBA", "P", "LA", "1"):
                raise ValueError("Unsupported color mode.")
            im = ImageOps.exif_transpose(im)
            if "A" in im.getbands() or "transparency" in im.info:
                rgba = im.convert("RGBA")
                im = Image.new("RGB", rgba.size, "white")
                im.paste(rgba, mask=rgba.getchannel("A"))
            rgb = im.convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)
            return np.asarray(rgb).transpose(2, 0, 1)[None].copy()
    except (
        OSError,
        ValueError,
        Image.DecompressionBombError,
        KeyError,
        TypeError,
        OverflowError,
        IndexError,
        SyntaxError,
        EOFError,
    ) as exc:
        raise ValueError("Expected a readable static sRGB JPEG, PNG or WebP up to 24 MP.") from exc


class Engine:
    def __init__(self, root=STATIC / "runtime"):
        info = json.loads((root / "model.json").read_text())

        def read(name):
            b = (root / name).read_bytes()
            if hashlib.sha256(b).hexdigest() != info["sha256"][name]:
                raise RuntimeError("Unexpected model or index digest")
            return b

        self.gallery = np.frombuffer(read("gallery.bin"), dtype="<f4").reshape(info["rows"], 770)
        if not np.isfinite(self.gallery).all():
            raise ValueError("Invalid index")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        self.net = ort.InferenceSession(
            b"".join(read(f) for f in info["parts"]), opts, providers=["CPUExecutionProvider"]
        )
        self.net.run(None, {"pixels": np.zeros((1, 3, 224, 224), dtype=np.uint8)})

    def predict(self, raw):
        t = time.perf_counter()
        image = decode(raw)
        q = self.net.run(None, {"pixels": image})[0][0]
        scores = np.einsum("ij,j->i", self.gallery[:, 2:], q, dtype=np.float64, optimize=False)
        if not np.isfinite(scores).all():
            raise RuntimeError("Non-finite similarity")
        hits = [
            dict(
                id=int(i),
                lat=float(self.gallery[i, 0]),
                lon=float(self.gallery[i, 1]),
                similarity=round(float(scores[i]), 6),
            )
            for i in np.argsort(-scores, kind="stable")[:5]
        ]
        return dict(
            matches=hits,
            model="dinov2-small-int8",
            elapsed_ms=round(1000 * (time.perf_counter() - t), 2),
        )
