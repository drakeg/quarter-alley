// Quarter Alley's whole API: the starter's accounts and data access (server/api.js) plus the
// token shop. api/index.js (Vercel) and server/index.js (Node) both use createApp().
import config from '../server.config.js'
import { createApi } from './api.js'
import { ApiError } from './error.js'
import { checkout, shopInfo, webhook } from './shop.js'

const routeOf = (request) => {
  const url = new URL(request.url)
  return (url.searchParams.get('__route') ?? url.pathname.replace(/^\/api\/?/, '')).replace(/\/+$/, '')
}

export function createApp() {
  const base = createApi(config)
  return async function handle(request, info) {
    const route = routeOf(request)
    if (route === 'stripe-webhook') return webhook(request)
    if (route !== 'shop' && route !== 'checkout') return base(request, info)

    // The starter checks method, origin and cookie, and says who is asking.
    const session = await base(new Request(new URL('/api/auth/session', request.url), { method: request.method, headers: request.headers, ...(request.method === 'POST' && { body: '{}' }) }), info)
    if (!session.ok) return session
    const send = (status, data) => new Response(JSON.stringify(data), { status, headers: session.headers })
    try {
      const { user } = (await session.json()).data
      if (route === 'shop') return send(200, { data: shopInfo() })
      if (!user) throw new ApiError(401, 'signed_out', 'Sign in again.')
      const text = await request.text()
      if (text.length > 10_000) throw new ApiError(413, 'too_big', 'Request too large.')
      let body
      try { body = JSON.parse(text || '{}') } catch { throw new ApiError(400, 'bad_json', 'Bad JSON.') }
      return send(200, { data: await checkout(user, body ?? {}, request) })
    } catch (e) {
      if (e instanceof ApiError) return send(e.status, { error: { code: e.code, message: e.message } })
      console.error(`api ${route} failed:`, e.message)
      return send(500, { error: { code: 'server', message: 'Something went wrong on the server.' } })
    }
  }
}
