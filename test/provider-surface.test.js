import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD } from './helpers/stub.js';

const signal = new AbortController().signal;

async function assertInvalid(fn, pattern) {
  await assert.rejects(fn, (error) => {
    assert.equal(error.name, 'ForgeError');
    assert.equal(error.code, 'FORGE_INVALID_ARGUMENT');
    assert.match(error.message, /^forge-gitea: /);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

function repo(owner = 'octo', name = 'demo', host = 'gitea.example') {
  return { forge: 'gitea', host, owner, name };
}

function branchPr(number, branch, overrides = {}) {
  return {
    id: number,
    number,
    state: 'open',
    merged: false,
    head: { ref: branch, sha: HEAD, repo: { full_name: 'octo/demo' } },
    base: { ref: 'main', sha: HEAD },
    html_url: 'https://gitea.example/octo/demo/pulls/' + number,
    ...overrides,
  };
}

test('provider exposes the forge description, capabilities and helpers', () => {
  const { provider, config } = setup();
  assert.equal(provider.forge, 'gitea');
  assert.equal(provider.label, 'Gitea');
  assert.equal(provider.changeRequestNoun, 'pull-request');
  assert.deepEqual(provider.hosts, config.hosts);
  assert.equal(provider.status.snapshotBatchSize, 8);
  for (const method of ['fetch', 'fetchChecks']) assert.equal(typeof provider.status[method], 'function');
  for (const method of ['markReady', 'merge', 'changeState', 'setAutoMerge', 'updateBranch']) {
    assert.equal(typeof provider.actions[method], 'function');
  }
  assert.equal(typeof provider.actions.reviewers.requestReviews, 'function');
  assert.equal(typeof provider.actions.reviewers.reviewerCandidates, 'function');
  for (const method of ['diff', 'fileText', 'fileUrl', 'mergeBase']) assert.equal(typeof provider.code[method], 'function');
  assert.equal(typeof provider.code.history.commits, 'function');
  assert.equal(typeof provider.code.history.compare, 'function');
  for (const method of ['read', 'write', 'submit']) assert.equal(typeof provider.review[method], 'function');
  assert.equal(typeof provider.review.viewed, 'undefined');
  for (const method of ['readDescription', 'readActivity', 'addComment']) {
    assert.equal(typeof provider.discussion[method], 'function');
  }
  assert.equal(typeof provider.viewer.list, 'function');
  assert.equal(typeof provider.viewer.count, 'function');
  for (const method of ['repositoryFromRemote', 'changeRequestFromUrl', 'changeRequestUrl', 'findByHead', 'readiness']) {
    assert.equal(typeof provider[method], 'function');
  }
});

test('URL helpers recognize remotes and pull request pages for configured hosts', () => {
  const { provider } = setup();
  assert.deepEqual(provider.repositoryFromRemote('git@gitea.example:octo/demo.git'), repo());
  assert.deepEqual(provider.repositoryFromRemote('https://gitea.example/octo/demo/'), repo());
  assert.equal(provider.repositoryFromRemote('git@github.com:octo/demo.git'), undefined);

  const requestRef = ref();
  assert.equal(provider.changeRequestUrl(requestRef), 'https://gitea.example/octo/demo/pulls/7');
  assert.deepEqual(provider.changeRequestFromUrl('https://gitea.example/octo/demo/pulls/7/files#diff'), requestRef);
  assert.deepEqual(provider.changeRequestFromUrl('http://GITEA.EXAMPLE/octo/demo/pulls/7'), requestRef);
  assert.equal(provider.changeRequestFromUrl('https://gitea.example/octo/demo/issues/7'), undefined);
  assert.equal(provider.changeRequestFromUrl('https://github.com/octo/demo/pull/7'), undefined);
  assert.equal(provider.changeRequestFromUrl('not a url'), undefined);
});

test('URL helpers honor configured base URLs with path prefixes', () => {
  const { provider } = setup({ baseUrls: { 'gitea.example': 'https://gitea.example/gitea/' } });
  assert.deepEqual(provider.repositoryFromRemote('https://gitea.example/gitea/octo/demo.git'), repo());
  assert.deepEqual(provider.repositoryFromRemote('git@gitea.example:gitea/octo/demo.git'), repo());
  const requestRef = ref();
  const url = provider.changeRequestUrl(requestRef);
  assert.equal(url, 'https://gitea.example/gitea/octo/demo/pulls/7');
  assert.deepEqual(provider.changeRequestFromUrl(url), requestRef);
  assert.deepEqual(provider.changeRequestFromUrl(url + '/files'), requestRef);
});

test('findByHead returns the default branch short-circuit and matching open pulls', async () => {
  const { provider, stub } = setup();
  assert.deepEqual(await provider.findByHead(repo(), 'main', signal), []);
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls'), false);

  stub.prs = [
    branchPr(7, 'feature'),
    branchPr(8, 'feature', { merged: true, state: 'closed' }),
    branchPr(9, 'feature', { state: 'closed' }),
    branchPr(10, 'other'),
    branchPr(11, 'feature', { head: { ref: 'feature', sha: HEAD, repo: { full_name: 'fork/demo' } } }),
    branchPr(12, 'feature', { head: { ref: 'feature', sha: HEAD } }),
    branchPr(13, 'feature', { head: { ref: 'feature', sha: HEAD, repo: { full_name: 'OCTO/DEMO' } } }),
  ];
  const found = await provider.findByHead(repo(), 'feature', signal);
  assert.deepEqual(found, [13, 12, 7].map((number) => ({ repository: repo(), number })));
  const listRequests = stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls');
  assert.equal(listRequests.length, 1);
  assert.deepEqual(listRequests[0].query, { state: 'open', page: '1', limit: '50' });
});

test('findByHead validates its inputs and surfaces failures', async () => {
  const { provider, stub, client } = setup();
  await assertInvalid(async () => provider.findByHead(repo('', 'demo'), 'feature', signal), /owner and name/);
  await assertInvalid(async () => provider.findByHead(repo('octo', ''), 'feature', signal), /owner and name/);
  await assertInvalid(async () => provider.findByHead(repo(), '', signal), /branch must be a non-empty string/);
  await assertInvalid(async () => provider.findByHead(repo(), 5, signal), /branch must be a non-empty string/);
  assert.equal(stub.requests.length, 0);

  assert.deepEqual(await provider.findByHead(repo('octo', 'demo', 'other.example'), 'feature', signal), {
    code: 'unavailable', message: 'forge-gitea does not serve other.example; add it to the provider hosts setting',
  });
  assert.deepEqual(await provider.findByHead({ forge: 'gitlab', host: 'gitea.example', owner: 'octo', name: 'demo' }, 'feature', signal), {
    code: 'unavailable', message: 'findByHead requires a Gitea repository',
  });
  assert.deepEqual(await provider.findByHead(repo('octo', 'notfound'), 'feature', signal), {
    code: 'not-found',
    message: 'Gitea returned HTTP 404: not found',
  });

  stub.fail('GET', '/repos/octo/demo', 500);
  assert.equal((await provider.findByHead(repo(), 'feature', signal)).code, 'unavailable');
  stub.failures.delete('GET /repos/octo/demo');

  stub.fail('GET', '/repos/octo/demo/pulls', 500);
  assert.equal((await provider.findByHead(repo(), 'feature', signal)).code, 'unavailable');
  stub.failures.delete('GET /repos/octo/demo/pulls');

  // Pagination: a full first page triggers a second page request.
  const original = client.request.bind(client);
  const pages = [];
  client.request = async (host, method, path, options) => {
    if (path === '/repos/octo/demo/pulls') {
      const page = String(options.query.page);
      pages.push(page);
      const data = page === '1'
        ? Array.from({ length: 50 }, (_, i) => branchPr(101 + i, 'feature'))
        : [branchPr(151, 'feature')];
      return { ok: true, status: 200, headers: new Headers(), data };
    }
    return original(host, method, path, options);
  };
  const paged = await provider.findByHead(repo(), 'feature', signal);
  assert.deepEqual(pages, ['1', '2']);
  assert.equal(paged.length, 51);
  assert.equal(paged[0].number, 151);
  assert.equal(paged[50].number, 101);
});

test('readiness reports unserved hosts, token problems and readiness', async () => {
  const { provider, stub, client } = setup();
  assert.deepEqual(await provider.readiness('other.example', signal), {
    state: 'unavailable',
    message: 'forge-gitea does not serve other.example; add it to the provider hosts setting',
    signIn: null,
  });
  assert.deepEqual(await provider.readiness(undefined, signal), {
    state: 'unavailable',
    message: 'forge-gitea does not serve ; add it to the provider hosts setting',
    signIn: null,
  });
  assert.deepEqual(await provider.readiness('GITEA.EXAMPLE', signal), { state: 'ready', message: null, signIn: null });

  stub.fail('GET', '/user', 401);
  assert.deepEqual(await provider.readiness('gitea.example', signal), {
    state: 'unauthenticated',
    message: 'Configure a Gitea access token in the plugin tokens setting, a GITEA_TOKEN_<HOST> environment variable, or the GITEA_TOKEN credential',
    signIn: null,
  });
  stub.fail('GET', '/user', 500);
  assert.deepEqual(await provider.readiness('gitea.example', signal), {
    state: 'unavailable', message: 'Gitea returned HTTP 500: forced failure', signIn: null,
  });
  stub.failures.delete('GET /user');

  const original = client.request.bind(client);
  client.request = async () => ({ ok: false, error: { code: 'unavailable', message: 'offline', uncertain: false, status: 0 } });
  assert.deepEqual(await provider.readiness('gitea.example', signal), {
    state: 'unavailable', message: 'offline', signIn: null,
  });
  client.request = original;
});
