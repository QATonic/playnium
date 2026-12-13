import '@angular/compiler'; // JIT: no Angular build step in this example
import { Component, provideZonelessChangeDetection, signal, type ApplicationConfig, type Type } from '@angular/core';
import { RouterOutlet, provideRouter, type Routes } from '@angular/router';

/**
 * Angular SSR with a lazy route (X-S09). The root shell hydrates at once; the routed page,
 * which owns the button and the list, is a `loadComponent` route. The server renders it
 * directly; in the page its chunk is a held module request, so it hydrates when the test
 * releases it. Decorators are called as functions: JIT, no compiler plugin needed.
 */
export const AddItemPage = Component({
  selector: 'add-item-page',
  template: `<button id="add" (click)="add($event)">Add item</button>
    <ul id="items">@for (item of items(); track item) {<li>{{ item }}</li>}</ul>`,
})(class AddItemPage {
  items = signal<string[]>([]);
  add(event: Event) {
    // Counted on the button at once: zoneless Angular renders the list after this task, and
    // the evals read the count synchronously (a click that reached no handler leaves none).
    const button = event.currentTarget as HTMLElement;
    button.dataset['clicks'] = String(Number(button.dataset['clicks'] ?? 0) + 1);
    this.items.update((list) => [...list, `Item ${list.length + 1}`]);
  }
}) as Type<unknown>;

export const AppShell = Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `<main><h1>Angular SSR</h1><router-outlet /></main>`,
})(class AppShell {}) as Type<unknown>;

export function config(loadPage: () => Promise<Type<unknown>>): ApplicationConfig {
  const routes: Routes = [{ path: 'angular', loadComponent: loadPage }];
  return { providers: [provideZonelessChangeDetection(), provideRouter(routes)] };
}
