// Runs the whole app on any machine with Node: the API plus the site.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { createApp } from './app.js'
import { nodeHandler } from './node.js'

const ROOT = path.resolve('.')
// Only the site itself is public: not the server, the database files or anything hidden.
const PUBLIC = /^\/(index\.html$|(assets|games|leaderboards|contact|legal)\/)/
const APP_PAGES = ['/', '/confirm', '/reset'] // links in emails open the home page
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' }
const api = nodeHandler(createApp())

async function site(req, res) {
  const { pathname, search } = new URL(`http://x${req.url}`) // not a base URL: "//" would be read as a host
  let name = '/index.html'
  try {
    if (!APP_PAGES.includes(pathname)) name = path.posix.normalize(decodeURIComponent(pathname))
    if (name.endsWith('/')) name += 'index.html'
    const file = path.join(ROOT, name)
    if (!PUBLIC.test(name) || /\/\./.test(name)) throw new Error('not public')
    const info = await stat(file)
    if (info.isDirectory()) { res.writeHead(302, { Location: `${name}/${search}` }).end(); return }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin' })
    createReadStream(file).on('error', () => res.destroy()).pipe(res)
  } catch { res.writeHead(404).end('Not found') }
}

const port = Number(process.env.PORT) || 3000
http.createServer((req, res) => {
  Promise.resolve(/^\/api(\/|\?|$)/.test(req.url) ? api(req, res) : site(req, res))
    .catch((e) => { console.error(e.message); if (!res.headersSent) res.writeHead(500); res.end() })
}).listen(port, () => console.log(`listening on port ${port}`))
