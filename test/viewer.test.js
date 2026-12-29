import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, HEAD, HEAD2, BASE, C1, C2 } from './helpers/stub.js';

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

function issue(number, user, state, extra = {}) {
  const base = {
    id: number,
    number,
    title: 'Issue ' + number,
    body: '',
    state,
    user: { login: user, type: 'User' },
    repository: { id: 1, full_name: 'octo/demo', name: 'demo', owner: 'octo' },
    pull_request: {
      draft: false,
      html_url: 'https://gitea.example/octo/demo/pulls/' + number,
      merged: false,
      merged_at: null,
    },
    updated_at: '2026-01-01T00:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
  };
  return Object.assign(base, extra);
}

function prFor(stub, number, login, headSha, overrides = {}) {
  const base = stub.pr;
  const avatars = { bob: 'https://avatars/bob' };
  return Object.assign({}, base, {
    id: number,
    number,
    user: { login, type: 'User', avatar_url: avatars[login] || null },
    title: 'PR ' + number,
    head: { ...base.head, sha: headSha, ref: 'feature-' + number },
    html_url: 'https://gitea.example/octo/demo/pulls/' + number,
    requested_reviewers: [],
    requested_reviewers_teams: [],
    auto_merge: undefined,
    draft: false,
    labels: [],
    closed_at: null,
  }, overrides);
}

function world(overrides = {}) {
  const ctx = setup(overrides);
  const { stub } = ctx;
  const i7 = issue(7, 'alice', 'open', {
    title: 'Issue 7',
    pull_request: { draft: true, html_url: 'https://gitea.example/octo/demo/pulls/7', merged: false, merged_at: null },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-03T00:00:00Z',
  });
  const i8 = issue(8, 'bob', 'open', { created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-05T00:00:00Z' });
  const i9 = issue(9, 'alice', 'closed', {
    title: 'Merged one',
    pull_request: { draft: false, html_url: 'https://gitea.example/octo/demo/pulls/9', merged: true, merged_at: '2025-12-02T00:00:00Z' },
    created_at: '2025-12-01T00:00:00Z',
    updated_at: '2025-12-02T00:00:00Z',
  });
  const i10 = issue(10, 'alice', 'closed', {
    title: 'Closed one',
    created_at: '2025-11-01T00:00:00Z',
    updated_at: '2025-11-02T00:00:00Z',
  });
  const i11 = issue(11, 'alice', 'open');
  delete i11.pull_request;
  const i12 = issue(12, 'alice', 'open', {
    repository: { id: 2, full_name: 'other/repo', name: 'repo', owner: 'other' },
  });
  const i13 = issue(13, 'bob', 'open', { created_at: '2026-01-01T06:00:00Z', updated_at: '2026-01-01T07:00:00Z' });
  const i14 = issue(14, 'bob', 'closed', { created_at: '2025-10-01T00:00:00Z', updated_at: '2025-10-02T00:00:00Z' });
  const i15 = issue(15, 'carol', 'open', { created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-04T00:00:00Z' });
  const i16 = issue(16, 'carol', 'open', { created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' });
  stub.extraPrs = {
    8: prFor(stub, 8, 'bob', HEAD2, {
      requested_reviewers: [{ login: 'alice', type: 'User' }],
      created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-05T00:00:00Z',
    }),
    9: prFor(stub, 9, 'alice', BASE, {
      state: 'closed', merged: true, created_at: '2025-12-01T00:00:00Z', updated_at: '2025-12-02T00:00:00Z',
    }),
    10: prFor(stub, 10, 'alice', C2, {
      state: 'closed', merged: false, created_at: '2025-11-01T00:00:00Z', updated_at: '2025-11-02T00:00:00Z',
    }),
    13: prFor(stub, 13, 'bob', HEAD, { created_at: '2026-01-01T06:00:00Z', updated_at: '2026-01-01T07:00:00Z' }),
    15: prFor(stub, 15, 'carol', C1, { created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-04T00:00:00Z' }),
    16: prFor(stub, 16, 'carol', C2, { created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }),
  };
  const sets = {
    created: [i7, i8, i9, i10, i11],
    review_requested: [i8, i9, i10, i11, i15],
    reviewed: [],
    assigned: [],
    mentioned: [],
  };
  const totals = {};
  stub.searchHandler = (query) => {
    const key = query.created ? 'created'
      : query.review_requested ? 'review_requested'
        : query.reviewed ? 'reviewed'
          : query.assigned ? 'assigned'
            : query.mentioned ? 'mentioned'
              : null;
    const data = key && sets[key] ? sets[key] : [];
    if (key && totals[key] !== undefined) return { items: data, total: totals[key] };
    return data;
  };
  return { ...ctx, sets, totals, issues: { i7, i8, i9, i10, i11, i12, i13, i14, i15, i16 } };
}

function searchRequests(stub) {
  return stub.requests.filter((r) => r.path === '/repos/issues/search');
}

const summary7 = {
  ref: { repository: { forge: 'gitea', host: 'gitea.example', owner: 'octo', name: 'demo' }, number: 7 },
  state: 'open',
  url: 'https://gitea.example/octo/demo/pulls/7',
  title: 'Add widget',
  draft: true,
  author: { login: 'alice', avatarUrl: 'https://avatars/alice', bot: false },
  headSha: HEAD,
  checksRollup: 'failure',
  reviewDecision: 'changes-requested',
  viewerReview: null,
  viewerRequest: null,
  updatedAt: '2026-01-03T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
};

const summary8 = {
  ref: { repository: { forge: 'gitea', host: 'gitea.example', owner: 'octo', name: 'demo' }, number: 8 },
  state: 'open',
  url: 'https://gitea.example/octo/demo/pulls/8',
  title: 'PR 8',
  draft: false,
  author: { login: 'bob', avatarUrl: 'https://avatars/bob', bot: false },
  headSha: HEAD2,
  checksRollup: 'failure',
  reviewDecision: 'review-required',
  viewerReview: null,
  viewerRequest: { team: null },
  updatedAt: '2026-01-05T00:00:00Z',
  createdAt: '2026-01-02T00:00:00Z',
};

test('viewer metadata and authored list summaries', async () => {
  const { provider, stub, sets, totals } = world();
  assert.deepEqual(provider.viewer.hosts, ['gitea.example']);
  assert.equal(provider.viewer.maxItems, 50);
  assert.deepEqual([...provider.viewer.filters].sort(), ['authored', 'involved', 'review-requested']);

  totals.created = 6;
  const result = await provider.viewer.list({
    host: 'GITEA.EXAMPLE', filter: 'authored', repository: null,
    limit: 10, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.deepEqual(result, { viewer: 'alice', items: [summary8, summary7], total: 6 });
  const searches = searchRequests(stub);
  assert.equal(searches.length, 1);
  assert.deepEqual(searches[0].query, {
    type: 'pulls', state: 'open', created: 'true', page: '1', limit: '50',
  });
  // Summaries were fetched for each issue.
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/8'), true);
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/7'), true);
});

test('viewer lists one host for aliases that share an API base URL', () => {
  const { provider } = world({
    hosts: ['localhost:5600', 'git.local'],
    baseUrls: { 'localhost:5600': 'http://localhost:5600', 'git.local': 'http://localhost:5600' },
  });
  assert.deepEqual(provider.viewer.hosts, ['localhost:5600']);
});

test('authored list short-circuits when the author is another user', async () => {
  const { provider, stub } = world();
  const result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 10, state: 'open', order: 'updated', author: 'BOB',
  }, signal);
  assert.deepEqual(result, { viewer: 'alice', items: [], total: 0 });
  assert.equal(searchRequests(stub).length, 0);
  assert.deepEqual(stub.requests.map((r) => r.path), ['/user']);
});

test('authored list applies author and repository filters before summarizing', async () => {
  const { provider, sets, issues, stub } = world();
  sets.created = [issues.i7, issues.i8, issues.i12, issues.i13];
  const result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: { owner: 'OCTO', name: 'demo' },
    limit: 5, state: 'open', order: 'oldest', author: 'Alice',
  }, signal);
  assert.deepEqual(result, { viewer: 'alice', items: [summary7], total: 1 });
  assert.equal(stub.requests.some((r) => r.path.startsWith('/repos/other/repo')), false);
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/8'), false);
});

test('review-requested list honors limit and reports header totals', async () => {
  const { provider, totals, stub } = world();
  totals.review_requested = 9;
  const result = await provider.viewer.list({
    host: 'gitea.example', filter: 'review-requested', repository: null,
    limit: 2, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.viewer, 'alice');
  assert.equal(result.total, 9);
  assert.deepEqual(result.items.map((item) => item.title), ['PR 8', 'PR 15']);
  assert.deepEqual(result.items[0], summary8);
  assert.equal(result.items[1].reviewDecision, 'none');
  assert.equal(result.items[1].viewerRequest, null);
  assert.equal(result.items[1].author.login, 'carol');
  assert.equal(result.items[1].author.avatarUrl, null);
  assert.equal(result.items[1].checksRollup, 'failure');
  assert.deepEqual(searchRequests(stub)[0].query, {
    type: 'pulls', state: 'open', review_requested: 'true', page: '1', limit: '50',
  });
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/16'), false);
});

test('viewer list orders by updated, newest and oldest with number tie-breaks', async () => {
  const { provider, sets } = world();
  sets.review_requested = [sets.review_requested[0], sets.review_requested[4], issue(16, 'carol', 'open', {
    created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z',
  })];
  const base = {
    host: 'gitea.example', filter: 'review-requested', repository: null,
    limit: 10, state: 'open', author: null,
  };
  const updated = await provider.viewer.list({ ...base, order: 'updated' }, signal);
  assert.deepEqual(updated.items.map((item) => item.ref.number), [8, 15, 16]);
  assert.equal(updated.total, 3);
  const newest = await provider.viewer.list({ ...base, order: 'newest' }, signal);
  assert.deepEqual(newest.items.map((item) => item.ref.number), [16, 8, 15]);
  const oldest = await provider.viewer.list({ ...base, order: 'oldest' }, signal);
  assert.deepEqual(oldest.items.map((item) => item.ref.number), [16, 8, 15].reverse());
});

test('viewer list filters merged and closed states', async () => {
  const { provider, stub } = world();
  const base = {
    host: 'gitea.example', filter: 'review-requested', repository: null,
    limit: 10, order: 'updated', author: null,
  };
  const merged = await provider.viewer.list({ ...base, state: 'merged' }, signal);
  assert.deepEqual(merged.items.map((item) => item.ref.number), [9]);
  assert.equal(merged.items[0].state, 'merged');
  assert.equal(merged.items[0].title, 'PR 9');
  assert.equal(merged.items[0].author.login, 'alice');
  assert.equal(merged.total, 1);

  const closed = await provider.viewer.list({ ...base, state: 'closed' }, signal);
  assert.deepEqual(closed.items.map((item) => item.ref.number), [10]);
  assert.equal(closed.items[0].state, 'closed');
  assert.equal(closed.items[0].title, 'PR 10');
  assert.equal(closed.total, 1);

  for (const request of searchRequests(stub)) {
    assert.equal(request.query.state, 'closed');
    assert.equal(request.query.type, 'pulls');
    assert.equal(request.query.review_requested, 'true');
  }
});

test('viewer list validates its query and capability', async () => {
  const { provider, stub } = world({ maxViewerItems: 2 });
  const valid = {
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 2, state: 'open', order: 'updated', author: null,
  };
  assert.equal((await provider.viewer.list(valid, signal)).items.length, 2);
  const baselineRequests = stub.requests.length;

  const unserved = await provider.viewer.list({ ...valid, host: 'other.example' }, signal);
  assert.deepEqual(unserved, { code: 'unsupported', message: 'This provider does not list change requests on other.example' });
  const missingHost = await provider.viewer.list({ ...valid, host: undefined }, signal);
  assert.deepEqual(missingHost, { code: 'unsupported', message: 'This provider does not list change requests on that host' });
  const badFilter = await provider.viewer.list({ ...valid, filter: 'starred' }, signal);
  assert.deepEqual(badFilter, { code: 'unsupported', message: 'This provider does not read the starred list' });
  assert.equal(stub.requests.length, baselineRequests);

  await assertInvalid(async () => provider.viewer.list(null, signal), /viewer query must be an object/);
  await assertInvalid(async () => provider.viewer.list('x', signal), /viewer query must be an object/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, limit: 0 }, signal), /viewer list limit/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, limit: 3 }, signal), /no greater than 2/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, limit: 1.5 }, signal), /viewer list limit/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, limit: '2' }, signal), /viewer list limit/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, state: 'draft' }, signal), /state must be/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, order: 'recent' }, signal), /order must be/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, author: 5 }, signal), /author must be a login or null/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, repository: 'octo/demo' }, signal), /owner and name/);
  await assertInvalid(async () => provider.viewer.list({ ...valid, repository: { owner: 'octo' } }, signal), /owner and name/);
});

test('viewer list surfaces user, search and summary failures', async () => {
  const { provider, stub, sets, issues, client } = world();
  stub.fail('GET', '/user', 401);
  assert.equal((await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal)).code, 'unauthenticated');
  stub.failures.delete('GET /user');

  stub.fail('GET', '/repos/issues/search', 500);
  assert.equal((await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal)).code, 'unavailable');
  stub.failures.delete('GET /repos/issues/search');

  const original = client.request.bind(client);
  client.request = async (host, method, path, options) => {
    if (path === '/user') return { ok: true, status: 200, headers: new Headers(), data: {} };
    return original(host, method, path, options);
  };
  let result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.deepEqual(result, { code: 'unavailable', message: 'Gitea /user returned no login' });
  client.request = original;

  const noRepo = issue(7, 'alice', 'open');
  delete noRepo.repository;
  sets.created = [noRepo];
  result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.code, 'unavailable');
  assert.match(result.message, /did not name its repository/);

  const missingPr = issue(99, 'alice', 'open');
  sets.created = [missingPr];
  result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.code, 'not-found');

  sets.created = [issues.i7];
  const savedHead = stub.pr.head;
  stub.pr.head = { ref: 'feature', repo: { full_name: 'octo/demo' } };
  result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.code, 'unavailable');
  assert.match(result.message, /reported no head commit/);
  stub.pr.head = savedHead;

  stub.fail('GET', '/repos/octo/demo/commits/' + HEAD + '/status', 500);
  result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 5, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.code, 'unavailable');
});

test('viewer list pages search results beyond one page', async () => {
  const { provider, stub, issues, sets } = world();
  // 50 open pull requests on the first page; the second page is empty.
  const many = [];
  for (let i = 0; i < 50; i += 1) {
    const n = 100 + i;
    many.push(issue(n, 'alice', 'open'));
    stub.extraPrs[n] = prFor(stub, n, 'alice', HEAD, { draft: false });
  }
  sets.created = many;
  const result = await provider.viewer.list({
    host: 'gitea.example', filter: 'authored', repository: null,
    limit: 1, state: 'open', order: 'updated', author: null,
  }, signal);
  assert.equal(result.items.length, 1);
  assert.equal(result.total, 50);
  const searches = searchRequests(stub);
  assert.deepEqual(searches.map((r) => r.query.page), ['1', '2']);
  assert.equal(searches[1].query.created, 'true');
  assert.equal(searches[1].query.type, 'pulls');
  assert.equal(stub.requests.filter((r) => /\/pulls\/\d+$/.test(r.path) && r.method === 'GET').length, 1);
});

test('viewer count reports authored, review-requested and involved totals', async () => {
  const { provider, stub, sets, totals, issues } = world();
  sets.created = [issues.i7, issues.i8, issues.i9, issues.i10, issues.i11];
  totals.created = 5;
  sets.review_requested = [issues.i8];
  totals.review_requested = 1;
  sets.reviewed = [issues.i8, issues.i13];
  sets.assigned = [issues.i13, issues.i14];
  sets.mentioned = [issues.i9];
  const counts = await provider.viewer.count('GITEA.EXAMPLE', signal);
  assert.equal(counts instanceof Map, true);
  assert.deepEqual([...counts.entries()], [['authored', 5], ['review-requested', 1], ['involved', 1]]);
  assert.equal(stub.requests.some((r) => r.path.includes('/pulls/')), false);
  const searches = searchRequests(stub);
  assert.equal(searches.length, 5);
  assert.deepEqual(searches[0].query, { type: 'pulls', state: 'open', created: 'true', page: '1', limit: '50' });
  assert.deepEqual(searches[1].query, { type: 'pulls', state: 'open', review_requested: 'true', page: '1', limit: '50' });
  assert.deepEqual(searches[2].query, { type: 'pulls', state: 'open', reviewed: 'true', page: '1', limit: '50' });
  assert.deepEqual(searches[3].query, { type: 'pulls', state: 'open', assigned: 'true', page: '1', limit: '50' });
  assert.deepEqual(searches[4].query, { type: 'pulls', state: 'open', mentioned: 'true', page: '1', limit: '50' });

  delete totals.created;
  delete totals.review_requested;
  const fallback = await provider.viewer.count('gitea.example', signal);
  assert.deepEqual([...fallback.entries()], [['authored', 2], ['review-requested', 1], ['involved', 1]]);
});

test('viewer count validates the host and surfaces failures', async () => {
  const { provider, stub, client } = world();
  assert.deepEqual(await provider.viewer.count('other.example', signal), {
    code: 'unsupported', message: 'This provider does not list change requests on other.example',
  });
  assert.deepEqual(await provider.viewer.count(undefined, signal), {
    code: 'unsupported', message: 'This provider does not list change requests on that host',
  });

  stub.fail('GET', '/user', 401);
  assert.equal((await provider.viewer.count('gitea.example', signal)).code, 'unauthenticated');
  stub.failures.delete('GET /user');

  stub.fail('GET', '/repos/issues/search', 500);
  assert.equal((await provider.viewer.count('gitea.example', signal)).code, 'unavailable');
  stub.failures.delete('GET /repos/issues/search');

  const original = client.request.bind(client);
  client.request = async (host, method, path, options) => {
    if (path === '/user') return { ok: true, status: 200, headers: new Headers(), data: {} };
    return original(host, method, path, options);
  };
  const result = await provider.viewer.count('gitea.example', signal);
  assert.deepEqual(result, { code: 'unavailable', message: 'Gitea /user returned no login' });
});
