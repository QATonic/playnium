import { createApp } from './vue.js';
import { gate } from './gate.js';

void gate().then((ok) => { if (ok) createApp().mount('#app'); });
