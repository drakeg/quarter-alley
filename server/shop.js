// Token shop: opens Stripe Checkout, and adds or takes back tokens when Stripe says so.
// Closed until STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are both set.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { ensureReady, getPool } from './db.js'
import { ApiError } from './error.js'
import { siteUrl } from './mail.js'

// Prices live here, on the server, so a player can't change what they pay.
const PACKS = [
  { id: 'pocket', name: 'Pocketful of Tokens', tokens: 60, cents: 199, tag: null },
  { id: 'roll', name: 'Roll of Tokens', tokens: 200, cents: 499, tag: 'Most popular' },
  { id: 'bucket', name: 'Bucket of Tokens', tokens: 500, cents: 999, tag: 'Best value' },
]
const ready = () => Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET)
export const shopInfo = () => ({ ready: ready(), packs: PACKS })

export async function checkout(user, body, request) {
  if (!ready()) throw new ApiError(503, 'shop_closed', 'The token shop is not open yet.')
  const pack = PACKS.find((p) => p.id === body.pack)
  if (!pack) throw new ApiError(400, 'no_such_pack', 'No such pack.')
  // Players come back to the page they left, which has to be on this site.
  const here = [new URL(request.url).host, siteUrl() && new URL(siteUrl()).host]
  if (!URL.canParse(body.return_url) || !/^https?:$/.test(new URL(body.return_url).protocol) || !here.includes(new URL(body.return_url).host)) {
    throw new ApiError(400, 'bad_return_url', 'Bad return address.')
  }
  const back = (v) => { const u = new URL(body.return_url); u.hash = ''; u.searchParams.set('shop', v); return u.toString() }

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(pack.cents),
      'line_items[0][price_data][product_data][name]': `${pack.name} (${pack.tokens} tokens)`,
      'line_items[0][price_data][product_data][description]': 'Tokens for the Quarter Alley arcade. 1 token = 1 game.',
      client_reference_id: user.id,
      'metadata[user_id]': user.id,
      'metadata[pack]': pack.id,
      'metadata[tokens]': String(pack.tokens),
      'payment_intent_data[metadata][user_id]': user.id,
      'payment_intent_data[metadata][pack]': pack.id,
      customer_email: user.email,
      success_url: back('success'),
      cancel_url: back('cancel'),
    }),
  })
  const s = await res.json().catch(() => ({}))
  if (!res.ok || !s.url) {
    console.error('stripe checkout error', res.status, s.error?.message)
    throw new ApiError(502, 'checkout_failed', 'Checkout could not be opened. Try again in a moment.')
  }
  return { url: s.url }
}

export function verifySignature(raw, header, secret, now = Date.now()) {
  const parts = String(header || '').split(',').map((p) => p.split('='))
  const t = parts.find(([k]) => k === 't')?.[1]
  if (!t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return false // replay guard: 5 minutes
  const want = createHmac('sha256', secret).update(`${t}.${raw}`).digest()
  return parts.some(([k, v]) => {
    const got = k === 'v1' ? Buffer.from(v || '', 'hex') : Buffer.alloc(0)
    return got.length === want.length && timingSafeEqual(got, want)
  })
}

// Point a Stripe webhook at /api/stripe-webhook for: checkout.session.completed,
// checkout.session.async_payment_succeeded, charge.refunded, charge.dispute.created.
export async function webhook(request) {
  const say = (status, text) => new Response(text, { status })
  if (request.method !== 'POST') return say(405, 'method not allowed')
  if (!ready()) return say(503, 'shop not set up')
  const raw = await request.text()
  if (!verifySignature(raw, request.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET)) return say(400, 'bad signature')

  // Any failure from here on answers 500, so Stripe tries again; the ledger stops double credits.
  try {
    await ensureReady()
    const { type, data: { object: o } } = JSON.parse(raw)

    // Refunds and disputes take back tokens in proportion to the money returned.
    if (type === 'charge.refunded' || type === 'charge.dispute.created') {
      const cents = type === 'charge.refunded' ? o.amount_refunded : o.amount
      if (!o.payment_intent || !cents) return say(200, 'nothing to take back')
      await getPool().query('select public.refund_purchase(p_payment_intent => $1, p_refunded_cents => $2)', [o.payment_intent, cents])
      return say(200, 'ok')
    }
    if (type !== 'checkout.session.completed' && type !== 'checkout.session.async_payment_succeeded') return say(200, 'ignored')
    if (o.payment_status !== 'paid') return say(200, 'not paid yet') // async methods finish later

    const user = o.client_reference_id || o.metadata?.user_id
    const pack = PACKS.find((p) => p.id === o.metadata?.pack)
    const known = user && (await getPool().query('select 1 from app_auth.users where id::text = $1', [user])).rowCount
    if (!known || !pack) {
      console.error('webhook: unknown player or pack', o.id, o.metadata?.pack)
      return say(200, 'missing data') // retrying can't fix this
    }
    await getPool().query(`select public.credit_purchase(p_user => $1, p_session => $2, p_pack => $3, p_tokens => $4,
      p_amount => $5, p_currency => $6, p_payment_intent => $7)`, [user, o.id, pack.id, pack.tokens, o.amount_total ?? 0, o.currency || 'usd', o.payment_intent || null])
    return say(200, 'ok')
  } catch (e) {
    console.error('webhook failed:', e.message)
    return say(500, 'failed')
  }
}
