import { type PersonRole, ROLE_LABELS } from '../src/shared/roles.ts';
import { check } from './check.ts';
import { expect, settle, test } from './test.ts';

// The server signs in an administrator here, so only the answer about the role is replaced. test/roles.test.ts tests what each role gets.
for (const role of ['limited', 'reader', 'incident'] as const satisfies PersonRole[]) {
  test(`the pages of the role ${role}`, async ({ page, isMobile }, { project }) => {
    await page.route('**/api/me', async (route) => route.fulfill({ json: { kind: 'person', role, actor: 'blair@example.com', method: 'email' } }));
    await page.goto('/connections/docs-reader');
    await expect(page.getByText(`Your role: ${ROLE_LABELS[role]}`)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Edit/ })).toHaveCount(0);
    await settle(page);
    await check(page, `role-${role}`, isMobile, project.name);
    await page.goto('/fill-in');
    await expect(page.getByRole('heading', { level: 1, name: "Your role can't open this page" })).toBeVisible();
    await settle(page);
    await check(page, `role-${role}-refused`, isMobile, project.name);
  });
}
