// The Angular CLI defines ngServerMode=true when it builds a server bundle; this example runs
// server.ts through tsx, so it sets the same global before any Angular module loads (X-S09).
(globalThis as { ngServerMode?: boolean }).ngServerMode = true;
