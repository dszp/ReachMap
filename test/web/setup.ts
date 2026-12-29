import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';

// A failed request is tried once more after half a second, so "it says that this failed" takes longer than the default.
configure({ asyncUtilTimeout: 4000 });

/** jsdom has no layout. Tests choose the width that the page sees. */
export const screenWidth = { wide: true };

beforeEach(() => {
  screenWidth.wide = true;
  window.matchMedia = ((media: string) => ({ media, matches: screenWidth.wide, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  window.scrollTo = () => {};
  // The chart measures its space. Without a layout there is nothing to report.
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) vi.spyOn(console, level);
});
afterEach(() => {
  cleanup();
  // Nothing from the map may reach the console, and React's warnings are mistakes to fix.
  for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) expect(vi.mocked(console[level]).mock.calls, `console.${level}`).toEqual([]);
  expect(Object.keys(localStorage), 'localStorage').toEqual([]);
  expect(Object.keys(sessionStorage), 'sessionStorage').toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
