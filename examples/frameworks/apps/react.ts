import { createElement as h, useState } from 'react';

/** Rendered on the server with react-dom/server, hydrated in the page with hydrateRoot. */
export function App() {
  const [items, setItems] = useState<string[]>([]);
  return h('main', null,
    h('h1', null, 'React SSR'),
    h('button', { id: 'add', onClick: () => setItems((list) => [...list, `Item ${list.length + 1}`]) }, 'Add item'),
    h('ul', { id: 'items' }, items.map((text) => h('li', { key: text }, text))),
  );
}
