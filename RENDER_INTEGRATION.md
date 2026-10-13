# Connect a Render website to FreeLLMAPI

The API's verified OpenAI-compatible base path is `/v1`; chat completions use `POST /v1/chat/completions`. The service checks `Authorization: Bearer <unified API key>`. It does not implement `RELAY_TOKEN`.

## 1. Deploy the API service

Create a **Web Service** from this repository and choose the repository's `Dockerfile` at the root. Keep it as its own service. The Dockerfile builds the workspaces and starts `server/dist/index.js`.

Set these API service values in Render's **Environment** page:

| Name | Required? | Value |
| --- | --- | --- |
| `ENCRYPTION_KEY` | Yes in production | A private 64-character hex string (32 random bytes). Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep it stable: changing it prevents decryption of saved provider credentials. |
| `UNIFIED_API_KEY` | Optional for the service; required as the website's credential | A private random token. Example format: 64 hex characters generated with the same command above. The API also supports the alias `FREEAPI_UNIFIED_KEY`. If neither is set, use the unified key shown on the API dashboard's Keys page. |
| `HOST` | Optional; recommended on Render | `0.0.0.0`. The code now selects this by default on Render, but setting it explicitly makes the bind address unambiguous. |
| `PORT` | Set on Render | `10000` (Render's default expected web-service port). The server reads `PORT`; do not hard-code a different port in the start command. |
| `FREEAPI_DB_PATH` | Optional | Only set this when you want a custom SQLite file path. It must be inside the persistent disk mount. The default DB is `/app/server/data/freeapi.db`. |
| `DASHBOARD_ORIGINS` | Optional, browser calls only | Comma-separated exact origins, e.g. `https://my-site.example`. No trailing path. Not needed for backend-to-backend calls. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional | Seed the first dashboard account when the DB has no users. Password is a secret. The code also accepts `DASHBOARD_EMAIL` / `DASHBOARD_PASSWORD` and `FREEAPI_ADMIN_EMAIL` / `FREEAPI_ADMIN_PASSWORD`. |

`ENCRYPTION_KEY` and `UNIFIED_API_KEY` are separate secrets with different purposes. If `UNIFIED_API_KEY` is set, copy its exact value to the website's API credential setting. If the API key comes from the dashboard, copy that value instead; do not invent or send a `RELAY_TOKEN`.

Attach a Render persistent disk mounted at **`/app/server/data`** so SQLite state, provider keys, and settings survive restarts and deploys. Render's free plan does not provide persistent disks. After deployment, set the Render HTTP health check path to `/api/ping`; it returns JSON without authentication.

After deployment, copy the service's public HTTPS URL from its Render page, for example `https://freellm-api-<your-suffix>.onrender.com`. Do not include `/v1` in the value below if your code appends `/v1` itself; the example here stores the full API base path.

## 2. Configure the separate website service

This repository contains no source for the other website, so it cannot reveal that site's existing variable names. To use the backend example below, add these two names to that website's Render environment:

| Name used by the example below | Value |
| --- | --- |
| `FREELLM_API_BASE_URL` | The API service's public URL plus `/v1`, e.g. `https://freellm-api-<your-suffix>.onrender.com/v1`. Supply the actual service URL. |
| `FREELLM_API_KEY` | The exact secret used by the API as `UNIFIED_API_KEY`, or the unified key copied from the API dashboard. Must match. |

These are names introduced by this guide's sample code, not pre-existing variables in the absent website repository. If its code already reads different names, use those names in Render or adjust the code. Keep both values server-side; do not prefix them with `NEXT_PUBLIC_`, `VITE_`, or another browser-exposure prefix. Save and redeploy/restart the website after changing them.

## 3. Call the API from the website backend

Example for a Node.js website using Express:

```js
app.post('/api/assistant', async (req, res) => {
  const base = process.env.FREELLM_API_BASE_URL;
  const key = process.env.FREELLM_API_KEY;
  if (!base || !key) {
    return res.status(500).json({ error: 'FreeLLM API is not configured' });
  }

  try {
    const upstream = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify({
        model: 'auto',
        messages: req.body.messages,
      }),
    });

    const payload = await upstream.json();
    return res.status(upstream.status).json(payload);
  } catch {
    return res.status(502).json({ error: 'FreeLLM API could not be reached' });
  }
});
```

The request uses `POST`, `application/json`, and a chat-completions body with `model` plus `messages`. `model: "auto"` uses the API's enabled routing chain. You can pass a concrete ID returned by `GET /v1/models?execution_status=ready` instead. Inference still requires a usable provider key configured in the FreeLLMAPI dashboard.

## 4. Verify the deployment

Run from PowerShell after substituting the actual URL and key. Avoid putting a real key into shell history on a shared machine.

```powershell
$api = 'https://<your-api-service>.onrender.com'
$key = '<same secret as API UNIFIED_API_KEY>'

# Liveness: expect HTTP 200 and {"status":"ok", ...}.
curl.exe -i "$api/api/ping"

# Unknown route: expect HTTP 404 and JSON with code route_not_found.
curl.exe -i "$api/v1/not-a-real-endpoint"

# Authentication check: expect HTTP 401 JSON.
curl.exe -i "$api/v1/models"

# Authenticated model discovery: expect HTTP 200 JSON.
curl.exe -i "$api/v1/models?execution_status=ready" `
  -H "Authorization: Bearer $key"

# Inference smoke test: expect HTTP 200 JSON if a provider key/model is ready.
curl.exe -i "$api/v1/chat/completions" `
  -H "Authorization: Bearer $key" `
  -H 'Content-Type: application/json' `
  -d '{"model":"auto","messages":[{"role":"user","content":"Reply with OK"}]}'
```

Interpret failures by layer: no connection/Render 502 usually points to service health or URL/port binding; HTML 404 means the URL/path did not reach an API route (the app now JSON-answers unknown API paths); JSON 401 means the bearer key does not match; JSON 429 means the per-IP/API limit or provider quota; JSON 503/502 means no usable provider route or upstream failure. Check the API service's Render logs and `/v1/models?execution_status=ready` before changing the website request.

## Evidence and limits

Local source confirms the paths, auth header, CORS allowlist, health route, database location, and body schema. No live Render service URL, credentials, or separate website source were present, so live deployment and the website's existing environment names could not be verified here. Render requires a web service to listen on `0.0.0.0` and `PORT`, and its default filesystem is ephemeral; see [Render Web Services](https://render.com/docs/web-services), [Render Disks](https://render.com/docs/disks), and [Render environment variables](https://render.com/docs/configure-environment-variables).
