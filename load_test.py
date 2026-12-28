"""Short regression, loopback only. Run with a fresh server."""

import asyncio, json, time
from pathlib import Path
import httpx, numpy as np


async def bench():
    sample = [p.read_bytes() for p in sorted(Path("app/static/examples").glob("*.jpg"))]
    async with httpx.AsyncClient(
        base_url="http://127.0.0.1:8764", trust_env=False, timeout=30
    ) as c:

        async def submit(i):
            t = time.perf_counter()
            response = await c.post(
                "/api/v1/predict", content=sample[i % 3], headers={"Content-Type": "image/jpeg"}
            )
            if response.status_code == 200:
                assert len(response.json()["matches"]) == 5
            return response.status_code, (time.perf_counter() - t) * 1000

        assert (await submit(0))[0] == 200
        result = []
        for concurrency, count in [(1, 15), (4, 24), (12, 12)]:
            stats = []
            start = time.perf_counter()
            for i in range(0, count, concurrency):
                stats += await asyncio.gather(*(submit(j) for j in range(i, i + concurrency)))
            took = time.perf_counter() - start
            ok = [ms for status, ms in stats if status == 200]
            result.append(
                dict(
                    concurrency=concurrency,
                    requests=count,
                    status={
                        str(k): sum(1 for s, _ in stats if s == k)
                        for k in sorted(set(s for s, _ in stats))
                    },
                    elapsed_s=took,
                    successful_rps=len(ok) / took,
                    median_ms=float(np.median(ok)),
                    p95_ms=float(np.percentile(ok, 95)),
                )
            )
            assert len(ok) == count if concurrency <= 4 else all(k in (200, 503) for k, _ in stats)
        print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    asyncio.run(bench())
