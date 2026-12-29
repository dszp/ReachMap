import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { Readable } from 'node:stream';
import { type Services, handle } from '../../server/handle.ts';
import { refusal } from '../../server/refusal.ts';

const SECOND = 1000;

/**
 * Answers requests over HTTP. `publicUrl` is the app's own address: the address in a request is never used,
 * because the sender chooses it.
 */
export function toServer(services: Services, publicUrl: string): Server {
  const answer = async (incoming: IncomingMessage, outgoing: ServerResponse) => {
    // For the health check of a container. It is before the sign-in, so it says nothing about the data or the version.
    if (incoming.url === '/health' && incoming.method === 'GET') {
      outgoing.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end('ok');
      return;
    }
    const request = toRequest(incoming, publicUrl);
    const response = request ? await handle(request, services) : refusal(new Request(publicUrl));
    const body = Buffer.from(await response.arrayBuffer());
    const headers = Object.fromEntries(response.headers);
    // Someone who is refused is answered before their body is read. The rest of it is not waited for.
    if (!incoming.complete) headers.connection = 'close';
    if (incoming.method !== 'HEAD') headers['content-length'] = String(body.length);
    outgoing.writeHead(response.status, headers).end(body, () => { if (!incoming.complete) incoming.destroy(); });
  };
  const server = createServer({
    // The cookies and the signed token of Access come to several thousand characters.
    maxHeaderSize: 64 * 1024, headersTimeout: 10 * SECOND, requestTimeout: 30 * SECOND, keepAliveTimeout: 65 * SECOND,
  }, (incoming, outgoing) => {
    // A request that was sent before the last one was answered has no socket yet. Browsers and cloudflared don't do that,
    // and thousands of them on one connection would fill the memory.
    if (!outgoing.socket) {
      incoming.socket.destroy();
      return;
    }
    incoming.on('error', () => {}); // The sender went away.
    answer(incoming, outgoing).catch(() => {
      console.error({ event: 'answer-failed' });
      outgoing.destroy();
    });
  });
  server.maxConnections = 1000;
  return server;
}

/** The request in the form that the app reads, or undefined for one that no browser or agent sends. */
function toRequest(incoming: IncomingMessage, publicUrl: string): Request | undefined {
  const { url = '', method = '', rawHeaders } = incoming;
  if (!url.startsWith('/')) return undefined; // a whole address, which is for a proxy
  try {
    // Every header as it was sent. Node keeps only the first of some, and joins others.
    const headers = new Headers();
    for (let i = 0; i < rawHeaders.length; i += 2) headers.append(rawHeaders[i]!, rawHeaders[i + 1]!);
    const hasBody = method !== 'GET' && method !== 'HEAD';
    return new Request(publicUrl + url, { method, headers, ...(hasBody && { body: Readable.toWeb(incoming) as ReadableStream, duplex: 'half' }) });
  } catch {
    return undefined; // such as the method TRACE
  }
}
