import { type Page, test as base, expect } from '@playwright/test';
import type { MapAnswer, SourceReport } from '../src/shared/api.ts';

export { expect };
export const PAGES = {
  vendors: '/', systems: '/systems', vendor: '/vendors/parentco', system: '/systems/desk', connection: '/connections/docs-reader', lookup: '/lookup', 'fill-in': '/fill-in', top: '/top',
};

/** Waits until nothing loads anymore. */
export const settle = async (page: Page) => {
  await expect(page.getByText(/^Data collected 2 Jan 2026$/)).toBeVisible();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
};

/** Adds reports of a source to what the pages load. */
export const withReports = (page: Page, reportsOf: (map: MapAnswer) => SourceReport[]) => page.route(/\/api\/(map|lookup)$/, async (route) => {
  const map = await (await route.fetch({ url: new URL('/api/map', route.request().url()).href, method: 'GET' })).json() as MapAnswer;
  const answer = await (await route.fetch()).json() as MapAnswer;
  await route.fulfill({ json: { ...answer, reports: [...answer.reports, ...reportsOf(map)] } });
});

/** Opens pages, and fails a test if one breaks a rule that holds everywhere. */
export const test = base.extend<{ allowed: { problems: RegExp[] }; watch: void }>({
  baseURL: async ({}, use) => use(process.env.E2E_URL),
  /** What a test causes on purpose, such as a request that it blocks. */
  allowed: async ({}, use) => use({ problems: [] }),
  watch: [async ({ context, page, baseURL, allowed }, use) => {
    const problems: string[] = [];
    context.on('console', (message) => problems.push(`console: ${message.text()}`));
    page.on('pageerror', (error) => problems.push(`error: ${error.message}`));
    context.on('request', (request) => {
      const { origin, protocol } = new URL(request.url());
      if (origin !== baseURL && protocol !== 'data:' && protocol !== 'blob:') problems.push(`request: ${request.url()}`);
    });
    await context.exposeBinding('reportViolation', (_, text: string) => { problems.push(`content security policy: ${text}`); });
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        (window as unknown as { reportViolation: (text: string) => void }).reportViolation(`${event.violatedDirective} ${event.blockedURI}`);
      });
    });
    await use();
    if (page.url().startsWith(baseURL!)) {
      expect(await page.evaluate(async () => ({ local: { ...localStorage }, session: { ...sessionStorage }, databases: await indexedDB.databases(), caches: await caches.keys(), cookies: document.cookie })), 'nothing is stored')
        .toEqual({ local: {}, session: {}, databases: [], caches: [], cookies: '' });
    }
    expect(problems.filter((problem) => !allowed.problems.some((expected) => expected.test(problem)))).toEqual([]);
  }, { auto: true }],
});
