# One image: the API and the built app.
FROM node:24-slim AS app
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

FROM python:3.13-slim AS deps
COPY --from=ghcr.io/astral-sh/uv:0.11.19 /uv /bin/uv
ENV UV_PROJECT_ENVIRONMENT=/app/.venv UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /src
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev

FROM python:3.13-slim
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    QUITS_DATA_DIR=/data QUITS_STATIC_ROOT=/app/static QUITS_FRONTEND_DIR=/app/frontend
WORKDIR /app/backend
COPY --from=deps /app/.venv /app/.venv
COPY --from=app /src/dist /app/frontend
COPY backend ./
RUN QUITS_BUILD=1 python manage.py collectstatic --noinput -v0 && mkdir /data && chown 10001:10001 /data
USER 10001:10001
VOLUME /data
EXPOSE 8000
# SQLite has one writer, so there is one process, and it can bring its own database up to date.
CMD ["sh", "-c", "python manage.py migrate --noinput -v1 && exec uvicorn config.asgi:application --host 0.0.0.0 --port 8000 --no-access-log"]
