import { gzip } from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

/** Below this an answer goes as it is: compressing it costs more than it saves. */
const SMALL = 1024;

/**
 * Compresses the API's answers when the caller accepts gzip. A year of documents is a few megabytes of JSON
 * and about an eighth of that compressed, which a branch on the network, or a slow one, feels at once.
 * The answer is gathered whole (the API answers in one piece, not streamed) and compressed off the main thread.
 */
export function gzipResponses(req: Request, res: Response, next: NextFunction) {
  if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) { next(); return; }
  const chunks: Buffer[] = [];
  const write = res.write.bind(res) as (...args: unknown[]) => boolean;
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  const take = (chunk: unknown, encoding?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
  };
  res.write = ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
    take(chunk, encoding);
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') (done as () => void)();
    return true;
  }) as typeof res.write;
  res.end = ((chunk?: unknown, encoding?: unknown, callback?: unknown) => {
    take(chunk, encoding);
    const done = [chunk, encoding, callback].find((x) => typeof x === 'function') as (() => void) | undefined;
    const body = Buffer.concat(chunks);
    const plain = () => { if (!res.headersSent) res.setHeader('Content-Length', body.length); end(body, done); };
    if (body.length < SMALL || res.headersSent || res.getHeader('Content-Encoding')) { plain(); return res; }
    gzip(body, (error, packed) => {
      if (error || res.headersSent) { plain(); return; }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Length', packed.length);
      res.setHeader('Vary', 'Accept-Encoding');
      end(packed, done);
    });
    return res;
  }) as typeof res.end;
  next();
}
