import type { AnyRouter } from '@tanstack/react-router';

/**
 * Keeps the reader's place and focus: Back returns to where a page was left, and opening or closing a sheet
 * doesn't move the page under it. The router can do the first, but it writes to sessionStorage.
 */
export function keepPlace(router: AnyRouter): void {
  const places = new Map<string, number>();
  let left = 0;
  window.history.scrollRestoration = 'manual';
  router.subscribe('onBeforeLoad', ({ fromLocation }) => {
    left = window.scrollY;
    if (fromLocation?.state.__TSR_key) places.set(fromLocation.state.__TSR_key, left);
  });
  // The router scrolls to the top just before this runs.
  router.subscribe('onRendered', ({ fromLocation, toLocation }) => {
    const samePage = fromLocation?.pathname === toLocation.pathname;
    window.scrollTo(0, samePage ? left : places.get(toLocation.state.__TSR_key ?? '') ?? 0);
    // A screen reader and the Tab key then start at the new page.
    if (fromLocation && !samePage) document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
  });
}
