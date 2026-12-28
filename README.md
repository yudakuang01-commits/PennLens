# PennLens | Campus photo geolocation

[Try the live demo](https://pennlens-campus.chalky-clove-9205.chatgpt.site) · [Credits and licenses](app/static/credits.html) · [Runtime measurements](results/v4/runtime-summary.json)

PennLens estimates where a photo was taken around Penn’s Engineering Quad. Pick a sample, click **Run again**, then turn on **Photo label** to see the miss distance. The courtyard example shows how repetitive architecture can mislead retrieval. This independent, AI-assisted project uses third-party campus imagery and has no university affiliation.

## How a query works

1. Correct orientation and resize the image to 224 × 224. GPS metadata supplies no query features.
2. Run a quantized DINOv2-small encoder. Concatenate normalized CLS and mean patch representations, then normalize the 768-dimensional descriptor.
3. Scan 1,940 training descriptors by dot product. Return the five best matches. The first match supplies the camera estimate. Click any alternative to move the pin.
4. Draw the result over a local OpenStreetMap extract. The browser uses a Web Worker and ONNX Runtime Web. The gallery, model chunks and map are downloadable public assets. First live inference transfers about 40 MB.

The public build does inference on the device. The three processed examples have saved results for immediate display. New files and **Run again** use live inference. Automated checks recorded no application uploads. The hosting provider may send its own browser verification traffic. The optional FastAPI mode sends the selected file to a local server. Keep it on loopback.

## Run the service

Use Python 3.11 with a fresh virtual environment. Development also ran on macOS arm64 with Python 3.9.6. On macOS, `zsh run_local.command` creates a project environment and starts the service. The first installation needs network access.

~~~sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8764 --no-access-log --no-proxy-headers
~~~

Visit http://127.0.0.1:8764 and select **Local API** to exercise the service. The Docker configuration targets Python 3.11, a non-root user, read-only storage, a temporary filesystem and a loopback port.

~~~sh
docker compose up -d --build --wait
docker compose down
~~~

### API

~~~sh
BASE=http://127.0.0.1:8764
curl -fsS "$BASE/readyz"
curl -fsS "$BASE/api/v1/predict" -H "Content-Type: image/jpeg" --data-binary @app/static/examples/e62.jpg
curl -fsS "$BASE/api/v1/batch" -F images=@app/static/examples/e1.jpg -F images=@app/static/examples/e44.jpg
~~~

| Endpoint | Contract |
|---|---|
| POST /api/v1/predict | Raw JPEG, PNG or WebP. Returns five ordered matches with id, lat, lon and similarity, plus model and processing time |
| POST /api/v1/batch | Repeat the multipart images field 1–8 times. Returns ordered results with index and status. Check each item for decode errors |
| GET /healthz and /readyz | Process liveness and loaded gallery status |
| GET /api/v1/metrics and /openapi.json | Process counters, in-flight count and API schema |

The service accepts up to 12 MiB of image content per request and 24 MP per still. It uses two CPU workers, six admitted requests and a per-process 60 request/minute limit per client. Errors include 413 for size, 415 for MIME type, 422 for an unreadable single photo, 429 for rate limiting and 503 when the queue fills. The last two include Retry-After. No permanent upload storage. Multipart processing may use temporary files. Request logs include ID, status and elapsed time.

### Validation and limitations

The primary metric averages great-circle error within each stop, then weights all 15 stops equally. All 119 validation photos come from one provider and were used during development. These figures cannot establish performance on independent data.

| Path | Mean per stop | Mean per photo | Median per photo | P90 per photo |
|---|---:|---:|---:|---:|
| Chrome, local copy of public app | 38.82 m | 44.76 m | 23.22 m | 115.78 m |
| FastAPI inference engine | 39.36 m | 44.68 m | 23.83 m | 112.76 m |

105 of 119 coordinates agree within 10 cm across these runtimes. The largest difference was 137.20 m. Decoder and numerical differences can change nearest-neighbor rankings. The largest browser error was 271.50 m. A match is always returned even for an unrelated photo. Similarity is not a calibrated probability. Use only for campus exploration.

The [Python export comparison](results/v4/validation.json) uses prepared pixels and original gallery coordinates. INT8 scored 39.34 m per stop, FP32 and PyTorch 39.50 m, weighted INT8 5-NN 42.38 m and a trained MLP 47.00 m. INT8 retained the original top match for 107/119 queries. Export reduced the encoder file size from 88.25 MB to 23.28 MB. PyTorch was faster on this CPU. The earlier PyTorch study reported 43.13 m across 20 held-out stops. That score belongs to v3 alone.

A [short loopback benchmark](results/v4/load.json) recorded 24 successful requests at concurrency four, 9.21 successes/s and 516 ms p95. With 12 concurrent requests, six succeeded and six received 503. This measures one local process and three small JPEGs. Before exposing a server, add an authenticated edge, shared limits, TLS, resource monitoring and sustained load tests.

## Verification and static release

~~~sh
python -m unittest tests.test_api tests.test_static -v
python -m playwright install chromium webkit
python e2e.py --chromium
python static_release.py dist
python e2e.py --chromium --static --url https://pennlens-campus.chalky-clove-9205.chatgpt.site
~~~

Start a fresh local API before running python load_test.py to avoid carrying over rate limits. The [workflow](.github/workflows/ci.yml) is configured to test the container and retain the static build and browser results for three days. Deploy only the contents of a fresh dist directory over HTTPS. Publishing to the existing demo is a separate step. [Public browser evidence](results/v4/public-browser.json) covers Chrome and Playwright WebKit, including narrow viewport checks. [GitHub Actions run](https://github.com/yudakuang01-commits/PennLens/actions/runs/52231663102) verified the API in Docker, Chromium and WebKit on Ubuntu 24.04.

The [credits](app/static/credits.html) identify the three CC BY 4.0 collections, modified example photos, ODbL map, Apache-licensed encoder and decoder, and ONNX Runtime Web. Retain those notices when distributing the demo.
