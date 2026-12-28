"""Build a browser-only release in a new directory. No API routes or training images."""

from pathlib import Path
import sys, shutil, re

STATIC = Path(__file__).resolve().parent / "app/static"


def build(output):
    html = (
        (STATIC / "index.html")
        .read_text()
        .replace(
            'Run inference</strong><select id="engine"',
            'On-device inference</strong><select hidden id="engine"',
        )
        .replace("The optional local API receives only photos you choose in server mode.", "")
    )
    js = (STATIC / "app.js").read_text()
    js = js[: js.index("if(['127.0.0.1'")] + js[js.index("function cancel()") :]
    js = re.sub(r"^    if\(thumbnail\).*?\n", "", js, flags=re.M)
    js = js[: js.index("  if(api){")] + "  {\n" + js[js.index("   const rgb=await decode(file)") :]
    if any(s in js for s in ("/api/", "/readyz", "method:")):
        raise RuntimeError("Unexpected backend dependency")
    approved = {"e1.jpg", "e44.jpg", "e62.jpg"}
    if {f.name for f in (STATIC / "examples").iterdir() if f.name != ".DS_Store"} != approved:
        raise RuntimeError("Unexpected example files")
    output.mkdir(parents=True)
    for name in [
        "campus.json",
        "credits.html",
        "decode.js",
        "examples.json",
        "jpeg.js",
        "map.js",
        "style.css",
        "worker.js",
    ]:
        shutil.copyfile(STATIC / name, output / name)
    for folder, files in [
        ("examples", approved),
        (
            "runtime",
            [
                "Apache-2.0.txt",
                "JPEG.txt",
                "ORT-LICENSE.txt",
                "encoder-0.bin",
                "encoder-1.bin",
                "encoder-2.bin",
                "gallery.bin",
                "model.json",
                "ort-wasm-simd-threaded.mjs",
                "ort-wasm-simd-threaded.wasm",
                "ort.wasm.min.js",
            ],
        ),
    ]:
        (output / folder).mkdir()
        for name in files:
            shutil.copyfile(STATIC / folder / name, output / folder / name)
    (output / "index.html").write_text(html)
    (output / "app.js").write_text(js.rstrip())


if __name__ == "__main__":
    build(Path(sys.argv[1]))
