// The Angular CLI defines ngServerMode=true and ngDevMode=false when it builds a server bundle;
// this example runs server.ts through tsx, so it sets the same globals before any Angular
// module loads (X-S09). Set up front, not left to platformServer: it resets an ngServerMode
// it set itself when a platform is destroyed, which concurrent renders could trip over.
const g = globalThis as { ngServerMode?: boolean; ngDevMode?: boolean };
g.ngServerMode = true;
g.ngDevMode = false;
