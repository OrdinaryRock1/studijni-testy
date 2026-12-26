import { useEffect } from 'react';

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';
/** Tlačítko vypnuté po dobu práce (export, kontrola) se do této doby zpravidla zapne. */
const WAIT_MS = 1500;

const visible = (el: HTMLElement) => el.checkVisibility?.({ visibilityProperty: true }) ?? true;
/** Po programovém přesunu Firefox obrys sám nenakreslí. */
const show = (el: HTMLElement) => el.focus({ focusVisible: true } as FocusOptions);
const usable = (el: HTMLElement) => el.isConnected && !el.matches(':disabled') && visible(el);

/**
 * Prvek s fokusem může zmizet nebo se vypnout (poslední úloha, smazaný pokus, odevzdání). Fokus by
 * spadl na stránku a klávesnice by začínala od začátku. Dočasně vypnutý prvek dostane fokus zpět;
 * jinak se přesune na nejbližší použitelný ovládací prvek ve stejné části, jinak na nadpis stránky.
 */
export function useFocusRescue() {
  useEffect(() => {
    /** Poslední prvek s fokusem mimo dialog, tedy i ten, který dialog otevřel. */
    let last: HTMLElement | null = null;
    let ancestors: HTMLElement[] = [];
    /** Fokus se má vrátit (prvek byl vypnutý nebo mezitím byl otevřený dialog). */
    let owed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      owed = false;
      clearTimeout(timer);
      timer = undefined;
    };

    const rescue = (gaveUp = false) => {
      const active = document.activeElement;
      if (!last || document.querySelector('dialog[open]')) return;
      if (active !== last && active !== document.body) return;
      if (usable(last)) {
        const back = owed && active === document.body;
        settle();
        if (back) show(last);
        return;
      }
      if (last.isConnected && last.matches(':disabled') && visible(last) && !gaveUp) {
        owed = true;
        timer ??= setTimeout(() => {
          timer = undefined;
          rescue(true);
        }, WAIT_MS);
        return;
      }
      // Jen blízké okolí; dál už by fokus skočil na nesouvisející ovládací prvek.
      let target = ancestors
        .slice(0, 3)
        .filter((a) => a.isConnected)
        .flatMap((a) => [...a.querySelectorAll<HTMLElement>(FOCUSABLE)])
        .find(usable);
      if (!target) {
        target = document.querySelector<HTMLElement>('main h1') ?? undefined;
        if (target) target.tabIndex = -1;
      }
      // Stránka se může teprve načítat: poslední prvek zůstane a zkusí se to po další změně.
      if (!target) return;
      settle();
      last = null;
      show(target);
    };

    const remember = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement)) return;
      if (event.target.closest('dialog')) {
        owed = true;
        return;
      }
      settle();
      last = event.target;
      ancestors = [];
      for (let el = last.parentElement; el && el.id !== 'obsah'; el = el.parentElement)
        ancestors.push(el);
    };
    // Kliknutí jinam je záměr uživatele: nic se nevrací.
    const forget = () => settle();

    const observer = new MutationObserver(() => rescue());
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'class', 'open'],
    });
    document.addEventListener('focusin', remember);
    document.addEventListener('pointerdown', forget);
    return () => {
      settle();
      observer.disconnect();
      document.removeEventListener('focusin', remember);
      document.removeEventListener('pointerdown', forget);
    };
  }, []);
}
