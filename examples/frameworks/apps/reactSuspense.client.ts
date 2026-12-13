import { createElement, lazy } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { AddButton, SuspenseApp } from './reactSuspense.js';

// The boundary's chunk is a real module request the server holds until a test releases it
// (`/chunk.js?key=…`); without a key it is served at once. hydrateRoot runs as soon as this
// bundle does, before `load`: the root is React's at once, the boundary is not.
const key = new URLSearchParams(location.search).get('key') ?? '';
const chunk = `/chunk.js?key=${encodeURIComponent(key)}`;
const Button = lazy(() => import(/* @vite-ignore */ chunk).then(() => ({ default: AddButton })));
hydrateRoot(document.getElementById('root')!, createElement(SuspenseApp, { Button }));
