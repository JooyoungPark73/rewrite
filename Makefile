# rewrite — start and stop the app without remembering the commands.
#
#   make setup                 install backend (uv) and frontend (npm) dependencies, build the UI
#   make start [REPO=~/paper]  start a server for the paper (127.0.0.1:8765, or the next free
#                              port when another paper already runs) and open the browser
#   make stop [REPO=|PORT=]    stop that paper's server; with neither, every server
#   make restart [REPO=|PORT=] stop + start again (same paper, same port)
#   make status                the running servers and the paper each has open
#   make open [REPO=|PORT=]    open a server's page in the default browser
#   make logs [REPO=|PORT=]    follow a server's log
#   make init REPO=~/paper     create .rewrite/ in a paper repo (idempotent)
#   make dev REPO=~/paper      development: backend with --reload on :8000 + Vite on :5173
#   make test                  backend pytest + ruff, frontend typecheck + lint + build + e2e
#
# REPO is the paper repo to open (default: $REWRITE_REPO). Without either, `make start` shows a
# Finder folder picker on macOS (Cancel = choose the repo in the UI, which can browse folders
# too). `rewrite init` (idempotent: it only adds missing files, never overwrites) runs on the
# repo before serving, so a repo initialised by an older version gets new prompt files.
# One server = one open paper; to work on two papers at once, `make start REPO=...` each: the
# second gets port 8766 and its own browser tab. Starting a paper that is already open just
# opens its page. PORT= picks the port yourself. The logic is in scripts/server.sh; pids and
# logs live under .run/ in this repo (gitignored), never in a global path.

SHELL := /bin/bash
.DEFAULT_GOAL := help

# Empty PORT = the first free port from 8765 (start) or "the server with REPO open / every
# server" (stop, restart, open, logs).
PORT ?=
REPO ?= $(REWRITE_REPO)
# A leading ~ is not expanded inside make (and a command-line REPO= cannot be reassigned), so expand it into REPO_DIR.
REPO_DIR := $(patsubst ~%,$(HOME)%,$(REPO))
RUN  := .run
SERVER := scripts/server.sh
# stop / open / logs pick a server by REPO only when REPO was given (command line
# or environment), not when it defaulted to $REWRITE_REPO: plain `make stop` stops every server.
PICK_REPO := $(if $(filter file,$(origin REPO)),,$(REPO_DIR))

.PHONY: help setup build start stop restart status open logs init dev dev-backend dev-frontend test test-backend test-frontend clean

help:
	@sed -n '2,22p' $(MAKEFILE_LIST) | sed 's/^# \{0,1\}//'

setup:
	cd backend && uv sync
	cd frontend && npm install
	$(MAKE) build

build:
	cd frontend && npm run build

init:
	@test -n "$(REPO)" || { echo "usage: make init REPO=<paper repo>"; exit 2; }
	cd backend && uv run rewrite init "$(REPO_DIR)"

start:
	@$(SERVER) start "$(REPO_DIR)" "$(PORT)"

stop:
	@$(SERVER) stop "$(PICK_REPO)" "$(PORT)"

restart:
	@$(SERVER) restart "$(REPO_DIR)" "$(PORT)"

status:
	@$(SERVER) status

open:
	@$(SERVER) open "$(PICK_REPO)" "$(PORT)"

logs:
	@$(SERVER) logs "$(PICK_REPO)" "$(PORT)"

# Development: backend with auto-reload on :8000, Vite dev server on :5173 proxying /api and /ws.
dev:
	@trap 'kill 0' INT TERM EXIT; \
	  ( cd backend && REWRITE_REPO="$(REPO_DIR)" uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 ) & \
	  ( cd frontend && npm run dev ) & \
	  wait

dev-backend:
	cd backend && REWRITE_REPO="$(REPO_DIR)" uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

dev-frontend:
	cd frontend && npm run dev

test: test-backend test-frontend

test-backend:
	cd backend && uv run pytest -q && uv run ruff check .

test-frontend:
	cd frontend && npm run typecheck && npm run lint && npm run build && npm run e2e

clean: stop
	rm -rf $(RUN) frontend/dist

$(RUN):
	mkdir -p $(RUN)
