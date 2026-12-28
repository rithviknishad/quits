# Run everything inside `nix develop path:./nix`, or with uv and Node 24 installed.

set dotenv-load

# Install what both halves need
setup:
    cd backend && uv sync
    cd frontend && npm ci

# The API on :8000, reading bills with Claude if ANTHROPIC_API_KEY is set
api:
    cd backend && export QUITS_DEBUG=1 && .venv/bin/python manage.py migrate -v0 && .venv/bin/uvicorn config.asgi:application --reload --port 8000

# The app on http://localhost:5173
app:
    cd frontend && npm run dev

# Your account for development. Open the link it prints.
owner name="me":
    cd backend && QUITS_DEBUG=1 .venv/bin/python manage.py migrate -v0 && QUITS_DEBUG=1 .venv/bin/python manage.py create_owner {{name}}

# The frontend's types, from the API itself
types:
    cd backend && QUITS_DEBUG=1 .venv/bin/python manage.py export_openapi_schema --api quits.api.api --indent 1 > ../frontend/openapi.json
    cd frontend && npm run types

# Everything CI checks
check:
    # CI uses the locked ruff, which can be newer than the dev shell's. NixOS can't run the wheel's binary.
    cd backend && (uv run --frozen ruff --version >/dev/null 2>&1 && uv run --frozen ruff check . || ruff check .)
    cd backend && (uv run --frozen ruff --version >/dev/null 2>&1 && uv run --frozen ruff format --check . || ruff format --check .)
    cd backend && QUITS_DEBUG=1 .venv/bin/python manage.py makemigrations --check --dry-run
    cd backend && .venv/bin/python -m pytest -q
    cd frontend && npm run build && npm test

# The whole app in a browser, against the real API with a scripted reader
e2e:
    cd frontend && npm run e2e
