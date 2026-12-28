import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD, HEAD2 } from './helpers/stub.js';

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

function mergeCalls(stub) {
  return stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7/merge');
}

test('merge posts the selected method with the head guard', async () => {
  const { provider, stub } = setup();
  const result = await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal);
  assert.equal(result, undefined);
  const calls = mergeCalls(stub);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { do: 'merge', head_commit_id: HEAD, merge_when_checks_succeed: false });

  const squash = await provider.actions.merge(ref(), { method: 'squash', headSha: HEAD }, signal);
  assert.equal(squash, undefined);
  assert.equal(mergeCalls(stub)[1].body.do, 'squash');
});

test('merge translates rebase and fast-forward-only repository settings', async () => {
  const { provider, stub } = setup();
  stub.repo.allow_rebase = false;
  stub.repo.allow_rebase_explicit = true;
  assert.equal(await provider.actions.merge(ref(), { method: 'rebase', headSha: HEAD }, signal), undefined);
  assert.equal(mergeCalls(stub)[0].body.do, 'rebase-merge');

  stub.repo.allow_rebase = true;
  stub.repo.allow_rebase_explicit = false;
  assert.equal(await provider.actions.merge(ref(), { method: 'rebase', headSha: HEAD }, signal), undefined);
  assert.equal(mergeCalls(stub)[1].body.do, 'rebase');

  stub.repo.allow_merge_commits = false;
  stub.repo.allow_fast_forward_only_merge = true;
  assert.equal(await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal), undefined);
  assert.equal(mergeCalls(stub)[2].body.do, 'fast-forward-only');
});

test('merge refuses methods the repository does not allow', async () => {
  const { provider, stub } = setup();
  stub.repo.allow_squash_merge = false;
  const result = await provider.actions.merge(ref(), { method: 'squash', headSha: HEAD }, signal);
  assert.deepEqual(result, { code: 'failed', message: "Gitea's repository settings do not allow a squash merge" });
  assert.equal(mergeCalls(stub).length, 0);
});

test('merge checks head, arguments and failures', async () => {
  const { provider, stub } = setup();
  let stale = await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD2 }, signal);
  assert.equal(stale.code, 'stale');
  assert.match(stale.message, /not d{40}/);
  assert.equal(mergeCalls(stub).length, 0);

  await assertInvalid(async () => provider.actions.merge(ref(), { method: 'merge', headSha: 'abc' }, signal), /head commit/);
  await assertInvalid(async () => provider.actions.merge(ref(), { method: 'fast-forward-only', headSha: HEAD }, signal), /merge method/);

  stub.fail('POST', '/repos/octo/demo/pulls/7/merge', 500);
  assert.equal((await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal)).code, 'unknown');
  stub.fail('POST', '/repos/octo/demo/pulls/7/merge', 409);
  assert.equal((await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal)).code, 'failed');
  stub.fail('POST', '/repos/octo/demo/pulls/7/merge', 422);
  assert.equal((await provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal)).code, 'failed');
});

test('merge reports unauthenticated and unserved hosts', async () => {
  const anonymous = setup({ tokens: {} });
  const unauth = await anonymous.provider.actions.merge(ref(), { method: 'merge', headSha: HEAD }, signal);
  assert.equal(unauth.code, 'unauthenticated');

  const { provider, stub } = setup();
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  const unserved = await provider.actions.merge(other, { method: 'merge', headSha: HEAD }, signal);
  assert.equal(unserved.code, 'failed');
  assert.match(unserved.message, /does not serve other\.example/);
  assert.equal(stub.writes().length, 0);

  const invalidRef = ref('x');
  await assertInvalid(async () => provider.actions.merge(invalidRef, { method: 'merge', headSha: HEAD }, signal), /change request number/);
});

test('markReady explains the Gitea API limitation without writing', async () => {
  const { provider, stub } = setup();
  const result = await provider.actions.markReady(ref(), signal);
  assert.equal(result.code, 'failed');
  assert.match(result.message, /cannot mark a draft pull request ready for review/);
  assert.equal(stub.writes().length, 0);
});

test('changeState closes and reopens open and closed pulls', async () => {
  const { provider, stub } = setup();
  assert.equal(await provider.actions.changeState(ref(), 'close', signal), undefined);
  assert.deepEqual(stub.writes().map((r) => [r.method, r.body]), [['PATCH', { state: 'closed' }]]);
  assert.equal(stub.pr.state, 'closed');

  assert.equal(await provider.actions.changeState(ref(), 'close', signal), undefined);
  assert.equal(stub.writes().length, 1);

  assert.equal(await provider.actions.changeState(ref(), 'reopen', signal), undefined);
  assert.deepEqual(stub.writes()[1].body, { state: 'open' });
  assert.equal(stub.pr.state, 'open');
  assert.equal(await provider.actions.changeState(ref(), 'reopen', signal), undefined);
  assert.equal(stub.writes().length, 2);
});

test('changeState refuses draft and ready changes, merged pulls, bad input and failed writes', async () => {
  const { provider, stub } = setup();
  const draft = await provider.actions.changeState(ref(), 'draft', signal);
  assert.equal(draft.code, 'failed');
  assert.match(draft.message, /cannot convert a pull request to draft/);
  const ready = await provider.actions.changeState(ref(), 'ready', signal);
  assert.equal(ready.code, 'failed');
  assert.match(ready.message, /cannot mark a draft pull request ready for review/);
  assert.equal(stub.writes().length, 0);

  stub.pr.merged = true;
  stub.pr.state = 'closed';
  assert.equal((await provider.actions.changeState(ref(), 'reopen', signal)).code, 'failed');
  assert.equal((await provider.actions.changeState(ref(), 'close', signal)).code, 'failed');
  assert.equal(stub.writes().length, 0);

  stub.pr.merged = false;
  stub.pr.state = 'open';
  await assertInvalid(async () => provider.actions.changeState(ref(), 'archive', signal), /change state/);
  stub.fail('PATCH', '/repos/octo/demo/pulls/7', 500);
  assert.equal((await provider.actions.changeState(ref(), 'close', signal)).code, 'unknown');
  stub.fail('PATCH', '/repos/octo/demo/pulls/7', 422);
  assert.equal((await provider.actions.changeState(ref(), 'close', signal)).code, 'failed');
});

test('setAutoMerge enables scheduled merge with merge_when_checks_succeed', async () => {
  const { provider, stub } = setup();
  delete stub.pr.auto_merge;
  const result = await provider.actions.setAutoMerge(ref(), { enabled: true, method: 'squash', headSha: HEAD }, signal);
  assert.equal(result, undefined);
  const calls = mergeCalls(stub);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { do: 'squash', head_commit_id: HEAD, merge_when_checks_succeed: true });
});

test('setAutoMerge rejects closed pulls, stale heads and invalid methods', async () => {
  const { provider, stub } = setup();
  delete stub.pr.auto_merge;
  stub.pr.state = 'closed';
  const closed = await provider.actions.setAutoMerge(ref(), { enabled: true, method: 'merge', headSha: HEAD }, signal);
  assert.equal(closed.code, 'failed');
  assert.match(closed.message, /open pull request/);
  assert.equal(mergeCalls(stub).length, 0);

  stub.pr.state = 'open';
  const stale = await provider.actions.setAutoMerge(ref(), { enabled: true, method: 'merge', headSha: HEAD2 }, signal);
  assert.equal(stale.code, 'stale');
  assert.equal(mergeCalls(stub).length, 0);

  await assertInvalid(async () => provider.actions.setAutoMerge(ref(), { enabled: true, method: 'rebase-merge', headSha: HEAD }, signal), /auto-merge method/);
  await assertInvalid(async () => provider.actions.setAutoMerge(ref(), { method: 'merge', headSha: HEAD }, signal), /enabled/);
  await assertInvalid(async () => provider.actions.setAutoMerge(ref(), { enabled: true, method: 'merge', headSha: 'nope' }, signal), /head commit/);
});

test('setAutoMerge disables scheduled merge only when it is enabled', async () => {
  const { provider, stub } = setup();
  assert.equal(await provider.actions.setAutoMerge(ref(), { enabled: false }, signal), undefined);
  assert.deepEqual(stub.writes().map((r) => [r.method, r.path]), [['DELETE', '/repos/octo/demo/pulls/7/merge']]);
  assert.equal(stub.pr.auto_merge, undefined);

  const before = stub.requests.length;
  assert.equal(await provider.actions.setAutoMerge(ref(), { enabled: false }, signal), undefined);
  assert.deepEqual(stub.requests.slice(before).map((r) => r.method + ' ' + r.path), [
    'GET /repos/octo/demo/pulls/7',
  ]);
});

test('setAutoMerge maps write failures', async () => {
  const { provider, stub } = setup();
  stub.fail('DELETE', '/repos/octo/demo/pulls/7/merge', 500);
  assert.equal((await provider.actions.setAutoMerge(ref(), { enabled: false }, signal)).code, 'unknown');
  stub.fail('DELETE', '/repos/octo/demo/pulls/7/merge', 422);
  assert.equal((await provider.actions.setAutoMerge(ref(), { enabled: false }, signal)).code, 'failed');
  stub.fail('POST', '/repos/octo/demo/pulls/7/merge', 500);
  delete stub.pr.auto_merge;
  assert.equal((await provider.actions.setAutoMerge(ref(), { enabled: true, method: 'merge', headSha: HEAD }, signal)).code, 'unknown');
});

test('updateBranch posts the requested style after checking head', async () => {
  const { provider, stub } = setup();
  assert.equal(await provider.actions.updateBranch(ref(), { method: 'merge', headSha: HEAD }, signal), undefined);
  assert.equal(await provider.actions.updateBranch(ref(), { method: 'rebase', headSha: HEAD }, signal), undefined);
  const calls = stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7/update');
  assert.deepEqual(calls.map((r) => [r.method, r.query.style]), [['POST', 'merge'], ['POST', 'rebase']]);

  const stale = await provider.actions.updateBranch(ref(), { method: 'merge', headSha: HEAD2 }, signal);
  assert.equal(stale.code, 'stale');
  await assertInvalid(async () => provider.actions.updateBranch(ref(), { method: 'squash', headSha: HEAD }, signal), /branch update method/);
  await assertInvalid(async () => provider.actions.updateBranch(ref(), { method: 'merge', headSha: 'x' }, signal), /head commit/);

  stub.fail('POST', '/repos/octo/demo/pulls/7/update', 500);
  assert.equal((await provider.actions.updateBranch(ref(), { method: 'merge', headSha: HEAD }, signal)).code, 'unknown');
  stub.fail('POST', '/repos/octo/demo/pulls/7/update', 422);
  assert.equal((await provider.actions.updateBranch(ref(), { method: 'merge', headSha: HEAD }, signal)).code, 'failed');
});

test('requestReviews adds user reviewers through Gitea', async () => {
  const { provider, stub } = setup();
  const result = await provider.actions.reviewers.requestReviews(ref(), {
    reviewers: [{ kind: 'user', login: 'bob' }, { kind: 'user', login: 'carol' }, { kind: 'user', login: 'bob' }],
  }, signal);
  assert.equal(result, undefined);
  const calls = stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7/requested_reviewers');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { reviewers: ['bob', 'carol'], team_reviewers: [] });
  assert.equal(stub.pr.requested_reviewers.length, 2);

  const before = stub.requests.length;
  assert.equal(await provider.actions.reviewers.requestReviews(ref(), { reviewers: [] }, signal), undefined);
  assert.equal(stub.requests.length, before);
});

test('requestReviews rejects team logins and invalid input', async () => {
  const { provider, stub } = setup();
  const team = await provider.actions.reviewers.requestReviews(ref(), {
    reviewers: [{ kind: 'team', login: 'octo/core' }],
  }, signal);
  assert.equal(team.code, 'failed');
  assert.match(team.message, /name teams by slug/);
  assert.equal(stub.writes().length, 0);

  await assertInvalid(async () => provider.actions.reviewers.requestReviews(ref(), {}, signal), /reviewers must be an array/);
  await assertInvalid(async () => provider.actions.reviewers.requestReviews(ref(), { reviewers: [null] }, signal), /kind and login/);
  await assertInvalid(async () => provider.actions.reviewers.requestReviews(ref(), { reviewers: [{ kind: 'user', login: '' }] }, signal), /login/);

  stub.fail('POST', '/repos/octo/demo/pulls/7/requested_reviewers', 500);
  assert.equal((await provider.actions.reviewers.requestReviews(ref(), { reviewers: [{ kind: 'user', login: 'bob' }] }, signal)).code, 'unknown');
  stub.fail('POST', '/repos/octo/demo/pulls/7/requested_reviewers', 422);
  assert.equal((await provider.actions.reviewers.requestReviews(ref(), { reviewers: [{ kind: 'user', login: 'bob' }] }, signal)).code, 'failed');
});

test('reviewerCandidates filters repository collaborators by login and name', async () => {
  const { provider, stub } = setup();
  const all = await provider.actions.reviewers.reviewerCandidates(ref(), '', signal);
  assert.deepEqual(all, [
    { login: 'bob', name: 'Bob Builder', avatarUrl: 'https://avatars/bob', suggested: false },
    { login: 'carol', name: 'Carol Co', avatarUrl: null, suggested: false },
    { login: 'alice', name: 'Alice', avatarUrl: null, suggested: false },
  ]);
  assert.deepEqual((await provider.actions.reviewers.reviewerCandidates(ref(), 'bob', signal)).map((c) => c.login), ['bob']);
  assert.deepEqual((await provider.actions.reviewers.reviewerCandidates(ref(), 'carol co', signal)).map((c) => c.login), ['carol']);
  assert.deepEqual((await provider.actions.reviewers.reviewerCandidates(ref(), 'zzz', signal)), []);
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.actions.reviewers.reviewerCandidates(other, '', signal)).code, 'unavailable');
  stub.fail('GET', '/repos/octo/demo/reviewers', 500);
  assert.equal((await provider.actions.reviewers.reviewerCandidates(ref(), '', signal)).code, 'unavailable');
});

test('reviewerCandidates caps results at fifty', async () => {
  const users = Array.from({ length: 60 }, (_, i) => ({ login: 'user' + i, full_name: 'User ' + i, avatar_url: null, type: 'User' }));
  const { provider } = setup({}, { users });
  const list = await provider.actions.reviewers.reviewerCandidates(ref(), '', signal);
  assert.equal(list.length, 50);
  assert.equal(list[0].login, 'user0');
});
