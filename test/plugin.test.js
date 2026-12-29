import test from 'node:test';
import assert from 'node:assert/strict';
import { Config, name, inject, apply } from '../lib/index.js';

const signal = new AbortController().signal;

function fakeContext(options = {}) {
  const registered = [];
  const warnings = [];
  const ctx = {
    forge: {
      register(provider) {
        registered.push(provider);
      },
    },
    logger: {
      warn(message) {
        warnings.push(message);
      },
    },
  };
  if (options.credentials !== undefined) {
    ctx.get = (serviceName) => {
      assert.equal(serviceName, 'credentials');
      if (options.getThrows) throw new Error('services unavailable');
      return options.credentials;
    };
  } else if (options.getThrows) {
    ctx.get = () => {
      throw new Error('services unavailable');
    };
  }
  return { ctx, registered, warnings };
}

async function withFetch(fetchImpl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

async function withEnv(names, fn) {
  const saved = new Map();
  for (const key of names) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function respond(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('plugin exports its name, inject list and applies into the forge service', async () => {
  assert.equal(name, 'forge-gitea');
  assert.deepEqual(inject, ['forge']);
  assert.equal(typeof Config, 'function');
  assert.ok('toJSON' in Config);

  const { ctx, registered } = fakeContext();
  apply(ctx, { hosts: ['Gitea.Example'], tokens: { 'GITEA.EXAMPLE': 'tok' } });
  assert.equal(registered.length, 1);
  const provider = registered[0];
  assert.equal(provider.forge, 'gitea');
  assert.equal(provider.label, 'Gitea');
  assert.deepEqual(provider.hosts, ['gitea.example']);
  assert.deepEqual(provider.repositoryFromRemote('git@gitea.example:octo/demo.git'), {
    forge: 'gitea', host: 'gitea.example', owner: 'octo', name: 'demo',
  });
});

test('plugin defaults to gitea.com when no configuration is supplied', () => {
  const { ctx, registered } = fakeContext();
  apply(ctx);
  assert.deepEqual(registered[0].hosts, ['gitea.com']);
});

test('plugin rejects invalid configuration before registering anything', () => {
  const { ctx, registered } = fakeContext();
  assert.throws(() => apply(ctx, { hosts: [] }), /^Error: forge-gitea: hosts must be an array with at least one host$/);
  assert.throws(() => apply(ctx, { hosts: ['bad host!'] }), /forge-gitea: hosts entry is not a valid host/);
  assert.throws(() => apply(ctx, { baseUrls: { 'gitea.example': 'ftp://gitea.example' } }), /baseUrls\.gitea\.example must be an http\(s\) URL/);
  assert.throws(() => apply(ctx, { tokens: { 'gitea.example': 5 } }), /tokens\.gitea\.example must be a string/);
  assert.throws(() => apply(ctx, { tokenEnv: '1BAD' }), /tokenEnv must be an environment variable name/);
  assert.throws(() => apply(ctx, { timeoutMs: 0 }), /timeoutMs must be a positive safe integer/);
  assert.throws(() => apply(ctx, { maxViewerItems: 51 }), /maxViewerItems must be a positive safe integer no greater than 50/);
  assert.equal(registered.length, 0);
});

test('plugin resolves tokens through the credentials service', async () => {
  await withEnv(['GITEA_TOKEN', 'GITEA_TOKEN_GITEA_EXAMPLE'], async () => {
    const calls = [];
    const refs = [];
    const { ctx, registered } = fakeContext({
      credentials: {
        async resolve(ref) {
          refs.push(ref);
          return { value: 'credential-secret' };
        },
      },
    });
    await withFetch(async (url, init) => {
      calls.push({ url, headers: init.headers });
      return respond(200, { login: 'alice' });
    }, async () => {
      apply(ctx, { hosts: ['gitea.example'] });
      const provider = registered[0];
      assert.deepEqual(await provider.readiness('gitea.example', signal), {
        state: 'ready', message: null, signIn: null,
      });
    });
    assert.deepEqual(refs, ['GITEA_TOKEN']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://gitea.example/api/v1/user');
    assert.equal(calls[0].headers.Authorization, 'token credential-secret');
  });
});

test('plugin honors custom tokenEnv and per-host environment variables', async () => {
  await withEnv(['CUSTOM_GITEA_PAT', 'GITEA_TOKEN_GITEA_EXAMPLE', 'GITEA_TOKEN'], async () => {
    const refs = [];
    const calls = [];
    const { ctx, registered } = fakeContext({
      credentials: {
        async resolve(ref) {
          refs.push(ref);
          return { value: 'custom-secret' };
        },
      },
    });
    await withFetch(async (url, init) => {
      calls.push({ url, headers: init.headers });
      return respond(200, { login: 'alice' });
    }, async () => {
      apply(ctx, { hosts: ['gitea.example'], tokenEnv: 'CUSTOM_GITEA_PAT' });
      const provider = registered[0];
      await provider.readiness('gitea.example', signal);
      process.env.GITEA_TOKEN_GITEA_EXAMPLE = 'per-host-secret';
      await provider.readiness('gitea.example', signal);
    });
    assert.deepEqual(refs, ['CUSTOM_GITEA_PAT']);
    assert.equal(calls[0].headers.Authorization, 'token custom-secret');
    assert.equal(calls[1].headers.Authorization, 'token per-host-secret');
  });
});

test('plugin logs credential failures and falls back to the token environment variable', async () => {
  await withEnv(['GITEA_TOKEN', 'GITEA_TOKEN_GITEA_EXAMPLE'], async () => {
    const calls = [];
    const { ctx, registered, warnings } = fakeContext({
      credentials: {
        async resolve() {
          throw new Error('vault locked');
        },
      },
    });
    await withFetch(async (url, init) => {
      calls.push({ url, headers: init.headers });
      return respond(200, { login: 'alice' });
    }, async () => {
      apply(ctx, { hosts: ['gitea.example'] });
      process.env.GITEA_TOKEN = 'fallback-secret';
      const provider = registered[0];
      assert.deepEqual(await provider.readiness('gitea.example', signal), {
        state: 'ready', message: null, signIn: null,
      });
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers.Authorization, 'token fallback-secret');
    assert.deepEqual(warnings, ['forge-gitea: credential lookup failed: vault locked']);
  });
});

test('plugin tolerates missing or broken credential services and missing resolution values', async () => {
  await withEnv(['GITEA_TOKEN', 'GITEA_TOKEN_GITEA_EXAMPLE'], async () => {
    const cases = [
      { label: 'no get', options: {}, log: false },
      { label: 'get throws', options: { getThrows: true }, log: false },
      { label: 'no credentials service', options: { credentials: undefined, getThrows: false }, log: false },
      { label: 'empty resolution', options: { credentials: { async resolve() { return {}; } } }, log: false },
      { label: 'empty value', options: { credentials: { async resolve() { return { value: '' }; } } }, log: false },
      { label: 'logger absent', options: {}, log: true },
    ];
    for (const entry of cases) {
      const calls = [];
      const { ctx, registered, warnings } = fakeContext(entry.options);
      if (entry.options.getThrows === false && !entry.options.credentials) {
        ctx.get = () => undefined;
      }
      if (!entry.log) delete ctx.logger;
      await withFetch(async (url, init) => {
        calls.push({ url, headers: init.headers });
        return respond(401, { message: 'token required' });
      }, async () => {
        apply(ctx, { hosts: ['gitea.example'] });
        const provider = registered[0];
        const readiness = await provider.readiness('gitea.example', signal);
        assert.equal(readiness.state, 'unauthenticated', entry.label);
        assert.equal(readiness.signIn, null, entry.label);
      });
      assert.equal(calls.length, 1, entry.label);
      assert.equal(calls[0].headers.Authorization, undefined, entry.label);
      assert.deepEqual(warnings, [], entry.label);
    }
  });
});

test('plugin rebuilds its provider when volatile hosts and baseUrls change', () => {
  let hosts = ['old.example'];
  let baseUrls = {};
  const handlers = new Map();
  let provider;
  let registration;
  let settingsOptions;
  const { ctx, warnings } = fakeContext();
  ctx.forge.register = (next) => {
    provider = next;
    registration = {
      replace(replacement) {
        if (next._rejectReplace) throw new Error('replace rejected');
        provider = replacement;
      },
    };
    return registration;
  };
  ctx.on = (event, handler) => { handlers.set(event, handler); };
  ctx.inject = (names, callback) => {
    assert.deepEqual(names, ['settings']);
    callback({
      effect(fn) { return fn(); },
      settings: { configure(options, fiber) { settingsOptions = { options, fiber }; return () => {}; } },
    });
  };
  ctx.fiber = { id: 'fiber' };
  const raw = {
    hosts: { get: () => hosts },
    baseUrls: { get: () => baseUrls },
    tokenEnv: 'GITEA_TOKEN',
  };
  apply(ctx, raw);
  assert.deepEqual(provider.hosts, ['old.example']);
  assert.equal(handlers.has('loader/volatile-update'), true);
  assert.deepEqual(settingsOptions, { options: { auto: false }, fiber: ctx.fiber });

  hosts = ['New.Example', 'alias.example'];
  baseUrls = { 'new.example': 'http://localhost:5600', 'alias.example': 'http://localhost:5600' };
  handlers.get('loader/volatile-update')(['hosts', 'baseUrls']);
  assert.deepEqual(provider.hosts, ['new.example', 'alias.example']);
  assert.deepEqual(provider.viewer.hosts, ['new.example']);
  assert.deepEqual(provider.repositoryFromRemote('http://alias.example/octo/demo.git'), {
    forge: 'gitea', host: 'alias.example', owner: 'octo', name: 'demo',
  });

  hosts = ['bad host!'];
  handlers.get('loader/volatile-update')(['hosts']);
  assert.deepEqual(provider.hosts, ['new.example', 'alias.example']);
  assert.match(warnings[0], /forge-gitea: configuration update rejected: forge-gitea: hosts entry is not a valid host: bad host!/);

  hosts = ['old.example'];
  baseUrls = {};
  handlers.get('loader/volatile-update')(['hosts']);
  assert.deepEqual(provider.hosts, ['old.example']);
  assert.deepEqual(warnings.length, 1);
});
