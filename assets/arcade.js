/* Quarter Alley shared arcade layer
 * - Token wallet: in the browser for guests, on the server for signed-in players
 * - Insert-token coin slot overlay: Arcade.insertCoin(callback)
 * - Accounts: email and password, on this site's own server (server/). Without it everyone plays as a guest
 * - Scores: Arcade.submitScore(score) at game over; leaderboards page reads them
 * - "Report a bug" form that opens a prefilled GitHub issue
 * Include before a game's own script:  <script src="../../assets/arcade.js"></script>
 */
(() => {
  'use strict';
  const CONFIG = {
    guestMaxTokens: 2,     // guests can hold up to two free tokens
    refillMinutes: 10080, // compatibility accessor; actual reset is Monday 00:00 UTC
    freePlay: false,      // true = no tokens needed anywhere (also: add ?freeplay to a URL)
    repo: 'drakeg/quarter-alley'
  };
  const GAMES = ['Arcade home page', 'Back It In', 'Stack Shack', 'Prairie Schooner', 'Ashfall', 'Glitch Grid', 'Sunset Circuit', 'Spore Storm', 'Rascal Road', 'Iron Treads', 'Starfall', 'Ridgeline', 'Driftrock', 'Lifeline', 'Canopy Run', 'Spring Brawl', 'Hive Swarm', 'Starting Blocks', 'Burrow Bash', 'Marsh Shot', 'Brickwave', 'Bunker Line', 'Soft Landing', 'Cube Hop', 'Fenceline', 'Lightline', 'Accounts / sign-in', 'Leaderboards'];
  const KEY = 'qa-wallet';
  // A public ?freeplay URL would bypass the token shop. Permit test credits only on loopback hosts.
  const localDev = /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(location.hostname);
  const freePlay = localDev && (CONFIG.freePlay || /[?&]freeplay(?:[=&]|$)/.test(location.search));
  const listeners = [];
  const emit = () => listeners.forEach(f => { try { f(tokens()); } catch (e) {} });

  /* ---------- local (guest) wallet ---------- */
  const GUEST_CAP = CONFIG.guestMaxTokens, FREE_CAP = 5, REFILL = CONFIG.refillMinutes * 60000;
  let mem = null;
  const WEEK = 7 * 86400000;
  const weekStart = now => Math.floor((now + 3 * 86400000) / WEEK) * WEEK - 3 * 86400000;
  function regen(tokens, last, now, cap) {
    return weekStart(last) < weekStart(now) ? { tokens: cap, last: weekStart(now) } : { tokens, last };
  }
  function read() {
    let w = null;
    try { w = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    if (!w && mem) w = mem;
    const now = Date.now();
    if (!w || typeof w.tokens !== 'number') w = { tokens: GUEST_CAP, last: now, played: 0 };
    if (typeof w.last !== 'number') { w.tokens = Math.max(w.tokens, GUEST_CAP); w.last = now; delete w.day; } // wallets from the old daily system get a full refill
    w.tokens = Math.min(GUEST_CAP, Math.max(0, w.tokens));
    const r = regen(w.tokens, w.last, now, GUEST_CAP); w.tokens = r.tokens; w.last = r.last;
    return w;
  }
  function write(w) { mem = w; try { localStorage.setItem(KEY, JSON.stringify(w)); } catch (e) {} emit(); }
  write(read());

  /* ---------- accounts ---------- */
  // Path from the current page back to the site root, taken from how this script was included ("../../assets/arcade.js" → "../../").
  const ROOT = (() => { const me = document.currentScript; const src = me && me.getAttribute('src') || ''; const i = src.lastIndexOf('assets/arcade.js'); return i > 0 ? src.slice(0, i) : './'; })();
  // online: the arcade's server answered. mail: it can send email.
  const acct = { online: false, mail: false, user: null, profile: null, wallet: null, ready: null, error: '' };
  // Never throws: { data } or { error: { code, message } }. The session is an HttpOnly cookie, out of reach of scripts.
  async function api(route, body = {}) {
    let out;
    try {
      const res = await fetch(ROOT + 'api/' + route, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      out = await res.json();
    } catch (e) { return { error: { code: 'network', message: 'Could not reach the arcade server. Check your connection and try again.' } }; }
    if (out.error) {
      if (out.error.code === 'signed_out' && acct.user) { acct.user = acct.wallet = acct.profile = null; emit(); }
      return { error: out.error };
    }
    return { data: out.data };
  }
  const rpc = (name, args) => api('rpc/' + name, args);
  async function useAccount(user) { acct.user = user; acct.wallet = acct.profile = null; await refreshAccount(); }
  const signedIn = () => !!acct.user;
  const isAdmin = () => !!(signedIn() && acct.wallet && acct.wallet.is_admin);
  function serverWallet() { // only free credits regenerate; purchased credits never suppress refills
    const w = acct.wallet, last = w.last_regen ? Date.parse(w.last_regen) : Date.now();
    const r = regen(w.free_tokens, last, Date.now(), FREE_CAP);
    return { tokens: r.tokens + w.bonus_tokens, free_tokens: r.tokens, bonus_tokens: w.bonus_tokens, last: r.last, cap: FREE_CAP };
  }
  function tokens() {
    if (isAdmin()) return Infinity;
    if (signedIn()) return acct.wallet ? serverWallet().tokens : 0; // never spend a guest wallet on failed account fetch
    return read().tokens;
  }
  function nextTokenIn() { // ms until next FREE token, regardless of purchased balance
    if (freePlay || isAdmin()) return null;
    let t, last, cap;
    if (signedIn()) {
      if (!acct.wallet) return null;
      const w = serverWallet(); t = w.free_tokens; last = w.last; cap = w.cap;
    } else {
      const w = read(); t = w.tokens; last = w.last; cap = GUEST_CAP;
    }
    return t >= cap ? null : Math.max(0, weekStart(Date.now()) + WEEK - Date.now());
  }
  const fmtTokens = n => n === Infinity ? '∞' : String(n);
  const fmtWait = ms => { const s = Math.ceil(ms / 1000); return Math.floor(s / 86400) + 'd ' + Math.floor(s % 86400 / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm'; };
  let retry;
  async function refreshAccount() {
    if (!acct.user) { acct.profile = null; acct.wallet = null; emit(); return; }
    const id = acct.user.id;
    const [w, p] = await Promise.all([
      rpc('get_wallet_details'),
      api('db', { table: 'profiles', op: 'select', select: 'display_name', filters: [['eq', 'id', id]] })
    ]);
    if (!acct.user || acct.user.id !== id) return; // signed out meanwhile
    const wallet = w.data && w.data[0];
    if (wallet && typeof wallet.tokens === 'number') {
      acct.wallet = wallet;
      acct.profile = (p.data && p.data[0]) || { display_name: null };
      acct.error = '';
    } else {
      acct.wallet = null; // fail closed: never silently debit guest tokens for a signed-in player
      acct.error = 'Could not reach the arcade server.';
      clearTimeout(retry); retry = setTimeout(refreshAccount, 5000);
    }
    emit();
  }
  acct.ready = (async () => {
    const { data } = await api('auth/session');
    if (!data) { acct.error = 'Sign-in is unavailable right now.'; emit(); return; }
    acct.online = true; acct.mail = data.mail; acct.user = data.user;
    await refreshAccount();
  })();
  const displayName = () => (acct.profile && acct.profile.display_name) || (acct.user && acct.user.email ? acct.user.email.split('@')[0] : 'Player');
  const gameSlug = () => { const m = location.pathname.match(/\/games\/([^/]+)/); return m ? m[1] : null; };

  /* ---------- sound ---------- */
  let AC = null;
  function ac() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (AC && AC.state === 'suspended') AC.resume(); return AC; }
  function ping(f, t, d, v, type = 'sine') { const a = ac(); if (!a) return; const o = a.createOscillator(), g = a.createGain(), s = a.currentTime + t; o.type = type; o.frequency.setValueAtTime(f, s); g.gain.setValueAtTime(v, s); g.gain.exponentialRampToValueAtTime(.001, s + d); o.connect(g).connect(a.destination); o.start(s); o.stop(s + d + .02); }
  function coinSound() { ping(2400, 0, .12, .12); ping(3100, .03, .1, .08); ping(1900, .28, .08, .07); ping(2600, .36, .06, .05); ping(90, .55, .25, .35, 'triangle'); ping(140, .56, .12, .2, 'square'); }
  function creditSound() { ping(660, 0, .08, .08, 'square'); ping(880, .08, .08, .08, 'square'); ping(1320, .16, .14, .08, 'square'); }

  /* ---------- graphics ---------- */
  let uid = 0;
  function coinSVG(size) {
    const id = 'qac' + (uid++);
    return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
      <defs><radialGradient id="${id}a" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#e8b34a"/><stop offset="1" stop-color="#8a5a12"/></radialGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b8821f"/><stop offset="1" stop-color="#f6d27a"/></linearGradient></defs>
      <circle cx="32" cy="32" r="31" fill="#6e440c"/>
      <circle cx="32" cy="32" r="29" fill="url(#${id}a)" stroke="#7a4d10" stroke-width="2" stroke-dasharray="2 2.2"/>
      <circle cx="32" cy="32" r="21" fill="url(#${id}b)" stroke="#a87320" stroke-width="1.5"/>
      <text x="32" y="38.5" text-anchor="middle" font-family="Arial Black,Impact,sans-serif" font-size="17" font-weight="900" fill="#7a4d10">QA</text>
      <path d="M14 22 A20 20 0 0 1 30 12" stroke="#fff8dc" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".8"/>
    </svg>`;
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- styles ---------- */
  const css = `
  .qa-bar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
  .qa-chips{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .qa-chip{display:inline-flex;align-items:center;gap:6px;font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif;color:#f4ead2;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:4px 10px 4px 4px;font-variant-numeric:tabular-nums;white-space:nowrap}
  button.qa-chip{cursor:pointer;padding:6px 11px}
  button.qa-chip:hover,button.qa-chip:focus-visible{border-color:#f2b632;outline:none}
  .qa-av{width:18px;height:18px;border-radius:50%;display:inline-grid;place-items:center;font:800 10px/1 system-ui,sans-serif;color:#1b1408;background:#f2b632}
  .qa-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(5,6,10,.72);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px)) max(16px,env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#f4ead2;overscroll-behavior:contain}
  .qa-door{position:relative;width:min(100%,400px);max-height:100%;overflow:auto;border-radius:14px;padding:22px 22px 18px;background:
     radial-gradient(circle at 14px 14px,#6b7078 0 3px,#24272c 3.5px 5px,transparent 5.5px),radial-gradient(circle at calc(100% - 14px) 14px,#6b7078 0 3px,#24272c 3.5px 5px,transparent 5.5px),
     radial-gradient(circle at 14px calc(100% - 14px),#6b7078 0 3px,#24272c 3.5px 5px,transparent 5.5px),radial-gradient(circle at calc(100% - 14px) calc(100% - 14px),#6b7078 0 3px,#24272c 3.5px 5px,transparent 5.5px),
     repeating-linear-gradient(90deg,rgba(255,255,255,.025) 0 1px,transparent 1px 3px),linear-gradient(180deg,#3a3e45,#1c1e22);
     box-shadow:0 0 0 2px #0c0d0f,inset 0 1px 0 rgba(255,255,255,.15),0 30px 80px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center}
  .qa-marq{font:900 26px/1 "Arial Black",Impact,sans-serif;letter-spacing:.08em;color:#ffe9d0;text-shadow:0 0 6px #ff3b2e,0 0 18px #ff3b2e,0 0 36px #c2120a;margin:4px 0 0}
  .qa-ready .qa-marq{animation:qa-flick 2.4s infinite}
  @keyframes qa-flick{0%,92%,100%{opacity:1}93%{opacity:.35}95%{opacity:1}96%{opacity:.5}}
  .qa-sub{margin:0;font-size:13px;color:#b9b2a2}
  .qa-slots{display:flex;gap:18px;justify-content:center}
  .qa-slot{position:relative;width:110px;height:150px;border:0;padding:0;border-radius:10px;cursor:pointer;background:linear-gradient(180deg,#eef1f4,#9aa1aa 45%,#d6dade 55%,#7d848d);box-shadow:inset 0 0 0 1px rgba(255,255,255,.6),0 3px 0 #0c0d0f,0 6px 14px rgba(0,0,0,.5)}
  .qa-slot:focus-visible{outline:3px solid #f2b632;outline-offset:3px}
  .qa-slot .qa-slit{position:absolute;left:50%;top:16px;width:8px;height:44px;margin-left:-4px;border-radius:4px;background:#050506;box-shadow:inset 0 2px 3px #000,0 0 0 3px #5a6068,0 0 0 4px #c9ced4}
  .qa-slot .qa-lamp{position:absolute;left:12px;right:12px;bottom:14px;height:62px;border-radius:6px;background:radial-gradient(ellipse at 50% 40%,#ff6a55,#c4130c 55%,#5a0604);box-shadow:inset 0 0 0 2px #3a0402,inset 0 4px 10px rgba(255,220,200,.45);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;font:900 15px/1.05 "Arial Black",Impact,sans-serif;letter-spacing:.04em;text-shadow:0 1px 0 #6a0703}
  .qa-slot .qa-lamp small{font:700 9px/1.2 system-ui,sans-serif;letter-spacing:.14em;opacity:.85}
  .qa-ready .qa-slot .qa-lamp{animation:qa-glow 1.2s ease-in-out infinite alternate}
  .qa-slot.qa-off .qa-lamp{background:radial-gradient(ellipse at 50% 40%,#6a4a48,#3a1c1a 60%,#1a0a09);animation:none;color:#bba}
  .qa-slot.qa-hot .qa-lamp{background:radial-gradient(ellipse at 50% 40%,#fff1c0,#ffb02e 55%,#a35a00);animation:none}
  @keyframes qa-glow{from{box-shadow:inset 0 0 0 2px #3a0402,inset 0 4px 10px rgba(255,220,200,.45),0 0 6px rgba(255,60,40,.3)}to{box-shadow:inset 0 0 0 2px #3a0402,inset 0 4px 10px rgba(255,220,200,.6),0 0 22px rgba(255,60,40,.85)}}
  .qa-tray{display:flex;align-items:center;gap:14px;background:linear-gradient(180deg,#0d0e10,#22252a);border-radius:10px;padding:10px 16px;box-shadow:inset 0 3px 8px #000}
  .qa-coin{border:0;background:none;padding:0;cursor:grab;touch-action:none;border-radius:50%;line-height:0;filter:drop-shadow(0 4px 4px rgba(0,0,0,.6));transition:transform .15s}
  .qa-coin:hover{transform:translateY(-3px) rotate(-8deg)}
  .qa-coin:focus-visible{outline:3px solid #f2b632;outline-offset:3px}
  .qa-coin:active{cursor:grabbing}
  .qa-count{font:900 28px/1 "Arial Black",Impact,sans-serif;font-variant-numeric:tabular-nums;color:#f6d27a;text-align:left}
  .qa-count small{display:block;font:600 11px/1.3 system-ui,sans-serif;color:#b9b2a2;letter-spacing:.06em;text-transform:uppercase}
  .qa-credit{font:900 18px/1 "Courier New",monospace;letter-spacing:.2em;color:#7dff8a;text-shadow:0 0 8px #2bd147;min-height:18px}
  .qa-row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
  .qa-btn{font:600 14px/1 system-ui,sans-serif;color:#f4ead2;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:9px 14px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px}
  .qa-btn:hover,.qa-btn:focus-visible{border-color:#f2b632;outline:none}
  .qa-btn.qa-pri{background:#f2b632;border-color:#f2b632;color:#1b1408}
  .qa-btn[disabled]{opacity:.5;cursor:default}
  .qa-btn[hidden]{display:none}
  .qa-packs{display:flex;flex-direction:column;gap:8px}
  .qa-pack{display:flex;align-items:center;gap:12px;width:100%;text-align:left;font:inherit;color:#f4ead2;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:10px 12px;cursor:pointer}
  .qa-pack:hover,.qa-pack:focus-visible{border-color:#f2b632;outline:none;background:rgba(242,182,50,.08)}
  .qa-pack[disabled]{opacity:.5;cursor:default}
  .qa-hist{font-size:13px;color:#cfc6b4;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:8px 12px}
  .qa-hist summary{cursor:pointer;color:#f4ead2;font-weight:600}
  .qa-hist ul{list-style:none;margin:8px 0;padding:0;display:flex;flex-direction:column;gap:4px}
  .qa-hist li{display:flex;justify-content:space-between;gap:10px;font-variant-numeric:tabular-nums}
  .qa-hist em{font-style:normal;color:#ff9b8a}.qa-hist p{margin:6px 0 0}.qa-hist a{color:#f4ead2}
  .qa-pk{flex:1;display:flex;flex-direction:column;gap:3px}.qa-pk b{font-size:16px}.qa-pk small{font-size:12px;color:#b9b2a2}.qa-pk em{font-style:normal;color:#f2b632}
  .qa-pr{font:800 16px/1 system-ui,sans-serif;color:#f2b632;font-variant-numeric:tabular-nums}
  .qa-fly{position:fixed;z-index:2147483001;pointer-events:none;line-height:0}
  .qa-form{width:min(100%,480px);background:#1b1d22;border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:20px;display:flex;flex-direction:column;gap:12px;text-align:left;max-height:100%;overflow:auto;box-shadow:0 30px 80px rgba(0,0,0,.6)}
  .qa-form h2{margin:0;font:800 22px/1.1 system-ui,sans-serif}
  .qa-form label{display:flex;flex-direction:column;gap:5px;font-size:13px;color:#cfc6b4}
  .qa-form textarea,.qa-form select,.qa-form input{font:14px/1.4 system-ui,sans-serif;color:#f4ead2;background:#0f1013;border:1px solid rgba(255,255,255,.18);border-radius:6px;padding:8px}
  .qa-form textarea{min-height:84px;resize:vertical}
  .qa-form textarea:focus-visible,.qa-form select:focus-visible,.qa-form input:focus-visible{outline:2px solid #f2b632;outline-offset:1px}
  .qa-form p{margin:0;font-size:12.5px;color:#9a9284;line-height:1.45}
  .qa-or{display:flex;align-items:center;gap:10px;font-size:12px;color:#7d776c}
  .qa-or::before,.qa-or::after{content:"";flex:1;height:1px;background:rgba(255,255,255,.12)}
  .qa-stack{display:flex;flex-direction:column;gap:8px}
  .qa-msg{color:#7dff8a!important;min-height:1.2em}
  .qa-err{color:#ff8a6a!important}
  .qa-toast{position:fixed;left:50%;bottom:max(18px,env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147482999;background:#1b1d22;color:#f4ead2;border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:9px 16px;font:600 13px/1.2 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.5);max-width:calc(100% - 32px);text-align:center}
  .qa-toast a,.qa-toast button{color:#f2b632;background:none;border:0;font:inherit;cursor:pointer;text-decoration:underline;padding:0}
  @media (prefers-reduced-motion:reduce){.qa-ready .qa-marq,.qa-ready .qa-slot .qa-lamp{animation:none}.qa-coin{transition:none}}
  `;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ---------- modals ---------- */
  let open = null;
  function trap(e) {
    if (!open) return;
    e.stopImmediatePropagation();
    if (e.type !== 'keydown') return;
    if (e.key === 'Escape') { e.preventDefault(); open.close(); }
    else if (e.key === 'Tab') {
      const f = [...open.el.querySelectorAll('button,a,textarea,select,input')].filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return; const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    } else if (open.onKey) open.onKey(e);
  }
  ['keydown', 'keyup', 'keypress'].forEach(t => window.addEventListener(t, trap, true));
  function modal(html) {
    const prevFocus = document.activeElement;
    const el = document.createElement('div'); el.className = 'qa-ov'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.innerHTML = html; (document.fullscreenElement || document.body).appendChild(el);
    const m = { el, close() { el.remove(); open = null; try { prevFocus && prevFocus.focus && prevFocus.focus({ preventScroll: true }); } catch (e) {} m.onClose && m.onClose(); } };
    el.addEventListener('pointerdown', e => { if (e.target === el) m.close(); });
    open = m; return m;
  }
  let toastEl = null, toastT = 0;
  function toast(html, ms = 4200) {
    if (toastEl) toastEl.remove();
    toastEl = document.createElement('div'); toastEl.className = 'qa-toast'; toastEl.setAttribute('role', 'status'); toastEl.innerHTML = html;
    (document.fullscreenElement || document.body).appendChild(toastEl);
    clearTimeout(toastT); const el = toastEl; toastT = setTimeout(() => { el.remove(); if (toastEl === el) toastEl = null; }, ms);
    return toastEl;
  }

  /* ---------- insert coin ---------- */
  async function spendServer() {
    const r = await rpc('spend_token');
    if (r.error) { const out = /out_of_tokens/.test(r.error.message || ''); throw new Error(out ? 'out' : 'net'); }
    const left = r.data;
    if (acct.wallet) {
      if (!acct.wallet.is_admin) {
        const before = serverWallet();
        acct.wallet.free_tokens = Math.max(0, before.free_tokens - 1);
        if (!before.free_tokens) acct.wallet.bonus_tokens = Math.max(0, before.bonus_tokens - 1);
        acct.wallet.last_regen = new Date(before.free_tokens >= FREE_CAP ? Date.now() : before.last).toISOString();
        acct.wallet.tokens = typeof left === 'number' ? left : Math.max(0, before.tokens - 1);
      }
      acct.wallet.games_played = (acct.wallet.games_played || 0) + 1;
    }
    emit();
  }
  async function insertCoin(onCredit, opts = {}) {
    ac();
    if (freePlay) { onCredit(); return; }
    if (open) return;
    await Promise.race([acct.ready, new Promise(r => setTimeout(r, 2500))]);
    const server = signedIn(); // signed-in failures must never fall through to guest wallet
    const n = tokens();
    const outOf = n <= 0;
    const who = server ? `Signed in as ${esc(displayName())}` : (acct.online ? 'Playing as a guest' : '');
    const m = modal(`<div class="qa-door ${outOf ? '' : 'qa-ready'}" aria-labelledby="qa-t">
        <p class="qa-marq" id="qa-t">${outOf ? 'OUT OF TOKENS' : 'INSERT TOKEN'}</p>
        <p class="qa-sub" data-wait>${outOf ? `Weekly free allowance resets in ${fmtWait(nextTokenIn() || REFILL)}.` : esc(opts.label || '1 token = 1 game')}</p>
        <div class="qa-slots">
          <button type="button" class="qa-slot ${outOf ? 'qa-off' : ''}" data-slot aria-label="Coin slot: insert a token"><span class="qa-slit"></span><span class="qa-lamp">1 TOKEN<small>PUSH</small></span></button>
          <button type="button" class="qa-slot qa-off" tabindex="-1" aria-hidden="true" disabled><span class="qa-slit"></span><span class="qa-lamp">1 TOKEN<small>PLAYER 2</small></span></button>
        </div>
        <div class="qa-credit" aria-live="polite">CREDIT 00</div>
        <div class="qa-tray">
          ${outOf ? '' : `<button type="button" class="qa-coin" data-coin aria-label="Token: drag to the slot, click, or press Enter">${coinSVG(58)}</button>`}
          <div class="qa-count"><span data-n>${fmtTokens(n)}</span><small>${n === Infinity ? 'admin · unlimited' : 'token' + (n === 1 ? '' : 's') + ' left'}</small></div>
        </div>
        <p class="qa-sub" data-note>${outOf ? '' : 'Drag the token into the slot, click it, or press Enter.'}</p>
        ${who ? `<p class="qa-sub" style="opacity:.75">${who}</p>` : ''}
        <div class="qa-row">${outOf ? '<button type="button" class="qa-btn qa-pri" data-buy hidden>Buy tokens</button><a class="qa-btn" href="' + homeHref() + '">Back to the arcade</a>' : ''}<button type="button" class="qa-btn" data-cancel>${outOf ? 'Close' : 'Not now'}</button></div>
      </div>`);
    const el = m.el, slot = el.querySelector('[data-slot]'), coin = el.querySelector('[data-coin]');
    el.querySelector('[data-cancel]').onclick = () => m.close();
    const buy = el.querySelector('[data-buy]');
    if (buy) { shopInfo().then(sh => { if (sh.ready) buy.hidden = false; }); buy.onclick = () => { m.close(); openShop(); }; }
    let busy = false, dragged = false;
    function insert() {
      if (busy || outOf) return; busy = true;
      let paid;
      if (server) paid = spendServer();
      else { const w = read(); if (w.tokens >= GUEST_CAP) w.last = Date.now(); w.tokens = Math.max(0, w.tokens - 1); w.played = (w.played || 0) + 1; write(w); paid = Promise.resolve(); }
      el.querySelector('[data-n]').textContent = fmtTokens(Math.max(0, n - 1));
      const s = el.querySelector('.qa-slit').getBoundingClientRect(), c = coin.getBoundingClientRect();
      const fly = document.createElement('div'); fly.className = 'qa-fly'; fly.innerHTML = coinSVG(58);
      fly.style.left = c.left + 'px'; fly.style.top = c.top + 'px'; (document.fullscreenElement || document.body).appendChild(fly);
      coin.style.visibility = 'hidden';
      coinSound();
      const dx = s.left + s.width / 2 - (c.left + c.width / 2), dy = s.top - (c.top + c.height / 2);
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const done = async () => {
        fly.remove();
        try { await paid; }
        catch (e) {
          const note = el.querySelector('[data-note]'); note.className = 'qa-sub qa-err';
          note.textContent = e.message === 'out' ? 'Your account is out of tokens. Free allowance resets Monday at midnight UTC.' : 'Could not reach the arcade server. Check your connection and try again.';
          coin.style.visibility = ''; busy = false; el.querySelector('[data-n]').textContent = fmtTokens(tokens()); return;
        }
        slot.classList.add('qa-hot');
        el.querySelector('.qa-credit').textContent = 'CREDIT 01'; creditSound();
        setTimeout(() => { m.close(); onCredit(); }, reduce ? 150 : 550);
      };
      if (reduce || !fly.animate) { setTimeout(done, 200); return; }
      const a = fly.animate([
        { transform: 'translate(0,0) rotateY(0) scale(1)' },
        { transform: `translate(${dx}px,${dy - 30}px) rotateY(0) scale(.9)`, offset: .55 },
        { transform: `translate(${dx}px,${dy - 20}px) rotateY(80deg) scale(.85)`, offset: .72 },
        { transform: `translate(${dx}px,${dy + 18}px) rotateY(88deg) scale(.8)`, opacity: 1, offset: .9 },
        { transform: `translate(${dx}px,${dy + 30}px) rotateY(88deg) scale(.75)`, opacity: 0 }
      ], { duration: 700, easing: 'cubic-bezier(.3,.7,.4,1)' });
      a.onfinish = done;
    }
    if (!outOf) {
      slot.onclick = insert;
      coin.onclick = () => { if (!dragged) insert(); };
      let drag = null;
      coin.addEventListener('pointerdown', e => { dragged = false; drag = { x: e.clientX, y: e.clientY }; coin.setPointerCapture(e.pointerId); });
      coin.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 6) dragged = true; if (dragged) { coin.style.transition = 'none'; coin.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 6}deg)`; } });
      const end = e => {
        if (!drag) return; drag = null;
        if (!dragged) return;
        const s = slot.getBoundingClientRect();
        const over = e.clientX > s.left - 20 && e.clientX < s.right + 20 && e.clientY > s.top - 20 && e.clientY < s.bottom;
        coin.style.transform = ''; coin.style.transition = '';
        if (over) insert(); else setTimeout(() => { dragged = false; }, 0);
      };
      coin.addEventListener('pointerup', end); coin.addEventListener('pointercancel', end);
      m.onKey = e => { if (e.key === 'Enter' || e.key === ' ') { if (document.activeElement && document.activeElement.matches('[data-cancel],a')) return; e.preventDefault(); insert(); } };
      setTimeout(() => coin.focus({ preventScroll: true }), 30);
    } else {
      setTimeout(() => el.querySelector('[data-cancel]').focus(), 30);
      const tick = setInterval(() => {
        if (!el.isConnected) { clearInterval(tick); return; }
        if (tokens() > 0) { clearInterval(tick); m.close(); insertCoin(onCredit, opts); return; }
        el.querySelector('[data-wait]').textContent = `Weekly free allowance resets in ${fmtWait(nextTokenIn() || REFILL)}.`;
      }, 1000);
    }
  }
  function rootHref() { return ROOT; }
  function homeHref() { return rootHref(); }

  /* ---------- scores ---------- */
  const submitted = new Set();
  async function submitScore(score, game) {
    game = game || gameSlug();
    score = Math.floor(Number(score) || 0);
    if (!game || score <= 0) return;
    const key = game + ':' + score + ':' + Math.floor(Date.now() / 5000);
    if (submitted.has(key)) return; submitted.add(key);
    await Promise.race([acct.ready, new Promise(r => setTimeout(r, 2500))]);
    if (signedIn()) {
      const r = await rpc('submit_score', { p_game: game, p_score: score });
      if (r.error) toast('Your score could not be saved. Check your connection.');
      else toast(`Score ${score.toLocaleString()} saved to your account. <a href="${rootHref()}leaderboards/#${game}">Leaderboard</a>`);
    } else if (acct.online) {
      const t = toast(`Nice game! <button type="button">Sign in</button> to put scores like ${score.toLocaleString()} on the leaderboard.`);
      t.querySelector('button').onclick = () => { t.remove(); signIn(); };
    }
  }
  async function topScores(game, limit = 10) {
    await acct.ready;
    if (!acct.online) return { error: 'net' };
    const r = await rpc('top_scores', { p_game: game, p_limit: limit });
    return r.error ? { error: 'net' } : { rows: r.data || [] };
  }

  /* ---------- sign in / account ---------- */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const FORMS = { // what the one account form shows in each mode
    in: { title: 'Sign in to Quarter Alley', text: 'Keep your tokens on every device and put your high scores on the leaderboards. Guests can keep playing without an account.', go: 'Sign in' },
    up: { title: 'Create your account', text: 'Your player name shows on the leaderboards. Your email never does.', go: 'Create account' },
    setup: { title: 'Create the admin account', text: 'This is a new arcade. The first account runs it: unlimited tokens, and it can give tokens to players.', go: 'Create admin account' },
    forgot: { title: 'Forgot your password?', text: 'We will email you a link to choose a new one.', go: 'Send the link' },
    reset: { title: 'Choose a new password', text: 'You will be signed in here and signed out everywhere else.', go: 'Save password' }
  };
  function signIn(mode = 'in', token) {
    if (open) return;
    if (!FORMS[mode]) mode = 'in';
    if (!acct.online) {
      const m = modal(`<div class="qa-form" aria-labelledby="qa-st"><h2 id="qa-st">Player accounts</h2>
        <p style="font-size:14px;color:#cfc6b4">${esc(acct.error || 'Sign-in is starting up. Try again in a moment.')} For now your tokens are saved in this browser.</p>
        <div class="qa-row" style="justify-content:flex-start"><button type="button" class="qa-btn qa-pri" data-cancel>OK</button></div></div>`);
      m.el.querySelector('[data-cancel]').onclick = () => m.close(); setTimeout(() => m.el.querySelector('[data-cancel]').focus(), 30); return;
    }
    const f = FORMS[mode], fresh = mode === 'up' || mode === 'setup' || mode === 'reset';
    const m = modal(`<form class="qa-form" aria-labelledby="qa-st" novalidate>
      <h2 id="qa-st">${f.title}</h2>
      <p style="font-size:14px;color:#cfc6b4">${f.text}</p>
      ${mode === 'up' || mode === 'setup' ? '<label>Player name<input id="qa-pname" maxlength="16" autocomplete="nickname"></label>' : ''}
      ${mode === 'reset' ? '' : '<label>Email<input type="email" id="qa-email" autocomplete="email" placeholder="you@example.com"></label>'}
      ${mode === 'forgot' ? '' : `<label>Password<input type="password" id="qa-pw" autocomplete="${fresh ? 'new-password' : 'current-password'}"${fresh ? ' placeholder="At least 8 characters"' : ''}></label>`}
      <p class="qa-msg" id="qa-smsg" aria-live="polite"></p>
      <div class="qa-row" style="justify-content:flex-start">
        <button type="submit" class="qa-btn qa-pri">${f.go}</button>
        ${mode === 'in' ? '<button type="button" class="qa-btn" data-to="up">Create an account</button>' + (acct.mail ? '<button type="button" class="qa-btn" data-to="forgot">Forgot password?</button>' : '') : ''}
        ${mode === 'up' || mode === 'forgot' ? '<button type="button" class="qa-btn" data-to="in">Sign in instead</button>' : ''}
        <button type="button" class="qa-btn" data-cancel>Not now</button></div>
    </form>`);
    const el = m.el, $ = s => el.querySelector(s), msg = $('#qa-smsg');
    const say = (text, bad) => { msg.className = 'qa-msg' + (bad ? ' qa-err' : ''); msg.textContent = text; };
    el.querySelectorAll('[data-to]').forEach(b => b.onclick = () => { m.close(); signIn(b.dataset.to); });
    $('form').addEventListener('submit', async e => {
      e.preventDefault();
      const val = id => { const i = $(id); return i ? i.value.trim() : ''; }, email = val('#qa-email'), password = $('#qa-pw') ? $('#qa-pw').value : '', name = val('#qa-pname');
      if ($('#qa-pname') && name.length < 2) { say('Choose a player name with at least 2 characters.', true); $('#qa-pname').focus(); return; }
      if ($('#qa-email') && !EMAIL.test(email)) { say('Enter a full email address, like name@example.com.', true); $('#qa-email').focus(); return; }
      if (fresh && password.length < 8) { say('Use at least 8 characters for the password.', true); $('#qa-pw').focus(); return; }
      const btn = $('button[type=submit]'); btn.disabled = true; say('One moment…');
      const { data, error } = mode === 'in' ? await api('auth/login', { email, password })
        : mode === 'forgot' ? await api('auth/forgot', { email })
        : mode === 'reset' ? await api('auth/reset', { token, password })
        : await api('auth/signup', { email, password, meta: { name }, setup: mode === 'setup' });
      btn.disabled = false;
      if (error) { say(error.message, true); return; }
      if (mode === 'forgot') { say('If that email has an account, a link is on its way. Check your inbox and spam.'); return; }
      if (!data.user) { say(`Check ${email} for a link to confirm your account.`); return; }
      await useAccount(data.user); m.close(); toast(`Welcome, ${esc(displayName())}!`);
    });
    $('[data-cancel]').onclick = () => m.close();
    setTimeout(() => { const i = $('input'); if (i) i.focus(); }, 30);
  }
  // Links from emails (/reset#token=…, /confirm#token=…), and first-run setup on a new arcade.
  (async () => {
    const kind = (location.pathname.match(/\/(reset|confirm)\/?$/) || [])[1];
    const token = kind && new URLSearchParams(location.hash.slice(1)).get('token');
    if (kind) { try { history.replaceState(null, '', ROOT); } catch (e) {} }
    await acct.ready;
    if (!acct.online) return;
    if (document.readyState === 'loading') await new Promise(done => document.addEventListener('DOMContentLoaded', done));
    if (token && kind === 'reset') signIn('reset', token);
    else if (token) {
      const { data, error } = await api('auth/confirm', { token });
      if (error) toast(esc(error.message), 8000); else { await useAccount(data.user); toast('Email confirmed. You are signed in.'); }
    } else if (!signedIn() && !gameSlug()) {
      const { data } = await rpc('admin_exists');
      if (data === false) signIn('setup');
    }
  })();
  function accountMenu() {
    if (open) return;
    if (!signedIn()) { signIn(); return; }
    const w = acct.wallet || { tokens: 0, games_played: 0 };
    const tier = isAdmin() ? 'Admin' : w.has_purchased ? 'Paid' : 'Registered';
    const breakdown = acct.wallet ? serverWallet() : null;
    const m = modal(`<form class="qa-form" aria-labelledby="qa-at" novalidate>
      <h2 id="qa-at">Your account</h2>
      <p style="font-size:14px;color:#cfc6b4">${esc(acct.user.email || '')}</p>
      <div class="qa-row" style="justify-content:flex-start;gap:18px">
        <div class="qa-count"><span>${fmtTokens(tokens())}</span><small>${isAdmin() ? 'admin · unlimited' : 'tokens'}</small></div>
        <div class="qa-count"><span>${w.games_played || 0}</span><small>games played</small></div>
      </div>
      <p>${tier} tier${breakdown ? ` · ${breakdown.free_tokens} free + ${breakdown.bonus_tokens} bonus tokens` : ''}</p>
      <label>Display name on leaderboards<input id="qa-name" maxlength="20" value="${esc(displayName())}"></label>
      <div id="qa-hist" hidden></div>
      <details class="qa-hist"><summary>Change password</summary>
        <label>Current password<input type="password" id="qa-old" autocomplete="current-password"></label>
        <label>New password<input type="password" id="qa-new" autocomplete="new-password" placeholder="At least 8 characters"></label>
        <div><button type="button" class="qa-btn" id="qa-chpw">Change password</button></div>
      </details>
      <p class="qa-msg" id="qa-amsg" aria-live="polite"></p>
      ${isAdmin() ? `<fieldset style="border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;margin:0">
        <legend style="font-size:12px;color:#f2b632;padding:0 4px">Admin · give tokens</legend>
        <label>Player's email<input type="email" id="qa-gemail" autocomplete="off" placeholder="player@example.com"></label>
        <label>Tokens<input type="number" id="qa-gamt" min="1" max="10000" value="25" inputmode="numeric"></label>
        <div><button type="button" class="qa-btn" id="qa-grant">Give tokens</button></div>
        <p class="qa-msg" id="qa-gmsg" aria-live="polite"></p>
      </fieldset>` : ''}
      <div class="qa-row" style="justify-content:flex-start">
        <button type="submit" class="qa-btn qa-pri">Save name</button>
        ${isAdmin() ? '' : '<button type="button" class="qa-btn" data-buy hidden>Buy tokens</button>'}
        <a class="qa-btn" href="${rootHref()}leaderboards/">Leaderboards</a>
        <button type="button" class="qa-btn" data-out>Sign out</button>
        <button type="button" class="qa-btn" data-cancel>Close</button>
      </div></form>`);
    const el = m.el, $ = s => el.querySelector(s), msg = $('#qa-amsg');
    $('form').addEventListener('submit', async e => {
      e.preventDefault();
      const name = $('#qa-name').value.trim();
      if (name.length < 2) { msg.className = 'qa-msg qa-err'; msg.textContent = 'Use at least 2 characters.'; return; }
      const r = await api('db', { table: 'profiles', op: 'update', values: { display_name: name }, filters: [['eq', 'id', acct.user.id]] });
      if (r.error) { msg.className = 'qa-msg qa-err'; msg.textContent = /unique|duplicate/i.test(r.error.message) ? 'That name is taken. Try another.' : 'The name could not be saved. Try again.'; }
      else { acct.profile = { display_name: name }; msg.className = 'qa-msg'; msg.textContent = 'Saved.'; emit(); }
    });
    $('#qa-chpw').onclick = async () => {
      const r = await api('auth/password', { current: $('#qa-old').value, password: $('#qa-new').value });
      msg.className = 'qa-msg' + (r.error ? ' qa-err' : ''); msg.textContent = r.error ? r.error.message : 'Password changed. Your other devices are signed out.';
      if (!r.error) $('#qa-old').value = $('#qa-new').value = '';
    };
    if (isAdmin()) $('#qa-grant').onclick = async () => {
      const email = $('#qa-gemail').value.trim(), amt = parseInt($('#qa-gamt').value, 10), gm = $('#qa-gmsg');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { gm.className = 'qa-msg qa-err'; gm.textContent = 'Enter the email the player signs in with.'; return; }
      if (!(amt >= 1 && amt <= 10000)) { gm.className = 'qa-msg qa-err'; gm.textContent = 'Give between 1 and 10,000 tokens.'; return; }
      const r = await rpc('grant_tokens', { p_email: email, p_amount: amt });
      if (r.error) { gm.className = 'qa-msg qa-err'; gm.textContent = /no_such_player/.test(r.error.message) ? 'No player has an account with that email yet.' : 'The tokens could not be given. Try again.'; }
      else { gm.className = 'qa-msg'; gm.textContent = `Gave ${amt} tokens. They now have ${r.data}.`; }
    };
    loadPurchases().then(rows => {
      const box = $('#qa-hist'); if (!box || !rows.length) return;
      box.hidden = false;
      box.innerHTML = `<details class="qa-hist"><summary>Purchases (${rows.length})</summary><ul>${rows.map(r => `<li><span>${esc(new Date(r.created_at).toLocaleDateString())}</span><span>${r.tokens} tokens</span><span>${money(r.amount_cents)}${r.refunded_tokens ? ` · <em>${r.refunded_tokens >= r.tokens ? 'refunded' : r.refunded_tokens + ' refunded'}</em>` : ''}</span></li>`).join('')}</ul>
        <p>Need a refund? See the <a href="${rootHref()}legal/refunds/">refund policy</a> or <a href="${rootHref()}contact/">contact us</a>.</p></details>`;
    });
    $('[data-out]').onclick = async () => { const r = await api('auth/logout'); if (r.error) { msg.className = 'qa-msg qa-err'; msg.textContent = r.error.message; return; } acct.user = null; acct.wallet = null; acct.profile = null; emit(); m.close(); toast('Signed out. You are playing as a guest.'); };
    $('[data-cancel]').onclick = () => m.close();
    const buy = $('[data-buy]');
    if (buy) { shopInfo().then(sh => { if (sh.ready) buy.hidden = false; }); buy.onclick = () => { m.close(); openShop(); }; }
    setTimeout(() => $('#qa-name').focus(), 30);
  }

  /* ---------- bug report ---------- */
  function currentGame() { const t = document.title; return GAMES.find(g => t.includes(g)) || 'Arcade home page'; }
  function reportBug() {
    if (open) return;
    const g = currentGame();
    const m = modal(`<form class="qa-form" aria-labelledby="qa-bt" novalidate>
        <h2 id="qa-bt">Report a bug</h2>
        <label>Game<select id="qa-game">${GAMES.map(x => `<option${x === g ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>What went wrong?<textarea id="qa-what" placeholder="Example: In round 2 the timer froze at 12 and the fight never ended."></textarea></label>
        <label>How can we make it happen again? (optional)<textarea id="qa-steps" placeholder="Steps, the fighter or level, what you pressed…"></textarea></label>
        <p>Sending opens a new issue on GitHub with these details and your browser info filled in. A free GitHub account is needed to submit it. You can also copy the report and send it another way.</p>
        <p class="qa-msg" id="qa-msg"></p>
        <div class="qa-row" style="justify-content:flex-start">
          <a class="qa-btn qa-pri" id="qa-send" href="#" target="_blank" rel="noopener">Open on GitHub</a>
          <button type="button" class="qa-btn" id="qa-copy">Copy report</button>
          <button type="button" class="qa-btn" data-cancel>Cancel</button>
        </div></form>`);
    const el = m.el, $ = s => el.querySelector(s);
    const text = () => {
      const what = $('#qa-what').value.trim(), steps = $('#qa-steps').value.trim();
      return {
        title: `[${$('#qa-game').value}] ${(what.split('\n')[0] || 'Bug report').slice(0, 80)}`,
        body: `**Game:** ${$('#qa-game').value}\n\n**What went wrong:**\n${what || '_(not filled in)_'}\n\n**Steps to reproduce:**\n${steps || '_(not filled in)_'}\n\n---\n- Page: ${location.href.split('#')[0]}\n- Browser: ${navigator.userAgent}\n- Screen: ${screen.width}×${screen.height}, window ${innerWidth}×${innerHeight}\n- Reported: ${new Date().toISOString()}`
      };
    };
    const upd = () => { const t = text(); $('#qa-send').href = `https://github.com/${CONFIG.repo}/issues/new?labels=bug&title=${encodeURIComponent(t.title)}&body=${encodeURIComponent(t.body)}`; };
    ['#qa-what', '#qa-steps', '#qa-game'].forEach(s => $(s).addEventListener('input', upd)); upd();
    $('#qa-send').addEventListener('click', e => { if (!$('#qa-what').value.trim()) { e.preventDefault(); $('#qa-msg').className = 'qa-msg qa-err'; $('#qa-msg').textContent = 'Describe what went wrong first.'; $('#qa-what').focus(); return; } upd(); setTimeout(() => m.close(), 100); });
    $('#qa-copy').onclick = () => {
      const t = text(), s = t.title + '\n\n' + t.body;
      const ok = () => { $('#qa-msg').className = 'qa-msg'; $('#qa-msg').textContent = 'Report copied.'; };
      try { navigator.clipboard.writeText(s).then(ok, () => { $('#qa-what').select(); }); } catch (e) { $('#qa-what').select(); }
    };
    $('[data-cancel]').onclick = () => m.close();
    el.querySelector('form').addEventListener('submit', e => e.preventDefault());
    setTimeout(() => $('#qa-what').focus(), 30);
  }

  /* ---------- token shop (Stripe Checkout, opened by server/shop.js) ---------- */
  let shopCache = null;
  function shopInfo() { // { ready, packs }. ready stays false until the Stripe secrets are set on the server.
    if (!shopCache) shopCache = api('shop').then(({ data }) => { if (!data) shopCache = null; return data || { ready: false, packs: [] }; });
    return shopCache;
  }
  const money = c => '$' + (c / 100).toFixed(2);
  async function openShop() {
    if (open) return;
    if (!signedIn()) { signIn(); toast('Sign in first so the tokens you buy are saved to your account.'); return; }
    const sh = await shopInfo();
    if (!sh.ready) { toast('The token shop is not open yet.'); return; }
    const m = modal(`<div class="qa-form" aria-labelledby="qa-sht">
      <h2 id="qa-sht">Token shop</h2>
      <p style="font-size:14px;color:#cfc6b4;margin:0">Bought tokens never expire and stack on top of your free tokens. 1 token = 1 game.</p>
      <div class="qa-packs">${sh.packs.map(p => `<button type="button" class="qa-pack" data-pack="${esc(p.id)}">
        ${coinSVG(34)}<span class="qa-pk"><b>${p.tokens} tokens</b><small>${esc(p.name)}${p.tag ? ` · <em>${esc(p.tag)}</em>` : ''}</small></span><span class="qa-pr">${money(p.cents)}</span></button>`).join('')}</div>
      <p class="qa-msg" id="qa-shm" aria-live="polite"></p>
      <p style="font-size:12px;color:#8f887a;margin:0">Payment is handled by Stripe. Quarter Alley never sees your card. By buying you agree to the <a href="${rootHref()}legal/terms/" style="color:#cfc6b4">Terms of use</a>; see the <a href="${rootHref()}legal/refunds/" style="color:#cfc6b4">Refund policy</a>.</p>
      <div class="qa-row" style="justify-content:flex-start"><button type="button" class="qa-btn" data-cancel>Close</button></div></div>`);
    const el = m.el, msg = el.querySelector('#qa-shm');
    el.querySelector('[data-cancel]').onclick = () => m.close();
    el.querySelectorAll('[data-pack]').forEach(b => b.onclick = async () => {
      el.querySelectorAll('[data-pack]').forEach(x => x.disabled = true);
      msg.className = 'qa-msg'; msg.textContent = 'Opening secure checkout…';
      const { data, error } = await api('checkout', { pack: b.dataset.pack, return_url: location.href.split('#')[0] });
      if (data) { location.href = data.url; return; }
      el.querySelectorAll('[data-pack]').forEach(x => x.disabled = false);
      msg.className = 'qa-msg qa-err'; msg.textContent = error.code === 'signed_out' ? 'Your sign-in has expired. Sign in again and retry.' : 'Checkout could not be opened. Try again in a moment.';
    });
    setTimeout(() => { const f = el.querySelector('[data-pack]'); f && f.focus(); }, 30);
  }
  // Back from Stripe Checkout: thank the player and pick up the new balance once the payment notice lands.
  (function shopReturn() {
    let q; try { q = new URLSearchParams(location.search); } catch (e) { return; }
    const st = q.get('shop'); if (!st) return;
    q.delete('shop'); try { history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); } catch (e) {}
    const say = () => {
      if (st === 'cancel') { toast('Purchase canceled. You were not charged.'); return; }
      toast('Thanks! Your tokens are on their way.', 6000);
      const before = tokens(); let tries = 0;
      const poll = setInterval(async () => { tries++; await refreshAccount(); if (tokens() > before || tries >= 8) { clearInterval(poll); if (tokens() > before) { creditSound(); toast(`Tokens added. You now have ${fmtTokens(tokens())}.`); } } }, 2500);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(say, 600)); else setTimeout(say, 600);
  })();

  async function loadPurchases() {
    if (!signedIn()) return [];
    const { data } = await api('db', { table: 'purchases', op: 'select', select: 'created_at,pack,tokens,amount_cents,refunded_tokens', order: [['created_at', false]], limit: 20 });
    return data || [];
  }
  // Contact form → private inbox (send_message). Throws Error('bad_email' | 'too_short' | 'slow_down' | 'offline' | 'failed').
  async function sendMessage({ name, email, topic, body }) {
    const { error } = await rpc('send_message', { p_name: name, p_email: email, p_topic: topic, p_body: body, p_page: location.pathname });
    if (!error) return true;
    if (error.code === 'network') throw new Error('offline');
    throw new Error(['bad_email', 'too_short', 'slow_down'].find(c => error.message.includes(c)) || 'failed');
  }

  /* ---------- toolbar ---------- */
  function chip() {
    const b = document.createElement('span'); b.className = 'qa-chip';
    const upd = () => {
      const n = tokens(), wait = nextTokenIn();
      b.innerHTML = `${coinSVG(20)}<span>${freePlay ? 'Free play' : n === Infinity ? '∞ Admin' : n + ' token' + (n === 1 ? '' : 's')}</span>`;
      const cap = signedIn() && acct.wallet ? serverWallet().cap : GUEST_CAP;
      b.title = n === Infinity ? 'Admin account: unlimited tokens'
        : signedIn() && !acct.wallet ? 'Account wallet unavailable. Reconnect before playing.'
        : wait === null ? `Free balance full (cap ${cap}); bonus credits are kept separately.`
        : `Weekly free allowance resets in ${fmtWait(wait)}. Monday 00:00 UTC (cap ${cap}).`;
    };
    upd(); listeners.push(upd); return b;
  }
  function accountBtn() {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'qa-chip';
    const upd = () => { if (signedIn()) { const n = displayName(); b.innerHTML = `<span class="qa-av">${esc(n[0].toUpperCase())}</span>${esc(n)}`; b.style.paddingLeft = '5px'; } else { b.textContent = 'Sign in'; b.style.paddingLeft = ''; } };
    upd(); listeners.push(upd); b.onclick = accountMenu; return b;
  }
  function bugBtn() { const b = document.createElement('button'); b.type = 'button'; b.className = 'qa-chip'; b.textContent = 'Report a bug'; b.onclick = reportBug; return b; }
  function mountBar() {
    const host = document.querySelector('[data-qa-bar]');
    const chips = document.createElement('div'); chips.className = 'qa-chips'; chips.append(chip(), accountBtn(), bugBtn());
    if (host) { host.classList.add('qa-bar'); host.appendChild(chips); return; }
    const back = document.querySelector('a.back');
    if (back) { const bar = document.createElement('div'); bar.className = 'qa-bar'; back.replaceWith(bar); bar.append(back, chips); return; }
    chips.style.cssText = 'position:fixed;right:max(12px,env(safe-area-inset-right,0px));bottom:max(12px,env(safe-area-inset-bottom,0px));z-index:9999';
    document.body.appendChild(chips);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountBar); else mountBar();
  addEventListener('storage', e => { if (e.key === KEY) emit(); });
  let lastShown = null;
  setInterval(() => { if (!signedIn()) write(read()); const n = tokens(); if (n !== lastShown) { lastShown = n; emit(); } }, 5000);
  setInterval(() => { if (signedIn() && !document.hidden) refreshAccount(); }, 120000);

  window.Arcade = {
    insertCoin, tokens, reportBug, openShop, shopInfo, sendMessage,
    get userEmail() { return (acct.user && acct.user.email) || ''; }, coinSVG, submitScore, topScores, signIn: () => signIn(), accountMenu, toast,
    onChange: f => listeners.push(f),
    get freePlay() { return freePlay; }, get maxTokens() { return signedIn() ? FREE_CAP : GUEST_CAP; }, get refillMinutes() { return CONFIG.refillMinutes; },
    get isAdmin() { return isAdmin(); }, nextTokenIn, fmtTokens, fmtWait,
    get accountsOn() { return true; }, get signedIn() { return signedIn(); }, get playerName() { return signedIn() ? displayName() : null; },
    games: [
      ['back-it-in', 'Back It In'],       ['stack-shack', 'Stack Shack'], ['prairie-schooner', 'Prairie Schooner'], ['glitch-grid', 'Glitch Grid'], ['sunset-circuit', 'Sunset Circuit'],
      ['spore-storm', 'Spore Storm'], ['rascal-road', 'Rascal Road'], ['iron-treads', 'Iron Treads'], ['starfall', 'Starfall'], ['ridgeline', 'Ridgeline'], ['driftrock', 'Driftrock'], ['lifeline', 'Lifeline'], ['canopy-run', 'Canopy Run'], ['spring-brawl', 'Spring Brawl'], ['hive-swarm', 'Hive Swarm'], ['starting-blocks', 'Starting Blocks'], ['burrow-bash', 'Burrow Bash'], ['marsh-shot', 'Marsh Shot'], ['brickwave', 'Brickwave'], ['bunker-line', 'Bunker Line'], ['soft-landing', 'Soft Landing'], ['cube-hop', 'Cube Hop'], ['fenceline', 'Fenceline'], ['lightline', 'Lightline']
    ]
  };
})();
