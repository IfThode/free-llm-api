const configuredApiOrigin = process.env.FREELLM_API_ORIGIN?.trim()

if (!configuredApiOrigin) {
  throw new Error(
    'Set FREELLM_API_ORIGIN in the Vercel project settings to the deployed API origin, for example https://freellm-api.example.onrender.com.',
  )
}

const parsedApiOrigin = new URL(configuredApiOrigin)
if (parsedApiOrigin.pathname !== '/' || parsedApiOrigin.search || parsedApiOrigin.hash) {
  throw new Error('FREELLM_API_ORIGIN must be an origin only, without /api, /v1, or another path.')
}
if (parsedApiOrigin.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsedApiOrigin.hostname)) {
  throw new Error('FREELLM_API_ORIGIN must use HTTPS for a deployed API.')
}
if (parsedApiOrigin.username || parsedApiOrigin.password) {
  throw new Error('FREELLM_API_ORIGIN must not contain credentials.')
}

const apiOrigin = parsedApiOrigin.origin

export const config = {
  buildCommand: 'npm run build -w client',
  outputDirectory: 'client/dist',
  rewrites: [
    { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
    { source: '/v1/:path*', destination: `${apiOrigin}/v1/:path*` },
    { source: '/(.*)', destination: '/index.html' },
  ],
}
