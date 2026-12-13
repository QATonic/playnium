/**
 * Real React, Vue and Angular server rendering for gotoReady's framework detectors (X-S06,
 * X-S08, X-S09). A separate example from flaky-demo, which stays zero-dependency. Each page is
 * rendered on the server; with ?key=… what it waits for is held until a test posts
 * /api/release: hydration itself on /react and /vue (apps/gate.ts), a lazy chunk
 * (/chunk.js) on /react-suspense and /angular.
 */
import './apps/angularServerMode.js'; // X-S09: before any Angular module
import '@angular/compiler'; // JIT for the Angular page: before any other Angular module
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToString as renderReact } from 'react-dom/server';
import { renderToString as renderVue } from 'vue/server-renderer';
import { App } from './apps/react.js';
import { createApp } from './apps/vue.js';
import { AddButton, SuspenseApp } from './apps/reactSuspense.js';
import { mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { AddItemPage, AppShell, config as angularConfig } from './apps/angular.js';

const PORT = Number(process.env.PORT ?? 4320);

async function bundle(entry: string): Promise<string> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true, write: false, format: 'esm', platform: 'browser', minify: true, target: 'es2022',
    define: {
      'process.env.NODE_ENV': '"production"', ngDevMode: 'false',
      __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
  });
  return result.outputFiles[0]!.text;
}
const scripts = {
  '/react.js': await bundle('./apps/react.client.ts'),
  '/vue.js': await bundle('./apps/vue.client.ts'),
  '/react-suspense.js': await bundle('./apps/reactSuspense.client.ts'),
  '/angular.js': await bundle('./apps/angular.client.ts'),
};

// X-S09: platform-server renders the route with hydration annotations (ngh); the page
// bootstraps with provideClientHydration().
const angularServerConfig = mergeApplicationConfig(angularConfig(() => Promise.resolve(AddItemPage)), { providers: [provideClientHydration(), provideServerRendering()] });
// The Angular CLI inlines the early event contract into index.html when hydration's event
// replay is on (the default): it records clicks made before hydration and replays them after.
const eventContract = readFileSync(createRequire(import.meta.url).resolve('@angular/core/event-dispatch-contract.min.js'), 'utf8');
const renderAngular = (contract: boolean) => renderApplication(
  (context) => bootstrapApplication(AppShell, angularServerConfig, context),
  {
    url: '/angular',
    // At the start of <body>, as the CLI puts it: the record call it gets uses document.body.
    document: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Angular SSR</title>' +
      '<script type="module" src="/angular.js"></script></head><body>' +
      (contract ? `<script type="text/javascript" id="ng-event-dispatch-contract">${eventContract}</script>` : '') +
      '<app-root></app-root></body></html>',
  },
);

const page = (title: string, mount: string, markup: string, script: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<script type="module" src="${script}"></script></head>
<body><div id="${mount}">${markup}</div></body></html>`;

// Per-test gates, so parallel workers never share one.
const gates = new Map<string, { released: boolean; send?: () => void }>();

createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    // A render bug answers 500 instead of an unhandled rejection that stops the server.
    console.error(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}).listen(PORT, '127.0.0.1', () => console.log(`frameworks demo on http://127.0.0.1:${PORT}`));

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const key = url.searchParams.get('key') ?? '';
  const send = (status: number, type: string, body: string) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  switch (url.pathname) {
    case '/': return send(200, 'text/html', '<a href="/react">React</a> <a href="/vue">Vue</a> <a href="/react-suspense">React + Suspense</a> <a href="/angular">Angular</a>');
    case '/react': return send(200, 'text/html', page('React SSR', 'root', renderReact(createElement(App)), '/react.js'));
    case '/vue': return send(200, 'text/html', page('Vue SSR', 'app', await renderVue(createApp()), '/vue.js'));
    // X-S08: the root hydrates at once, the button's Suspense boundary waits for /chunk.js.
    case '/react-suspense': return send(200, 'text/html', page('React SSR with Suspense', 'root', renderReact(createElement(SuspenseApp, { Button: AddButton })), '/react-suspense.js'));
    case '/angular': {
      const html = await renderAngular(url.searchParams.get('contract') !== '0');
      // renderApplication answers '' when the app was destroyed mid-render: never a page.
      return html ? send(200, 'text/html', html) : send(500, 'text/plain', 'Angular render returned nothing');
    }
    case '/react.js':
    case '/vue.js':
    case '/angular.js':
    case '/react-suspense.js': return send(200, 'text/javascript', scripts[url.pathname]);
    // The lazy boundary's chunk: held like /api/gate until /api/release (no key: at once).
    case '/chunk.js':
      if (!key) return send(200, 'text/javascript', 'export {};');
      return hold(key, () => send(200, 'text/javascript', 'export {};'));
    case '/api/gate':
      if (!key) return send(400, 'text/plain', 'key required');
      return hold(key, () => send(200, 'application/json', '{"hydrate":true}'));
    case '/api/release': {
      if (!key) return send(400, 'text/plain', 'key required');
      const entry = gates.get(key) ?? { released: false };
      if (req.method !== 'POST') return send(405, 'text/plain', 'POST only');
      if (entry.send) entry.send();
      else gates.set(key, { released: true });
      return send(200, 'application/json', JSON.stringify({ released: key }));
    }
    default: return send(404, 'text/plain', 'not found');
  }
}

/** Answer now if the key was released already, else when it is. */
function hold(key: string, answer: () => void): void {
  if (gates.size > 10_000) gates.clear(); // a demo server: drop keys of pages closed before release
  const entry = gates.get(key) ?? { released: false };
  const open = () => { gates.delete(key); answer(); };
  if (entry.released) return open();
  gates.set(key, { ...entry, send: open });
}
