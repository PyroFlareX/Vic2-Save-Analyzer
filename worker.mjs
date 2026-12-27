// Cloudflare Worker for Vic2 Save Analyzer.
// Static assets live in ./site and are served through env.ASSETS.
// Optional share links store a gzip-compressed parsed-analysis snapshot in KV
// for seven days. Raw .v2 saves are never uploaded.

const SHARE_TTL = 7 * 24 * 60 * 60; // seconds
const MAX_SHARE_BYTES = 8 * 1024 * 1024;
const SHARE_ID = /^[A-Za-z0-9_-]{12,32}$/;

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function randomShareId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function handleShare(request, env, url) {
  if (request.method === 'POST' && url.pathname === '/api/share') {
    if (!env.SHARES) return jsonResponse({ error: 'Share storage is unavailable.' }, 503);
    const declared = request.headers.get('content-length');
    if (declared && Number(declared) > MAX_SHARE_BYTES) {
      return jsonResponse({ error: 'Share payload is too large.' }, 413);
    }
    let body;
    try {
      body = await request.arrayBuffer();
    } catch {
      return jsonResponse({ error: 'Could not read share payload.' }, 400);
    }
    if (!body.byteLength) return jsonResponse({ error: 'Share payload is empty.' }, 400);
    if (body.byteLength > MAX_SHARE_BYTES) {
      return jsonResponse({ error: 'Share payload is too large.' }, 413);
    }
    const id = randomShareId();
    try {
      await env.SHARES.put(id, body, { expirationTtl: SHARE_TTL });
    } catch {
      return jsonResponse({ error: 'Could not store share payload.' }, 500);
    }
    return jsonResponse({ id, expiresIn: SHARE_TTL }, 201);
  }

  if (request.method === 'GET' && url.pathname.startsWith('/api/share/')) {
    if (!env.SHARES) return jsonResponse({ error: 'Share storage is unavailable.' }, 503);
    const id = url.pathname.slice('/api/share/'.length);
    if (!SHARE_ID.test(id)) return jsonResponse({ error: 'Invalid share link.' }, 400);
    const value = await env.SHARES.get(id, { type: 'arrayBuffer' });
    if (!value) return jsonResponse({ error: 'Share link not found or expired.' }, 404);
    return new Response(value, {
      status: 200,
      headers: {
        'content-type': 'application/gzip',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  return jsonResponse({ error: 'Not found.' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/share')) return handleShare(request, env, url);
    if (!env.ASSETS) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
