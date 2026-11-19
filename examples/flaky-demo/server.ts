/**
 * Deliberately flaky demo app. Each route reproduces one verified Playwright pain point.
 * Zero dependencies so the eval harness has nothing to break.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4310);
const page = (name: string) => readFileSync(join(here, 'public', name), 'utf8');

// Sign-in scenario. A login is deliberately slow (fixed delay) and counted per user so a
// test can prove how many times it paid for one.
const LOGIN_DELAY_MS = 700;
const DEMO_PASSWORD = 'demo-password';
const logins: Record<string, number> = {};
const attempts: Record<string, number> = {};
const sessionUser = (cookie: string | undefined) => /(?:^|;\s*)session=([\w-]+)/.exec(cookie ?? '')?.[1];

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const html = (body: string) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
  const json = (body: unknown, delay = 0) => setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }, delay);

  switch (url.pathname) {
    case '/': return html(page('index.html'));
    case '/hydration': return html(page('hydration.html'));
    case '/busy-network': return html(page('busy-network.html'));
    case '/duplicates': return html(page('duplicates.html'));
    case '/fetch-replaced': return html(page('fetch-replaced.html'));
    case '/foreign-global': return html(page('foreign-global.html'));
    case '/login': return html(page('login.html'));
    case '/dashboard': {
      const user = sessionUser(req.headers.cookie);
      if (!user) { res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' }); res.end('<h1>Not signed in</h1>'); return; }
      return html(page('dashboard.html').replace('{{user}}', user));
    }
    case '/api/login': {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      let body = '';
      req.on('data', (chunk) => { if (body.length < 10_000) body += chunk; });
      req.on('end', () => setTimeout(() => {
        let creds: { user?: unknown; password?: unknown } = {};
        try { creds = JSON.parse(body); } catch { /* treated as bad credentials */ }
        const user = typeof creds.user === 'string' && /^[\w-]{1,64}$/.test(creds.user) ? creds.user : null;
        if (user) attempts[user] = (attempts[user] ?? 0) + 1;
        if (!user || creds.password !== DEMO_PASSWORD) {
          res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false }));
          return;
        }
        logins[user] = (logins[user] ?? 0) + 1;
        res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': `session=${user}; Path=/; HttpOnly; SameSite=Lax` });
        res.end(JSON.stringify({ ok: true }));
      }, LOGIN_DELAY_MS));
      return;
    }
    // Login calls per user since the server started: successful ones, and all of them.
    case '/api/_stats': return json({ logins, attempts });

    // Slow API that the busy-network page renders from.
    case '/api/data': return json({ rows: ['alpha', 'beta', 'gamma'] }, 800);
    // Fast heartbeat the page polls forever — this alone defeats networkidle.
    case '/api/heartbeat': return json({ ok: true, t: Date.now() }, 30);
    // Never answers. Only /foreign-global uses it: a request that stays pending forever.
    case '/api/never': return;
    // SSE stream — never closes; networkidle never fires.
    case '/events': {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const timer = setInterval(() => res.write(`data: ${Date.now()}\n\n`), 1000);
      req.on('close', () => clearInterval(timer));
      return;
    }
    default:
      res.writeHead(404); res.end('not found');
  }
});

server.listen(PORT, () => console.log(`flaky-demo listening on http://localhost:${PORT}`));
