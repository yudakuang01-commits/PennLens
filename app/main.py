"""PennLens HTTP API. No persistent uploads or request-body logging."""

import asyncio
from collections import Counter, deque
from contextlib import asynccontextmanager
import os, time, uuid
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import json
import logging

from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from starlette.datastructures import UploadFile
from .engine import Engine, STATIC, LIMIT, decode

log = logging.getLogger("uvicorn.error")
TOTAL = LIMIT + 65536
SLOTS = 2
MAX_QUEUE = 6


@asynccontextmanager
async def lifespan(app):
    state = app.state
    state.ready = False
    state.rate = {}
    state.stats = Counter()
    state.active = 0
    state.images = []
    state.engine = await asyncio.to_thread(Engine)
    # Local opt-in. Only training references, decoded and stripped of metadata.
    if os.environ.get("PENNLENS_DATA"):
        root = Path(os.environ["PENNLENS_DATA"]).resolve()
        folder = Path(__file__).resolve().parents[1] / "results/study"
        manifest = json.loads((folder / "manifest.json").read_text())
        state.images = [(root / r["file"]).resolve() for r in manifest if r.get("split") == "train"]
        if len(state.images) != len(state.engine.gallery) or any(
            root not in p.parents for p in state.images
        ):
            raise RuntimeError("Invalid thumbnail source")
    with ThreadPoolExecutor(max_workers=SLOTS) as pool:
        state.pool = pool
        state.ready = True
        try:
            yield
        finally:
            state.ready = False


app = FastAPI(title="PennLens", version="4.0.0", lifespan=lifespan, docs_url=None, redoc_url=None)


@app.middleware("http")
async def trace(request, call_next):
    start = time.monotonic()
    res = await call_next(request)
    res.headers["X-Request-ID"] = uuid.uuid4().hex
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        res.headers["Cache-Control"] = "no-store"
        if request.method == "POST":
            app.state.stats[str(res.status_code)] += 1
            log.info(
                json.dumps(
                    dict(
                        request=res.headers["X-Request-ID"],
                        status=res.status_code,
                        ms=round((time.monotonic() - start) * 1000),
                    )
                )
            )
    return res


@app.get("/healthz")
def health():
    return {"ok": True}


@app.get("/readyz")
async def ready():
    if not app.state.ready:
        raise HTTPException(503, "Loading")
    return dict(ready=True, rows=len(app.state.engine.gallery), thumbnails=bool(app.state.images))


@app.get("/api/v1/metrics")
async def metrics():
    return dict(requests=dict(app.state.stats), in_flight=app.state.active, workers=SLOTS)


def admit(request):
    s = app.state
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Cross-site uploads are disabled")
    now = time.monotonic()
    if len(s.rate) > 1024:
        s.rate = {k: q for k, q in s.rate.items() if q and q[-1] > now - 60}
    key = request.client.host if request.client else "local"
    q = s.rate.setdefault(key, deque())
    while q and q[0] < now - 60:
        q.popleft()
    if len(q) >= 60:
        raise HTTPException(429, "Rate limit reached", headers={"Retry-After": "60"})
    q.append(now)
    if s.active >= MAX_QUEUE:
        raise HTTPException(503, "Inference queue full", headers={"Retry-After": "1"})
    s.active += 1


async def read_body(request):
    size = request.headers.get("content-length")
    if size and (not size.isdecimal() or int(size) > TOTAL):
        raise HTTPException(413, "12 MiB maximum")
    chunks = bytearray()
    async for chunk in request.stream():
        if len(chunks) + len(chunk) > TOTAL:
            raise HTTPException(413, "12 MiB maximum")
        chunks.extend(chunk)
    return bytes(chunks)


def process(engine, images):
    out = []
    for i, data in enumerate(images):
        try:
            out.append(dict(index=i, status="ok", **engine.predict(data)))
        except ValueError as exc:
            out.append(dict(index=i, status="error", error=str(exc)))
    return out


@app.post(
    "/api/v1/predict",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                k: {"schema": {"type": "string", "format": "binary"}}
                for k in ["image/jpeg", "image/png", "image/webp"]
            },
        }
    },
)
@app.post(
    "/api/v1/batch",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "images": {
                                "type": "array",
                                "items": {"type": "string", "format": "binary"},
                            }
                        },
                    }
                }
            },
        }
    },
)
async def predict(request: Request):
    """Send a single raw image or 1-8 images in a multipart images field. Total limit 12 MiB."""
    admit(request)
    s = app.state
    submitted = False
    try:
        batch = request.url.path.endswith("/batch")
        mime = request.headers.get("content-type", "").split(";")[0].lower()
        if mime not in (
            ["multipart/form-data"] if batch else ["image/jpeg", "image/png", "image/webp"]
        ):
            raise HTTPException(415, "Unsupported content type")
        try:
            raw = await asyncio.wait_for(read_body(request), 12)
        except asyncio.TimeoutError:
            raise HTTPException(408, "Body timeout")
        if batch:

            async def replay():
                return dict(type="http.request", body=raw, more_body=False)

            try:
                async with Request(request.scope, receive=replay).form(
                    max_files=8, max_fields=0
                ) as form:
                    files = form.getlist("images")
                    if (
                        not files
                        or len(form.multi_items()) != len(files)
                        or any(not isinstance(f, UploadFile) for f in files)
                    ):
                        raise HTTPException(400, "Provide 1-8 files under images")
                    images = [await f.read() for f in files]
            except (ValueError, KeyError):
                raise HTTPException(400, "Malformed multipart data")
        else:
            images = [raw]
        if sum(map(len, images)) > LIMIT:
            raise HTTPException(413, "12 MiB maximum")
        future = asyncio.get_running_loop().run_in_executor(s.pool, process, s.engine, images)

        def release(_):
            s.active -= 1

        future.add_done_callback(release)
        submitted = True
        try:
            out = await asyncio.wait_for(asyncio.shield(future), 30)
        except asyncio.TimeoutError:
            raise HTTPException(504, "Inference timed out")
        if batch:
            return dict(results=out)
        if out[0]["status"] == "error":
            raise HTTPException(422, out[0]["error"])
        return out[0]
    finally:
        if not submitted:
            s.active -= 1


@app.get("/api/v1/reference/{index}")
def reference(index: int):
    if not 0 <= index < len(app.state.images):
        raise HTTPException(404, "No reference available")
    try:
        image = decode(app.state.images[index].read_bytes())
        result = BytesIO()
        Image.fromarray(image[0].transpose(1, 2, 0)).save(result, format="JPEG", quality=80)
        return Response(result.getvalue(), media_type="image/jpeg")
    except (OSError, ValueError):
        raise HTTPException(404, "Reference unavailable")


app.mount("/", StaticFiles(directory=STATIC, html=True), name="ui")
