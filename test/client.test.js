/** REST client tests: tokens, URL building, error classification and timeouts. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GiteaClient, failureOf, isFailure } from '../lib/client.js';
import { json, makeConfig, text } from './helpers/stub.js';

test('token precedence: explicit setting, per-host env, credential store, shared env', async () => {
  const config = makeConfig({ tokens: { 'gitea.example': 'explicit' }, tokenEnv: 'SHARED_GITEA' });
  const env = { GITEA_TOKEN_GITEA_EXAMPLE: 'per-host', SHARED_GITEA: 'shared' };
  const credential = { value: 'from-store' };
  const client = new GiteaClient(config, { env, resolveCredential: async () => credential.value });
  assert.equal(await client.tokenFor('gitea.example'), 'explicit');
  const noExplicit = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env, resolveCredential: async () => credential.value });
  assert.equal(await noExplicit.tokenFor('gitea.example'), 'per-host');
  const noPerHostEnv = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env: { SHARED_GITEA: 'shared' }, resolveCredential: async (name) => { assert.equal(name, 'SHARED_GITEA'); return '  from-store  '; } });
  assert.equal(await noPerHostEnv.tokenFor('gitea.example'), 'from-store');
  const envOnly = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env: { SHARED_GITEA: ' shared ' }, resolveCredential: async () => undefined });
  assert.equal(await envOnly.tokenFor('gitea.example'), 'shared');
  const throwing = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env: { SHARED_GITEA: 'shared' }, resolveCredential: async () => { throw new Error('boom'); } });
  assert.equal(await throwing.tokenFor('gitea.example'), 'shared');
  const none = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env: {}, resolveCredential: async () => undefined });
  assert.equal(await none.tokenFor('gitea.example'), undefined);
  const blank = new GiteaClient(makeConfig({ tokens: {}, tokenEnv: 'SHARED_GITEA' }), { env: { GITEA_TOKEN_GITEA_EXAMPLE: '   ', SHARED_GITEA: ' ' }, resolveCredential: async () => '  ' });
  assert.equal(await blank.tokenFor('gitea.example'), undefined);
});

test('requests use the base URL, API prefix, token header and pruned query parameters', async () => {
  const calls = [];
  const config = makeConfig({ baseUrls: { 'gitea.example': 'https://gitea.example/gitea/' } });
  const client = new GiteaClient(config, { env: {}, fetch: async (url, init) => { calls.push({ url, init }); return json({ ok: true }); } });
  const result = await client.request('gitea.example', 'POST', '/repos/octo/demo/x', { query: { a: 1, b: '', c: null, d: undefined, e: 'x y' }, body: { hi: 'there' } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { ok: true });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://gitea.example/gitea/api/v1/repos/octo/demo/x?a=1&e=x+y');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'token secret');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, JSON.stringify({ hi: 'there' }));
  assert.equal(calls[0].init.redirect, 'follow');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('text and empty responses are returned according to parse mode', async () => {
  const fetch = async (url) => (url.endsWith('/text') ? text('hello') : url.endsWith('/empty') ? new Response(null, { status: 204 }) : text('ignored'));
  const client = new GiteaClient(makeConfig(), { env: {}, fetch });
  const asText = await client.request('gitea.example', 'GET', '/text', { parse: 'text', accept: 'text/plain' });
  assert.equal(asText.ok, true);
  assert.equal(asText.data, 'hello');
  const none = await client.request('gitea.example', 'DELETE', '/empty', { write: true, parse: 'none' });
  assert.equal(none.ok, true);
  assert.equal(none.data, null);
  assert.equal(none.status, 204);
  const emptyJson = await client.request('gitea.example', 'GET', '/empty');
  assert.equal(emptyJson.ok, true);
  assert.equal(emptyJson.data, null);
});

test('non-JSON success is unavailable for reads and uncertain for writes', async () => {
  const client = new GiteaClient(makeConfig(), { env: {}, fetch: async () => text('<html>proxy error</html>') });
  const read = await client.request('gitea.example', 'GET', '/x');
  assert.deepEqual({ ok: read.ok, code: read.error.code }, { ok: false, code: 'unavailable' });
  assert.match(read.error.message, /unreadable JSON response for GET \/x/);
  const write = await client.request('gitea.example', 'POST', '/x', { write: true, body: {} });
  assert.equal(write.ok, false);
  assert.equal(write.error.code, 'unknown');
  assert.equal(write.error.uncertain, true);
});

test('a redirect to the sign-in page is reported as unauthenticated', async () => {
  const loginBody = '<html><body>Sign in</body></html>';
  const fakeResponse = () => ({
    ok: true, status: 200, url: 'https://gitea.example/user/login',
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    body: new Response(loginBody).body,
  });
  const client = new GiteaClient(makeConfig(), { env: {}, fetch: async () => fakeResponse() });
  const read = await client.request('gitea.example', 'GET', '/user');
  assert.equal(read.ok, false);
  assert.equal(read.error.code, 'unauthenticated');
  assert.match(read.error.message, /sign-in page/);
  const asText = await client.request('gitea.example', 'GET', '/repos/octo/demo/pulls/1.diff', { parse: 'text' });
  assert.equal(asText.ok, false);
  assert.equal(asText.error.code, 'unauthenticated');
});

test('HTTP error statuses map to read failure codes', async () => {
  const cases = [
    [401, { message: 'bad token' }, 'unauthenticated'],
    [403, { message: 'forbidden' }, 'unavailable'],
    [404, { message: 'missing' }, 'not-found'],
    [413, { message: 'too big' }, 'too-large'],
    [422, { message: 'invalid' }, 'unavailable'],
    [429, { message: 'slow down' }, 'rate-limited'],
    [408, { message: 'timeout' }, 'unavailable'],
    [500, { message: 'oops' }, 'unavailable'],
    [503, { message: 'later' }, 'unavailable'],
    [400, { message: 'bad' }, 'unavailable'],
    [409, { message: 'conflict' }, 'unavailable'],
  ];
  for (const [status, payload, expected] of cases) {
    const client = new GiteaClient(makeConfig(), { env: {}, fetch: async () => json(payload, status) });
    const result = await client.request('gitea.example', 'GET', '/x');
    assert.equal(result.ok, false, String(status));
    assert.equal(result.error.code, expected, String(status));
    assert.equal(result.error.status, status);
    assert.equal(result.error.uncertain, false);
  }
  const noToken = new GiteaClient(makeConfig({ tokens: {} }), { env: {}, fetch: async () => json({ message: 'forbidden' }, 403) });
  const forbidden = await noToken.request('gitea.example', 'GET', '/x');
  assert.equal(forbidden.error.code, 'unauthenticated');
  const detailed = new GiteaClient(makeConfig(), { env: {}, fetch: async () => json({ message: 'bad token' }, 401) });
  assert.match((await detailed.request('gitea.example', 'GET', '/x')).error.message, /HTTP 401: bad token/);
});

test('HTTP error statuses map to write failure codes and flag uncertain or stale outcomes', async () => {
  const cases = [
    [401, 'unauthenticated', false, false],
    [403, 'failed', false, false],
    [404, 'failed', false, false],
    [413, 'failed', false, false],
    [422, 'failed', false, false],
    [429, 'failed', false, false],
    [400, 'failed', false, false],
    [409, 'failed', false, true],
    [405, 'failed', false, true],
    [423, 'failed', false, true],
    [408, 'unknown', true, false],
    [500, 'unknown', true, false],
    [502, 'unknown', true, false],
  ];
  for (const [status, expected, uncertain, maybeStale] of cases) {
    const client = new GiteaClient(makeConfig(), { env: {}, fetch: async () => json({ message: 'nope' }, status) });
    const result = await client.request('gitea.example', 'POST', '/x', { write: true, body: {} });
    assert.equal(result.ok, false, String(status));
    assert.equal(result.error.code, expected, String(status));
    assert.equal(result.error.uncertain, uncertain, String(status));
    assert.equal(result.error.maybeStale, maybeStale, String(status));
  }
});

test('network errors are unavailable for reads and uncertain for writes', async () => {
  const client = new GiteaClient(makeConfig(), { env: {}, fetch: async () => { throw new TypeError('fetch failed'); } });
  const read = await client.request('gitea.example', 'GET', '/x');
  assert.equal(read.error.code, 'unavailable');
  assert.match(read.error.message, /Unable to reach Gitea at gitea.example: fetch failed/);
  const write = await client.request('gitea.example', 'POST', '/x', { write: true, body: {} });
  assert.equal(write.error.code, 'unknown');
  assert.equal(write.error.uncertain, true);
});

test('timeouts are reported as unavailable for reads and uncertain for writes', async () => {
  const hanging = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true });
  });
  const client = new GiteaClient(makeConfig({ timeoutMs: 20 }), { env: {}, fetch: hanging });
  const read = await client.request('gitea.example', 'GET', '/x');
  assert.equal(read.error.code, 'unavailable');
  assert.match(read.error.message, /timed out after 20 ms/);
  const write = await client.request('gitea.example', 'POST', '/x', { write: true, body: {} });
  assert.equal(write.error.code, 'unknown');
  assert.equal(write.error.uncertain, true);
  assert.match(write.error.message, /timed out after 20 ms/);
});

test('an aborted caller signal rejects with the abort reason', async () => {
  const hanging = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true });
  });
  const client = new GiteaClient(makeConfig({ timeoutMs: 5000 }), { env: {}, fetch: hanging });
  const controller = new AbortController();
  const reason = new Error('caller cancelled');
  setTimeout(() => controller.abort(reason), 5);
  await assert.rejects(client.request('gitea.example', 'GET', '/x', { signal: controller.signal }), (error) => error === reason);
  const writeController = new AbortController();
  setTimeout(() => writeController.abort(reason), 5);
  await assert.rejects(client.request('gitea.example', 'POST', '/x', { signal: writeController.signal, write: true, body: {} }), (error) => error === reason);
});

test('responses larger than the configured limit are rejected', async () => {
  const big = new GiteaClient(makeConfig({ maxOutputBytes: 32 }), { env: {}, fetch: async () => text('x'.repeat(64)) });
  const read = await big.request('gitea.example', 'GET', '/x');
  assert.equal(read.error.code, 'too-large');
  assert.match(read.error.message, /exceeded the 32-byte limit/);
  const write = await big.request('gitea.example', 'POST', '/x', { write: true, body: {} });
  assert.equal(write.error.code, 'unknown');
  assert.equal(write.error.uncertain, true);
  const declared = new GiteaClient(makeConfig({ maxOutputBytes: 32 }), { env: {}, fetch: async () => json({ data: 'x'.repeat(64) }) });
  const tooBig = await declared.request('gitea.example', 'GET', '/x');
  assert.equal(tooBig.error.code, 'too-large');
  const fits = new GiteaClient(makeConfig({ maxOutputBytes: 1024 }), { env: {}, fetch: async () => json({ data: 'ok' }) });
  assert.equal((await fits.request('gitea.example', 'GET', '/x')).ok, true);
});

test('failure helpers expose plain failure objects', () => {
  const failure = failureOf({ code: 'not-found', message: 'gone', uncertain: true, status: 404 });
  assert.deepEqual(failure, { code: 'not-found', message: 'gone' });
  assert.equal(isFailure(failure), true);
  assert.equal(isFailure({ ok: true }), false);
  assert.equal(isFailure(null), false);
  assert.equal(isFailure({ code: 1, message: 'x' }), false);
});
