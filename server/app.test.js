// End to end against a real database. Needs TEST_DATABASE_URL, a disposable one: it gets wiped.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, test } from 'node:test'
import pg from 'pg'
import { createApp } from './app.js'
import { closePool } from './db.js'
import { verifySignature } from './shop.js'

const URL_ = process.env.TEST_DATABASE_URL
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set'
process.env.DATABASE_URL = URL_
for (const k of ['SMTP_URL', 'APP_URL', 'VERCEL_ENV', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) delete process.env[k]
const admin = new pg.Pool({ connectionString: URL_, max: 1 })
const sql = async (q, p) => (await admin.query(q, p)).rows
const handle = createApp()
const PW = 'correct horse'

const realFetch = globalThis.fetch
let stripe = null
globalThis.fetch = async (url, init) => { stripe = { url: String(url), body: init.body }; return Response.json({ url: 'https://checkout.stripe.example/x' }) }
after(async () => { globalThis.fetch = realFetch; await closePool(); await admin.end() })

function browser() {
  let cookie = ''
  return async (route, body = {}) => {
    const res = await handle(new Request(`http://arcade.test/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) }), { ip: '10.0.0.1' })
    const set = res.headers.getSetCookie()[0]
    if (set) cookie = set.split(';')[0]
    return { status: res.status, ...(await res.json()) }
  }
}
const sign = (raw, secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`
const notify = async (type, object, secret = 'whsec_t') => {
  const raw = JSON.stringify({ type, data: { object } })
  return (await handle(new Request('http://arcade.test/api/stripe-webhook', { method: 'POST', headers: { 'stripe-signature': sign(raw, secret) }, body: raw }))).status
}
const wallet = async (who) => (await who('rpc/get_wallet_details')).data[0]

test('accounts, tokens, scores and the shop', { skip }, async () => {
  await sql('drop schema if exists app_auth cascade; drop schema if exists auth cascade; drop schema public cascade; create schema public')
  const boss = browser(), amy = browser(), guest = browser()
  assert.equal((await guest('rpc/admin_exists')).data, false)
  await boss('auth/signup', { email: 'boss@example.com', password: PW, setup: true, meta: { name: 'Greg' } })
  assert.equal((await wallet(boss)).is_admin, true)
  assert.equal((await guest('auth/signup', { email: 'late@example.com', password: PW, setup: true })).error.code, 'setup_done')
  const a = await amy('auth/signup', { email: 'amy.private@example.com', password: PW, meta: { setup_admin: 'true' } })
  assert.deepEqual([(await wallet(amy)).is_admin, (await wallet(amy)).tokens], [false, 5])
  const name = (await amy('db', { table: 'profiles', op: 'select', filters: [['eq', 'id', a.data.user.id]] })).data[0].display_name
  assert.match(name, /^Player \d{4}$/, 'a nameless player is never named after their email')

  // Tokens change only through the functions
  assert.equal((await guest('rpc/spend_token')).status, 403)
  assert.equal((await amy('db', { table: 'wallets', op: 'update', values: { tokens: 999 }, filters: [['eq', 'user_id', a.data.user.id]] })).status, 404)
  assert.equal((await amy('rpc/credit_purchase', { p_user: a.data.user.id })).status, 404)
  assert.equal((await amy('rpc/grant_tokens', { p_email: 'amy.private@example.com', p_amount: 5 })).error.message, 'admins_only')
  assert.equal((await boss('rpc/grant_tokens', { p_email: 'AMY.private@example.com', p_amount: 1 })).data, 6)
  for (let i = 5; i >= 0; i--) assert.equal((await amy('rpc/spend_token')).data, i)
  assert.equal((await amy('rpc/spend_token')).error.message, 'out_of_tokens')

  // Names and scores
  const rename = (display_name, id = a.data.user.id) => amy('db', { table: 'profiles', op: 'update', values: { display_name }, filters: [['eq', 'id', id]] })
  assert.equal((await rename('Amy')).status, 200)
  assert.match((await rename('Greg')).error.message, /duplicate|unique/)
  await rename('Hacked', (await sql("select id from app_auth.users where email like 'boss%'"))[0].id)
  assert.equal((await sql("select count(*)::int n from public.profiles where display_name = 'Greg'"))[0].n, 1)
  await amy('rpc/submit_score', { p_game: 'brickwave', p_score: 1200 })
  assert.deepEqual((await guest('rpc/top_scores', { p_game: 'brickwave', p_limit: 10 })).data.map((x) => [x.display_name, x.score]), [['Amy', 1200]])
  assert.equal((await guest('rpc/submit_score', { p_game: 'brickwave', p_score: 1 })).status, 403)
  assert.equal((await guest('db', { table: 'profiles', op: 'select' })).status, 403)
  const note = { p_name: 'Pat', p_email: 'pat@example.com', p_topic: 'general', p_body: 'Hello there arcade', p_page: '/contact/' }
  assert.equal((await guest('rpc/send_message', note)).status, 200)
  assert.equal((await guest('rpc/send_message', { ...note, p_body: 'hi' })).error.message, 'too_short')

  // Shop
  const buy = { pack: 'pocket', return_url: 'http://arcade.test/games/brickwave/?a=1' }
  assert.equal((await guest('shop')).data.ready, false)
  assert.equal((await amy('checkout', buy)).status, 503)
  assert.equal(await notify('charge.refunded', {}), 503)
  process.env.STRIPE_SECRET_KEY = 'sk'; process.env.STRIPE_WEBHOOK_SECRET = 'whsec_t'
  assert.equal((await guest('shop')).data.ready, true)
  assert.equal((await guest('checkout', buy)).status, 401)
  assert.equal((await amy('checkout', { ...buy, return_url: 'https://evil.example/' })).status, 400)
  assert.equal((await amy('checkout', { ...buy, pack: 'free' })).status, 400)
  assert.equal((await amy('checkout', buy)).data.url, 'https://checkout.stripe.example/x')
  assert.deepEqual([stripe.body.get('line_items[0][price_data][unit_amount]'), stripe.body.get('client_reference_id'), stripe.body.get('success_url')], ['199', a.data.user.id, 'http://arcade.test/games/brickwave/?a=1&shop=success'])
  const paid = { id: 'cs_1', payment_status: 'paid', client_reference_id: a.data.user.id, metadata: { pack: 'pocket' }, amount_total: 199, currency: 'usd', payment_intent: 'pi_1' }
  assert.equal(await notify('checkout.session.completed', paid, 'wrong'), 400)
  assert.equal(await notify('checkout.session.completed', { ...paid, payment_status: 'unpaid' }), 200)
  assert.equal((await wallet(amy)).tokens, 0)
  for (let i = 0; i < 2; i++) assert.equal(await notify('checkout.session.completed', paid), 200)
  assert.equal((await wallet(amy)).tokens, 60, 'a repeated notice credits once')
  assert.equal(await notify('checkout.session.completed', { ...paid, id: 'cs_2', client_reference_id: 'nobody' }), 200)
  assert.equal(await notify('charge.refunded', { payment_intent: 'pi_1', amount_refunded: 199 }), 200)
  assert.equal((await wallet(amy)).tokens, 0)
  assert.equal((await amy('db', { table: 'purchases', op: 'select' })).data.length, 1)
  assert.deepEqual((await boss('db', { table: 'purchases', op: 'select' })).data, [])
})

test('Stripe signatures', () => {
  const now = 1_800_000_000_000, t = now / 1000
  assert.equal(verifySignature('x', sign('x', 's', t), 's', now), true)
  for (const [raw, header] of [['y', sign('x', 's', t)], ['x', sign('x', 's', t - 301)], ['x', ''], ['x', `t=${t}`], ['x', `t=${t},v1=zz`], ['x', 'v1=aa']]) assert.equal(verifySignature(raw, header, 's', now), false)
})
