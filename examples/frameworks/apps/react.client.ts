import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { App } from './react.js';
import { gate } from './gate.js';

void gate().then((ok) => { if (ok) hydrateRoot(document.getElementById('root')!, createElement(App)); });
