FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY requirements-api.txt .
RUN python -m pip install --only-binary=:all: --no-cache-dir -r requirements-api.txt
COPY app ./app
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=25s --timeout=4s --start-period=20s --retries=3 CMD ["python","-c","import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/readyz',timeout=3)"]
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--no-access-log","--no-proxy-headers","--limit-concurrency","32","--timeout-keep-alive","5"]
