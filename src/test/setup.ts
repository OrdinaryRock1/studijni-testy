import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import 'fake-indexeddb/auto';
import { afterEach } from 'vitest';

// Testy nástrojů (`// @vitest-environment node`) nemají DOM; tato příprava se pro ně přeskočí.
if (typeof window !== 'undefined') {
  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove('dark');
    localStorage.clear();
  });

  // jsdom nemá matchMedia ani <dialog>.showModal.
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
  }

  // Minimální polyfill modálního <dialog>; skutečné chování (focus trap, Escape) se ověřuje v prohlížeči.
  if (
    typeof HTMLDialogElement !== 'undefined' &&
    typeof HTMLDialogElement.prototype.showModal !== 'function'
  ) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}

// jsdom `blob:` adresy neumí.
let blobs = 0;
URL.createObjectURL = () => `blob:test/${++blobs}`;
URL.revokeObjectURL = () => {};
