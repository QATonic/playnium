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
