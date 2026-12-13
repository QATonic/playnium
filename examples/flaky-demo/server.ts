/**
 * Deliberately flaky demo app. Each route reproduces one verified Playwright pain point.
 * Zero dependencies so the eval harness has nothing to break.
 */
import { createServer } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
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

// Two-factor scenario (M1-S04). Users named `2fa-…` must also send `code`, an RFC 6238 code
// (SHA-1, 6 digits, 30 s) for the demo secret JBSWY3DPEHPK3PXP. The key is kept as raw bytes and
// checked by its own HMAC code here, so the eval does not grade @playnium/fixtures' `totp`
// with itself. One step either side is accepted, as authenticator servers do for clock skew.
const TOTP_KEY = Buffer.from('48656c6c6f21deadbeef', 'hex'); // base32 JBSWY3DPEHPK3PXP
const totpAt = (step: number) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', TOTP_KEY).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};
const validCode = (code: unknown) => {
  const step = Math.floor(Date.now() / 30_000);
  return typeof code === 'string' && [step - 1, step, step + 1].some((s) => totpAt(s) === code);
};

// Shared-backend scenario. Items live per tenant, chosen by the `X-Tenant` header; without
// the header every caller lands in one shared tenant, which is how parallel workers collide.
const SHARED_TENANT = 'shared';
// No prototype: a tenant named `constructor` must be a plain key.
const items: Record<string, string[]> = Object.create(null);
const created: Record<string, number> = Object.create(null);
const cleaned: Record<string, number> = Object.create(null);
const tenantOf = (header: string | string[] | undefined) =>
  typeof header === 'string' && /^[\w-]{1,80}$/.test(header) ? header : SHARED_TENANT;

// Per-test keys for the hydration and double-submit scenarios, so parallel workers never
// release or count each other's pages.
const keyOf = (url: URL) => {
  const key = url.searchParams.get('key');
  return key && /^[\w-]{1,80}$/.test(key) ? key : null;
};

// Hydration scenario. A page's bundle request is held until the test releases its key, then
// answered after a fixed delay. Either may arrive first.
const HYDRATION_DELAY_MS = 300;
const hydration = new Map<string, { released: boolean; send?: () => void }>();
const releaseBundle = (key: string, send: () => void) => {
  hydration.delete(key);
  setTimeout(send, HYDRATION_DELAY_MS);
};

// Double-submit scenario: orders placed per key, by beacon.
const orders: Record<string, number> = Object.create(null);

// Session-expiry scenario (M1-S02). A session is a server-side token, so the server can end
// it: POST /api/_expire?user=U ends every session of U, as a token timeout would. Scoped to one
// user, not all sessions, so parallel workers (each with its own user) never expire each other.
const sessions = new Map<string, string>(); // token -> user
const sessionToken = (cookie: string | undefined) => /(?:^|;\s*)session=([\w-]+)/.exec(cookie ?? '')?.[1];
// Roles (M1-S03): a user whose name starts with `admin-` is an admin; everyone else a user.
const dashboardFor = (user: string) => page('dashboard.html')
  .replace('{{user}}', user)
  .replace('{{role}}', user.startsWith('admin-') ? 'admin' : 'user')
  .replace('{{panel}}', user.startsWith('admin-') ? '<section id="admin-panel"><h2>Admin panel</h2></section>' : '');
const sessionUser = (cookie: string | undefined) => {
  const token = /(?:^|;\s*)session=([\w-]+)/.exec(cookie ?? '')?.[1];
  return token === undefined ? undefined : sessions.get(token);
};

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
    case '/double-submit': return html(page('double-submit.html'));
    case '/busy-dead': return html(page('busy-dead.html'));
    case '/long-poll': return html(page('long-poll.html'));
    case '/plain-app': return html(page('plain-app.html').replace('{{id}}', url.searchParams.get('id') === 'root' ? 'root' : 'app'));
    case '/framework-shell': return html(page('framework-shell.html').replace('{{markup}}', url.searchParams.get('fw') === 'sveltekit'
      ? '<div style="display: contents"><button id="add">Add item</button><ul id="items"></ul></div><script>__sveltekit_1x2y3z = { base: "" };</script>'
      : url.searchParams.get('route') === '1'
        ? '<app-root ng-version="22.3.3" ngh="0" ng-server-context="ssr"><nav>App</nav><page-route ngh="1"><button id="add">Add item</button><ul id="items"></ul></page-route></app-root>'
        : '<app-root ng-version="22.3.3" ngh="0" ng-server-context="ssr"><button id="add">Add item</button><ul id="items"></ul></app-root>'));
    case '/fingerprint': return html(page('fingerprint.html').replace('{{markup}}', url.searchParams.get('fw') === 'nuxt'
      ? '<div id="__nuxt"><button>Nuxt app</button></div><script>window.__NUXT__ = {};</script>'
      : '<div id="__next"><button>Next app</button></div><script id="__NEXT_DATA__" type="application/json">{"page":"/"}</script>'));
    // A long-poll: answered after 30 s, or dropped when the page goes away.
    case '/api/longpoll': {
      const timer = setTimeout(() => json({ events: [] }), 30_000);
      req.on('close', () => clearTimeout(timer));
      return;
    }
    case '/login': return html(page('login.html'));
    case '/api/hydration/bundle':
    case '/api/hydration/module.js':
    case '/api/hydration/release': {
      const key = keyOf(url);
      if (!key) { res.writeHead(400); res.end(); return; }
      // A demo server: drop stale keys (a page closed before its release) instead of growing.
      if (hydration.size > 10_000) hydration.clear();
      const entry = hydration.get(key) ?? { released: false };
      if (url.pathname === '/api/hydration/module.js') {
        // M1-S09's framework shell: the same gate, answered as the module that hydrates.
        const sendModule = () => { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.__hydrate();'); };
        if (entry.released) releaseBundle(key, sendModule);
        else hydration.set(key, { ...entry, send: sendModule });
        return;
      }
      if (url.pathname === '/api/hydration/bundle') {
        const send = () => json({ hydrate: true });
        if (entry.released) releaseBundle(key, send);
        else hydration.set(key, { ...entry, send });
        return;
      }
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      if (entry.send) releaseBundle(key, entry.send);
      else hydration.set(key, { released: true });
      return json({ released: key });
    }
    case '/api/orders': {
      const key = keyOf(url);
      if (!key) { res.writeHead(400); res.end(); return; }
      if (req.method === 'POST') {
        orders[key] = (orders[key] ?? 0) + 1;
        req.resume(); // the beacon body is not used
        res.writeHead(204); res.end(); return;
      }
      return json({ key, orders: orders[key] ?? 0 });
    }
    case '/dashboard': {
      const user = sessionUser(req.headers.cookie);
      if (!user) { res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' }); res.end('<h1>Not signed in</h1>'); return; }
      return html(dashboardFor(user));
    }
    case '/api/login': {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      let body = '';
      req.on('data', (chunk) => { if (body.length < 10_000) body += chunk; });
      req.on('end', () => setTimeout(() => {
        let creds: { user?: unknown; password?: unknown; code?: unknown } = {};
        try { creds = JSON.parse(body); } catch { /* treated as bad credentials */ }
        const user = typeof creds.user === 'string' && /^[\w-]{1,64}$/.test(creds.user) ? creds.user : null;
        if (user) attempts[user] = (attempts[user] ?? 0) + 1;
        if (!user || creds.password !== DEMO_PASSWORD || (user.startsWith('2fa-') && !validCode(creds.code))) {
          res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false }));
          return;
        }
        logins[user] = (logins[user] ?? 0) + 1;
        const token = randomUUID();
        sessions.set(token, user);
        res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': `session=${token}; Path=/; HttpOnly; SameSite=Lax` });
        res.end(JSON.stringify({ ok: true }));
      }, LOGIN_DELAY_MS));
      return;
    }
    // Signs the caller out (M1-S03): ends this session and clears the cookie, as apps do.
    case '/api/logout': {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      const token = sessionToken(req.headers.cookie);
      if (token) sessions.delete(token);
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    // Ends every session of one user (M1-S02): the next request with their cookie is signed out.
    case '/api/_expire': {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      const user = url.searchParams.get('user');
      let expired = 0;
      for (const [token, owner] of sessions) if (owner === user) { sessions.delete(token); expired++; }
      return json({ user, expired });
    }
    // Signed-out visitors are redirected to the sign-in page, as many apps do instead of a 401.
    case '/account': {
      const user = sessionUser(req.headers.cookie);
      if (!user) { res.writeHead(302, { location: '/login?next=%2Faccount' }); res.end(); return; }
      return html(dashboardFor(user).replaceAll('Dashboard', 'Account'));
    }
    // A page no signed-in demo user may see: 403 is the app's answer, not an expired session.
    case '/forbidden': {
      const user = sessionUser(req.headers.cookie);
      res.writeHead(user ? 403 : 401, { 'content-type': 'text/html; charset=utf-8' });
      res.end(user ? '<h1>Forbidden</h1>' : '<h1>Not signed in</h1>');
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
