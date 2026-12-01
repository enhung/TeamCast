import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HOST,
  createStaticServer,
  handleRequest,
  isLoopback,
} from '../scripts/serve.mjs';

const PUBLIC_ROOT = fileURLToPath(new URL('./fixtures/serve/public', import.meta.url));
const SECRET = 'TOP SECRET';

function request(port, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

async function start(root = PUBLIC_ROOT) {
  const server = createStaticServer(root);
  await new Promise((resolve) => server.listen(0, HOST, resolve));
  return server;
}

async function stop(server) {
  await new Promise((resolve) => server.close(resolve));
}

/** Send the request line verbatim so the client cannot normalize the path. */
function rawRequest(port, path) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
    });
    let raw = '';
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    socket.on('end', () => {
      const [head] = raw.split('\r\n\r\n');
      const status = Number(head.split(' ')[1]);
      resolve({ status, body: raw });
    });
    socket.on('error', reject);
  });
}

test('dev server binds to 127.0.0.1 and identifies loopback peers', async (t) => {
  const server = await start();
  t.after(() => stop(server));
  assert.equal(server.address().address, '127.0.0.1');
  assert.equal(HOST, '127.0.0.1');
  assert.equal(isLoopback('127.0.0.1'), true);
  assert.equal(isLoopback('::1'), true);
  assert.equal(isLoopback('::ffff:127.0.0.1'), true);
  assert.equal(isLoopback('172.16.0.2'), false);
  assert.equal(isLoopback('10.0.0.5'), false);
  assert.equal(isLoopback(undefined), false);
});

test('non-loopback remoteAddress is rejected with 403', async () => {
  const response = {
    status: 0,
    body: '',
    headersSent: false,
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
    },
    end(body) {
      this.body = body;
    },
  };
  await handleRequest(
    { method: 'GET', url: '/hello.txt', socket: { remoteAddress: '203.0.113.10' } },
    response,
    PUBLIC_ROOT,
  );
  assert.equal(response.status, 403);
  assert.match(response.body, /Forbidden/);
  assert.doesNotMatch(response.body, /hello from the public root/);
});

test('encoded traversal attempts never read outside the public root', async (t) => {
  const server = await start();
  t.after(() => stop(server));
  const { port } = server.address();

  const attempts = [
    '/..%2Fpublic-private%2Fsecret.txt',
    '/..%252Fpublic-private%252Fsecret.txt',
    '/%2e%2e%2fpublic-private%2fsecret.txt',
    '/%2E%2E/public-private/secret.txt',
    '/..%5cpublic-private%5csecret.txt',
    '/%c0%ae%c0%ae/public-private/secret.txt',
    '/....//public-private/secret.txt',
    '/../public-private/secret.txt',
    '/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/hello.txt%00.png',
    '/hello.txt%00',
  ];

  for (const path of attempts) {
    const res = await rawRequest(port, path);
    const expected = path === '/....//public-private/secret.txt' ? 404 : 403;
    assert.equal(res.status, expected, `${path} returned ${res.status}`);
    assert.doesNotMatch(res.body, /TOP SECRET/, `${path} leaked the secret`);
    assert.doesNotMatch(res.body, /root:/, `${path} leaked /etc/passwd`);
  }
});

test('normal files inside the public root are still served', async (t) => {
  const server = await start();
  t.after(() => stop(server));
  const { port } = server.address();

  const index = await request(port, '/');
  assert.equal(index.status, 200);
  assert.match(index.body, /PUBLIC OK/);

  const hello = await request(port, '/hello.txt');
  assert.equal(hello.status, 200);
  assert.match(hello.body, /hello from the public root/);

  const config = await request(port, '/config.js');
  assert.equal(config.status, 200);
  assert.match(config.body, /no config\.js/);

  const head = await request(port, '/hello.txt', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
});

test('symlinks pointing outside the root are refused', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teamcast-serve-'));
  const publicDir = join(dir, 'public');
  await mkdir(publicDir);
  await writeFile(join(dir, 'outside.txt'), 'OUTSIDE SECRET');
  await symlink(join(dir, 'outside.txt'), join(publicDir, 'link.txt'));
  await symlink(join(dir, 'outside.txt'), join(publicDir, 'config.js'));

  const server = await start(publicDir);
  t.after(async () => {
    await stop(server);
    await rm(dir, { recursive: true, force: true });
  });
  const { port } = server.address();

  const res = await request(port, '/link.txt');
  assert.equal(res.status, 403);
  assert.doesNotMatch(res.body, /OUTSIDE SECRET/);

  // config.js may only fall back to the empty demo config when it is truly
  // missing; a rejected symlink must not be masked as a 200.
  const config = await request(port, '/config.js');
  assert.equal(config.status, 403);
  assert.doesNotMatch(config.body, /OUTSIDE SECRET/);
});

test('unsupported methods are rejected', async (t) => {
  const server = await start();
  t.after(() => stop(server));
  const { port } = server.address();
  const res = await request(port, '/hello.txt', 'POST');
  assert.equal(res.status, 405);
});
