// Keeps tests offline and deterministic: no accounts server, CDN libraries served from node_modules.
const path = require('node:path');
const fs = require('node:fs');

const THREE = require.resolve('three/build/three.min.js');
const GAMES = fs.readdirSync(path.join(__dirname, '..', '..', 'games')).filter((d) =>
  fs.statSync(path.join(__dirname, '..', '..', 'games', d)).isDirectory()).sort();

async function prepare(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', (r) => r.abort());            // no server: play as a guest
  await page.route(/cdnjs\.cloudflare\.com\/.*three(\.min)?\.js/, (r) => r.fulfill({ path: THREE, contentType: 'text/javascript' }));
  return errors;
}

// Stand-in for the arcade server. answers: route name → data, or a function of the request body that returns { data } or { error }.
async function fakeServer(page, answers) {
  const all = { 'auth/session': { user: null, mail: false }, 'rpc/admin_exists': true, shop: { ready: false, packs: [] }, ...answers };
  await page.route('**/api/**', (r) => {
    const a = all[new URL(r.request().url()).pathname.replace(/^.*\/api\//, '')];
    const out = typeof a === 'function' ? a(r.request().postDataJSON()) : a === undefined ? { error: { code: 'server', message: 'server unavailable' } } : { data: a };
    return r.fulfill({ status: out.error ? 500 : 200, json: out });
  });
}
const player = (wallet, name = 'Tester') => ({
  'auth/session': { user: { id: 'u1', email: 'player@example.com' }, mail: false },
  'rpc/get_wallet_details': wallet && [{ games_played: 3, is_admin: false, has_purchased: true, refund_debt: 0, last_regen: new Date().toISOString(), ...wallet }],
  db: (q) => ({ data: q.table === 'profiles' ? [{ display_name: name }] : [] }),
});
module.exports = { GAMES, prepare, fakeServer, player };
