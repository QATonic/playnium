import { createElement as h, Suspense, useState, type ComponentType } from 'react';

export interface AddButtonProps { onAdd: () => void }

/** The button inside the boundary. The server renders it directly; the client loads it lazily. */
export function AddButton({ onAdd }: AddButtonProps) {
  return h('button', { id: 'add', onClick: onAdd }, 'Add item');
}

/**
 * Selective hydration (X-S08): the list's state lives outside the Suspense boundary, the
 * button inside it. `Button` is `AddButton` on the server and a `lazy()` wrapper of it in the
 * page, so the server HTML is complete while the page's boundary waits for its chunk.
 */
export function SuspenseApp({ Button }: { Button: ComponentType<AddButtonProps> }) {
  const [items, setItems] = useState<string[]>([]);
  return h('main', null,
    h('h1', null, 'React SSR with Suspense'),
    h(Suspense, { fallback: h('p', { id: 'loading' }, 'Loading…') },
      h(Button, { onAdd: () => setItems((list) => [...list, `Item ${list.length + 1}`]) })),
    h('ul', { id: 'items' }, items.map((text) => h('li', { key: text }, text))),
  );
}
