# Open Agentic Web integration

This first implementation exposes MVP 0.3-compatible discovery surfaces:

- `/.well-known/agent-card.json`
- `agent-manifest.json`
- browser action bridge paths
- public network manifests

The manifests are real static discovery surfaces for the three independently deployable websites. External discovery and communication are mediated at the bridge layer; internal LangGraph orchestration is not conflated with external interoperability.

## ATLAS v0.6.0 server-side discovery
The main ATLAS backend also exposes live A2A-style discovery and invocation surfaces:
- `/.well-known/agent-card.json` (host/proto aware behind proxy)
- `/agent-manifest.json`
- `POST /api/v1/agent/invoke` (tasks: `status`, `summarize`, `analyze`, `literature-check`, `evidence`, `draft`)

When a repository is analyzed without uploaded papers, ATLAS derives a search query from its README and detected code signals, then checks OpenAlex open-access works, arXiv, Crossref metadata, and GDELT news from the last 30 days. The result includes a cautious project assessment and publication guidance; candidate contributions are not treated as verified novelty.

See `docs/deployment.md` for the public demo URL and same-origin proxy setup.
