/**
 * What answers requests to the port that the test runner opens. No test uses it: call.ts calls the
 * real Worker directly. But other programs on a machine can request every new port, and the real
 * Worker would then log a refusal in the middle of a test that compares logs.
 */
export default { fetch: () => new Response(null, { status: 404 }) } satisfies ExportedHandler;
