# Render API integration findings

## Confirmed findings and corrections

| Location | Finding and effect | Correction |
| --- | --- | --- |
| `server/src/lib/config.ts` (`loadConfig`) | The default listener was `::`. Render's public web-service ingress is IPv4-only, so relying on an IPv6 wildcard can leave the service unreachable even though the process starts. | On Render (`RENDER` is present), default to `0.0.0.0`; an explicit `HOST` still overrides it. Implemented. |
| `server/src/app.ts` after `statusRouter` | Unmatched `/v1`, `/api`, and related paths fell through to Express's default HTML 404; some non-API misses can instead reach the dashboard SPA. A caller expecting JSON then fails while parsing the error or mistakes it for an upstream problem. | Return a JSON `404` with `type: not_found_error` and `code: route_not_found` for unknown API paths. Implemented. |
| `server/src/routes/proxy.ts` (`extractApiToken` / `requireInferenceAuth`), `server/src/lib/system-prompt.ts`, `server/src/db/index.ts` (`getUnifiedApiKey`), `server/src/index.ts` | This project has no `RELAY_TOKEN` setting. `/v1` accepts the unified API key as `Authorization: Bearer <key>` (also `x-api-key`); an unrelated `RELAY_TOKEN` value is ignored and produces `401 Invalid API key`. | Set `UNIFIED_API_KEY` (or its supported alias `FREEAPI_UNIFIED_KEY`) on the API service and send that same value from the website backend as a Bearer token. Alternatively, use the key shown in the API dashboard's Keys page. |
| `server/src/app.ts` CORS setup and `server/src/lib/config.ts` (`DASHBOARD_ORIGINS`) | Browser requests from origins outside the local defaults receive no CORS permission unless explicitly allowed. This blocks browser JavaScript at the browser boundary; it does not block server-to-server requests. | For direct browser calls, add the exact website origin (scheme + host + optional port, no path) to `DASHBOARD_ORIGINS`. Prefer calling from the website backend so the API secret stays private and CORS is not involved. |

## Potential deployment issues (not verified against the live services)

- The project has no source for the separate website and no Render service configuration or credentials were provided. Its current variable names, base URL, request code, and live failure therefore cannot be confirmed from this repository.
- The API stores configuration, provider keys, and its default SQLite database under `server/data/freeapi.db`. Render filesystems are ephemeral unless a persistent disk is attached. Without persistence, restarts/redeploys can lose the configured providers and unified key. Attach a disk at `/app/server/data` (Docker deployment), or set `FREEAPI_DB_PATH` inside the mounted directory. The Render free plan does not support persistent disks.
- Successful inference depends on at least one usable provider key and an enabled model configured in the API dashboard (or by the project's declarative config feature). `model: "auto"` selects from what is actually available; it does not guarantee a provider is configured.
- `DASHBOARD_ORIGINS` is only needed for browser-to-API calls. A backend service calling the API does not need CORS configuration.

## Not found in this project

There is no `RELAY_TOKEN` implementation, standalone relay endpoint, or code for the other Render website. The supported OpenAI-compatible chat endpoint is `POST /v1/chat/completions`; the base URL ends in `/v1`. The API also exposes `GET /api/ping` for liveness and `GET /v1/models` for model discovery. See [RENDER_INTEGRATION.md](RENDER_INTEGRATION.md) for the deployment and request examples.
