import { createSSRApp, h, ref } from 'vue';

/** Rendered on the server with vue/server-renderer, hydrated in the page with mount(). */
export function createApp() {
  return createSSRApp({
    setup() {
      const items = ref<string[]>([]);
      return () => h('main', [
        h('h1', 'Vue SSR'),
        h('button', { id: 'add', onClick: () => items.value.push(`Item ${items.value.length + 1}`) }, 'Add item'),
        h('ul', { id: 'items' }, items.value.map((text) => h('li', { key: text }, text))),
      ]);
    },
  });
}
