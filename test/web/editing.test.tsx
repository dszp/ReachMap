import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { expect, test } from 'vitest';
import { Forms } from '../../src/web/components/forms.tsx';
import { EditingProvider, useOpenForm } from '../../src/web/lib/editing.tsx';
import { meQuery } from '../../src/web/lib/queries.ts';
import { PERSON } from './open.tsx';

/** Reports to the test when it is asked to close, as the answer to a request would. */
let close: (text?: string) => boolean;
function Typing() {
  close = useOpenForm({ isUnsaved: true, isSent: false }).close;
  return <p>The form</p>;
}
/** One place with a form that can go away for a reason of its own, and one that stays. */
function Page() {
  const [hasFirst, setFirst] = useState(true);
  return (
    <EditingProvider>
      <button onClick={() => setFirst(!hasFirst)}>Take the first place away</button>
      {hasFirst && <Forms openers={[{ key: 'first', button: 'Open first', form: () => <Typing /> }]} />}
      <Forms openers={[{ key: 'second', button: 'Open second', form: () => <Typing /> }]} />
    </EditingProvider>
  );
}
const show = async () => {
  const router = createRouter({ routeTree: createRootRoute({ component: Page }), history: createMemoryHistory({ initialEntries: ['/'] }) });
  // Only someone who may edit has the buttons.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(meQuery.queryKey, PERSON);
  render(<StrictMode><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></StrictMode>);
  await screen.findByRole('button', { name: 'Open first' });
};
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const asks = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

test('a form that goes away for any reason is no longer the open one', async () => {
  await show();
  await press('Open first');
  expect(screen.queryByRole('button', { name: 'Open second' }), 'one form at a time').toBeNull();
  expect(asks(), 'its text counts').toBe(true);
  await press('Take the first place away');
  expect(screen.queryByText('The form')).toBeNull();
  expect(asks(), 'nothing is left to lose').toBe(false);
  expect(screen.getByRole('button', { name: 'Open second' }), 'the page works again').toBeTruthy();
});

test('a form can close only itself, and only while it is there', async () => {
  await show();
  await press('Open first');
  const closeFirst = close;
  await press('Take the first place away');
  await press('Open second');
  let result: boolean | undefined;
  act(() => { result = closeFirst('Saved.'); });
  expect(result, 'the first says that it is gone').toBe(false);
  expect(screen.getByText('The form'), 'the second is open').toBeTruthy();
  expect(asks(), 'and its text still counts').toBe(true);
  act(() => { result = close('Saved.'); });
  expect(result, 'the second').toBe(true);
  expect(screen.queryByText('The form')).toBeNull();
  expect(screen.getByText('Saved.')).toBeTruthy();
});
