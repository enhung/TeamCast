#!/usr/bin/env node
/**
 * Minimal static file server for local development and tests.
 *
 * Security notes:
 *  - binds to 127.0.0.1 only and rejects non-loopback peers
 *  - decodes the request path repeatedly (rejecting invalid escapes with 400),
 *    rejects NUL/backslashes, and refuses any `..` segment
 *  - resolves the final path (including symlinks) and requires it to stay
 *    inside the public root
 *
 * Usage: npm start [-- --port 4173] [--root ./public]
 */

import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST = '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function isLoopback(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function send(res, status, body, headers = {}) {
  if (!res.headersSent) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  }
  res.end(body);
}

/**
 * Decode a raw URL path until it stops changing (catches double encoding),
 * then reject dangerous bytes/segments and normalize.
 */
export function decodeRequestPath(rawPath) {
  if (typeof rawPath !== 'string') throw new HttpError(403, 'Forbidden');
  let value = rawPath;
  for (let round = 0; round < 6; round += 1) {
    let next;
    try {
      next = decodeURIComponent(value);
    } catch {
      throw new HttpError(403, 'Forbidden');
    }
    if (next === value) {
      if (value.includes('\0') || value.includes('\\')) {
        throw new HttpError(403, 'Forbidden');
      }
      if (!value.startsWith('/')) value = `/${value}`;
      if (value.split('/').some((segment) => segment === '..')) {
        throw new HttpError(403, 'Forbidden');
      }
      return posix.normalize(value);
    }
    value = next;
  }
  // Still changing after six rounds: treat as an evasion attempt.
  throw new HttpError(403, 'Forbidden');
}

/**
 * Map an already-decoded path to a real file inside `root`, following
 * symlinks only if the final target is still inside the root.
 */
export async function resolvePublicFile(root, decodedPath) {
  const rootAbs = resolve(root);
  const target = resolve(rootAbs, `.${decodedPath}`);
  const rootPrefix = rootAbs.endsWith(sep) ? rootAbs : `${rootAbs}${sep}`;
  if (target === rootAbs || !target.startsWith(rootPrefix)) {
    throw new HttpError(403, 'Forbidden');
  }

  let realRoot;
  let realTarget;
  try {
    realRoot = await realpath(rootAbs);
    realTarget = await realpath(target);
  } catch {
    throw new HttpError(404, 'Not found');
  }
  const realPrefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (!realTarget.startsWith(realPrefix)) throw new HttpError(403, 'Forbidden');

  let info;
  try {
    info = await stat(realTarget);
  } catch {
    throw new HttpError(404, 'Not found');
  }
  if (info.isDirectory()) throw new HttpError(403, 'Forbidden');
  return realTarget;
}

export async function handleRequest(req, res, root = resolve('.')) {
  if (!isLoopback(req.socket?.remoteAddress)) {
    send(res, 403, 'Forbidden');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }

  try {
    const rawPath = String(req.url ?? '/').split('?')[0];
    let decoded = decodeRequestPath(rawPath);
    if (decoded === '/' || decoded === '') decoded = '/index.html';

    if (decoded === '/config.js') {
      try {
        const file = await resolvePublicFile(root, decoded);
        const content = await readFile(file);
        send(res, 200, req.method === 'HEAD' ? undefined : content, {
          'Content-Type': TYPES['.js'],
          'Cache-Control': 'no-store',
        });
      } catch (error) {
        // Only "not found" may fall back to an empty demo config. Rejected
        // paths (traversal/symlink escape) must surface 403/404 instead.
        if (error instanceof HttpError && error.status !== 404) throw error;
        send(res, 200, req.method === 'HEAD' ? undefined : '// no config.js — demo mode\n', {
          'Content-Type': TYPES['.js'],
          'Cache-Control': 'no-store',
        });
      }
      return;
    }

    const file = await resolvePublicFile(root, decoded);
    const body = await readFile(file);
    send(res, 200, req.method === 'HEAD' ? undefined : body, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 404;
    const message =
      status === 403
        ? 'Forbidden'
        : status === 405
          ? 'Method not allowed'
          : status === 404
            ? 'Not found'
            : 'Internal server error';
    send(res, status, message);
  }
}

export function createStaticServer(root = resolve('.')) {
  return createServer((req, res) => {
    handleRequest(req, res, root).catch(() => {
      send(res, 500, 'Internal server error');
    });
  });
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMain()) {
  const root = resolve(
    process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1] : '.',
  );
  const portArg = process.argv.indexOf('--port');
  const port = Number(portArg > -1 ? process.argv[portArg + 1] : (process.env.PORT ?? 4173));
  const server = createStaticServer(root);
  server.listen(port, HOST, () => {
    console.log(`TeamCast dev server (loopback only): http://${HOST}:${port}/`);
  });
}
