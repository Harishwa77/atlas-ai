# Deployment notes (ATLAS v0.6.0)

## Local Docker
```powershell
docker compose up --build
```
Backend: `http://localhost:8000` (includes Tesseract OCR + pytesseract), frontend: `http://localhost:3000`.

## Public hackathon demo (Cloudflare Quick Tunnel)
The live evaluation URL is a Cloudflare Quick Tunnel pointing at the local production Next.js server. It requires no account and forwards HTTPS traffic to `127.0.0.1:3005`.

1. Start backend:
   ```powershell
   python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload
   ```
2. Build & start frontend with same-origin API proxy:
   ```powershell
   cd frontend
   $env:NEXT_PUBLIC_ATLAS_API = ""
   $env:ATLAS_BACKEND_ORIGIN = "http://127.0.0.1:8000"
   npm run build
   $env:ATLAS_BACKEND_ORIGIN = "http://127.0.0.1:8000"
   npx next start -H 127.0.0.1 -p 3005
   ```
   `next.config.ts` rewrites `/api/:path*`, `/agent-manifest.json`, and `/.well-known/:path*` to `ATLAS_BACKEND_ORIGIN`, so browsers never call `127.0.0.1:8000` directly.
3. Start tunnel:
   ```powershell
   cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3005
   ```
   Copy the printed `https://<name>.trycloudflare.com` URL.

Current recorded live URL: https://school-measurements-ins-advertisement.trycloudflare.com

> Quick Tunnel URLs are ephemeral. If the tunnel restarts, update the URL in `README.md` and `docs/walkthrough/README.md`.

## Optional production hardening
- `ATLAS_API_TOKEN`: set a strong token; clients pass `x-api-key: <token>`. Health, capabilities, discovery surfaces and `/api/v1/shares/{id}` remain public for judges/agents.
- `ATLAS_DATABASE_URL`: PostgreSQL DSN (e.g. `postgresql+psycopg://user:pass@host:5432/atlas`). `storage.py` creates `atlas_state` automatically and falls back to `data/atlas_state.json` if unavailable.
- `ATLAS_LLM_BASE_URL` / `ATLAS_LLM_API_KEY` / `ATLAS_LLM_MODEL`: OpenAI-compatible endpoint for structured extraction/comparison. Unverifiable LLM quotes and numeric values are discarded.
- `GROQ_API_KEY` / `GROQ_MODEL`: Groq-backed chatbot. The default model is `openai/gpt-oss-20b`, which supports Groq browser search.

## Agent interoperability
- `GET /.well-known/agent-card.json` — A2A-style agent card (uses forwarded host/proto behind proxy).
- `GET /agent-manifest.json` — full endpoint/capability manifest.
- `POST /api/v1/agent/invoke` — tasks: `status`, `summarize`, `analyze`, `literature-check`, `evidence`, `draft`.

## Verification
```powershell
python backend/tests/smoke_v06.py
Invoke-RestMethod https://<tunnel>/api/v1/health
Invoke-RestMethod https://<tunnel>/.well-known/agent-card.json
```
