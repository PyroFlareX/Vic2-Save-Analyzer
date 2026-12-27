'use strict';

const assert = require('node:assert/strict');

async function main() {
  const worker = (await import('../worker.mjs')).default;
  const kv = new Map();
  const env = {
    SHARES: {
      async put(key, value, options) {
        kv.set(key, { value: value.slice(0), options });
      },
      async get(key, options) {
        const entry = kv.get(key);
        if (!entry) return null;
        return options?.type === 'arrayBuffer' ? entry.value : entry.value;
      },
    },
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        return new Response(`asset:${url.pathname}`, { status: 200 });
      },
    },
  };

  const payload = new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3]);
  const post = await worker.fetch(new Request('https://vic2save.thelongcentury.com/api/share', {
    method: 'POST',
    headers: { 'content-type': 'application/gzip' },
    body: payload,
  }), env);
  assert.equal(post.status, 201, 'share POST status');
  const created = await post.json();
  assert.match(created.id, /^[A-Za-z0-9_-]{12,32}$/, 'share id format');
  assert.equal(created.expiresIn, 604800, 'share TTL');
  const stored = kv.get(created.id);
  assert.ok(stored, 'share stored in KV');
  assert.equal(stored.options.expirationTtl, 604800, 'KV TTL option');
  assert.deepEqual(new Uint8Array(stored.value), payload, 'KV stores gzip bytes');

  const get = await worker.fetch(new Request(`https://vic2save.thelongcentury.com/api/share/${created.id}`), env);
  assert.equal(get.status, 200, 'share GET status');
  assert.equal(get.headers.get('content-type'), 'application/gzip', 'share GET content type');
  assert.equal(get.headers.get('cache-control'), 'no-store', 'share GET cache policy');
  assert.deepEqual(new Uint8Array(await get.arrayBuffer()), payload, 'share GET payload');

  const invalid = await worker.fetch(new Request('https://vic2save.thelongcentury.com/api/share/bad'), env);
  assert.equal(invalid.status, 400, 'invalid share id');
  const missing = await worker.fetch(new Request('https://vic2save.thelongcentury.com/api/share/AAAAAAAAAAAA'), env);
  assert.equal(missing.status, 404, 'missing share id');
  const empty = await worker.fetch(new Request('https://vic2save.thelongcentury.com/api/share', {
    method: 'POST',
    body: new Uint8Array(),
  }), env);
  assert.equal(empty.status, 400, 'empty share payload rejected');
  const tooLarge = await worker.fetch(new Request('https://vic2save.thelongcentury.com/api/share', {
    method: 'POST',
    headers: { 'content-type': 'application/gzip', 'content-length': '9000000' },
    body: payload,
  }), env);
  assert.equal(tooLarge.status, 413, 'oversized share payload rejected');

  const asset = await worker.fetch(new Request('https://vic2save.thelongcentury.com/styles.css'), env);
  assert.equal(asset.status, 200, 'static asset fallback status');
  assert.equal(await asset.text(), 'asset:/styles.css', 'static asset fallback body');

  console.log('Share Worker tests passed.');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
