#!/bin/zsh
set -e
cd "${0:A:h}"
py="$PWD/.venv/bin/python"
if [[ ! -x "$py" ]]; then
  python3 -m venv .venv
fi
if ! cmp -s requirements-api.txt .venv/pennlens-installed.txt || ! "$py" -c 'import onnxruntime, fastapi, uvicorn, PIL, multipart' 2>/dev/null; then
  "$py" -m pip install --only-binary=:all: -r requirements-api.txt
  cp requirements-api.txt .venv/pennlens-installed.txt
fi
echo 'Open http://127.0.0.1:8764 when the server is ready. Press Control+C to stop.'
exec "$py" -m uvicorn app.main:app --host 127.0.0.1 --port 8764 --no-access-log --no-proxy-headers
