.PHONY: install test test-api test-web lint fmt dev

install:
	uv sync
	npm --prefix web ci

# Uma depois da outra: em paralelo, a carga estoura a espera de 1 s dos testes de tela.
test: test-api test-web

test-api:
	uv run pytest

test-web:
	npm --prefix web test -- --run

lint:
	uv run ruff check
	uv run ruff format --check
	uv run mypy
	npm --prefix web run typecheck

fmt:
	uv run ruff format
	uv run ruff check --fix

dev:
	@echo "API em :8000, front em :5173"
	(trap 'kill 0' INT; uv run uvicorn hachibu.app:from_env --factory --reload --port 8000 & \
	  npm --prefix web run dev & wait)
