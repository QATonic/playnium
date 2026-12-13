import '@angular/compiler'; // JIT: before any other Angular module
import { bootstrapApplication, provideClientHydration } from '@angular/platform-browser';
import { mergeApplicationConfig } from '@angular/core';
import { AddItemPage, AppShell, config } from './angular.js';

// The route's chunk is a real module request the server holds until a test releases it
// (`/chunk.js?key=…`); without a key it is served at once.
const key = new URLSearchParams(location.search).get('key') ?? '';
const chunk = `/chunk.js?key=${encodeURIComponent(key)}`;
const app = mergeApplicationConfig(config(() => import(/* @vite-ignore */ chunk).then(() => AddItemPage)), { providers: [provideClientHydration()] });
void bootstrapApplication(AppShell, app);
