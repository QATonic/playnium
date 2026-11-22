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

// Shared-backend scenario. Items live per tenant, chosen by the `X-Tenant` header; without
// the header every caller lands in one shared tenant, which is how parallel workers collide.
const SHARED_TENANT = 'shared';
// No prototype: a tenant named `constructor` must be a plain key.
const items: Record<string, string[]> = Object.create(null);
const created: Record<string, number> = Object.create(null);
const cleaned: Record<string, number> = Object.create(null);
const tenantOf = (header: string | string[] | undefined) =>
  typeof header === 'string' && /^[\w-]{1,80}$/.test(header) ? header : SHARED_TENANT;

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
    case '/api/_stats': return json({ logins, attempts, created, cleaned });

    // A tenant's rows. GET lists them, POST {name} appends one, DELETE empties the tenant.
    case '/api/items': {
      const tenant = tenantOf(req.headers['x-tenant']);
      if (req.method === 'GET') return json({ tenant, items: items[tenant] ?? [] });
      if (req.method === 'DELETE') { items[tenant] = []; return json({ tenant, items: [] }); }
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      let body = '';
      req.on('data', (chunk) => { if (body.length < 10_000) body += chunk; });
      req.on('end', () => {
        let name: unknown;
        try { name = (JSON.parse(body) as { name?: unknown }).name; } catch { /* rejected below */ }
        if (typeof name !== 'string' || !name) { res.writeHead(400); res.end(); return; }
        (items[tenant] ??= []).push(name);
        json({ tenant, items: items[tenant] });
      });
      return;
    }
    // Tenant lifecycle, counted so a test can prove a hook ran. POST creates (409 if the
    // tenant already exists: two workers must never get the same one), DELETE removes.
    case '/api/tenants': {
      const tenant = tenantOf(req.headers['x-tenant']);
      if (tenant === SHARED_TENANT) { res.writeHead(400); res.end(); return; }
      if (req.method === 'POST') {
        if (created[tenant]) { res.writeHead(409); res.end(); return; }
        created[tenant] = 1;
        items[tenant] = [];
        return json({ tenant });
      }
      if (req.method === 'DELETE') {
        delete items[tenant];
        cleaned[tenant] = (cleaned[tenant] ?? 0) + 1;
        return json({ tenant });
      }
      res.writeHead(405); res.end(); return;
    }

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
