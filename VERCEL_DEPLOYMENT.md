# Deploy the frontend to Vercel

The frontend is a Vite single-page app. Vercel serves the built client from `client/dist`; the API remains a separate service, such as the Render backend described in [RENDER_INTEGRATION.md](./RENDER_INTEGRATION.md).

## Vercel project settings

Import this repository into Vercel and keep the **Root Directory** at the repository root. The root workspace lockfile and shared packages are needed to build the client. `vercel.mjs` configures the client-only build and the `client/dist` output directory.

Add this environment variable to the Vercel project's Production and Preview environments:

| Name | Value |
| --- | --- |
| `FREELLM_API_ORIGIN` | The deployed API's origin only, e.g. `https://freellm-api-<your-suffix>.onrender.com`. Do not include `/api` or `/v1`. |

Deploy after saving the variable. Vercel applies environment changes to new deployments, so redeploy after changing the API origin.

The rewrite rules proxy `/api/*` and `/v1/*` to that origin, preserving the browser's same-origin requests. The final rewrite sends frontend routes such as `/playground` back to the SPA entry point so direct visits and refreshes work.

## Backend requirements

- Keep the API service deployed and reachable over HTTPS. The frontend deployment does not host the API or its database.
- Keep the backend's persistent database disk and secrets configured as described in [RENDER_INTEGRATION.md](./RENDER_INTEGRATION.md).
- The dashboard API key and login credentials stay on the backend; do not add them as `VITE_*` variables in Vercel.
