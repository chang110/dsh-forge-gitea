import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD, HEAD2, BASE, MERGE_BASE, C1, C2 } from './helpers/stub.js';

const signal = new AbortController().signal;

test('status.fetch maps a Gitea pull request into a full snapshot', async () => {
  const { provider, stub } = setup();
  const result = await provider.status.fetch([ref()], signal);
  assert.equal(result.size, 1);
  const snap = result.get('gitea:gitea.example/octo/demo#7');
  assert.deepEqual(snap.ref, ref());
  assert.equal(snap.url, 'https://gitea.example/octo/demo/pulls/7');
  assert.equal(snap.title, 'Add widget');
  assert.equal(snap.state, 'open');
  assert.equal(snap.draft, true);
  assert.equal(snap.author, 'alice');
  assert.equal(snap.headBranch, 'feature');
  assert.equal(snap.headSha, HEAD);
  assert.equal(snap.baseBranch, 'main');
  assert.equal(snap.baseSha, MERGE_BASE);
  assert.equal(snap.additions, 10);
  assert.equal(snap.deletions, 2);
  assert.equal(snap.mergeability, 'mergeable');
  assert.equal(snap.mergeReady, false);
  assert.deepEqual(snap.mergeMethods, ['merge', 'squash', 'rebase']);
  assert.deepEqual(snap.autoMerge, {
    enabled: true, method: 'squash', enabledBy: 'alice', canEnable: false, canDisable: true,
  });
  assert.deepEqual(snap.branchUpdates, ['merge']);
  assert.equal(snap.reviewDecision, 'changes-requested');
  assert.deepEqual(snap.reviewers, [
    { kind: 'user', login: 'bob', avatarUrl: 'https://avatars/bob', requested: true, codeOwner: false, verdict: 'changes-requested', reviewedSha: HEAD },
    { kind: 'team', login: 'octo/Core', avatarUrl: null, requested: true, codeOwner: false, verdict: null, reviewedSha: null },
  ]);
  assert.equal(snap.reviewersTruncated, false);
  assert.equal(snap.canRequestReviews, true);
  assert.deepEqual(snap.checks, [
    { name: 'ci/test', state: 'failure', url: 'https://ci/test/1', workflow: null, startedAt: '2026-01-02T00:00:00Z', completedAt: '2026-01-02T00:05:00Z', rerun: null },
    { name: 'ci/lint', state: 'success', url: null, workflow: null, startedAt: '2026-01-02T00:00:00Z', completedAt: '2026-01-02T00:06:00Z', rerun: null },
  ]);
  assert.equal(snap.checksRollup, 'failure');
  assert.equal(snap.checksTruncated, false);
  assert.equal(snap.canRerunChecks, false);
  assert.equal(snap.unresolvedThreads, 2);
  assert.equal(snap.threadsTruncated, false);
  assert.deepEqual(snap.closingIssues, []);
  assert.equal(snap.closingIssuesTruncated, false);
  assert.equal(snap.updatedAt, '2026-01-03T00:00:00Z');
  assert.equal(snap.closedAt, null);
  assert.deepEqual(snap.stateChanges, ['close']);
  assert.deepEqual(snap.ref, ref());
  assert.ok(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/7'));
});

test('snapshot.author is the login string, or null when the host hides the author', async () => {
  const { provider, stub } = setup();
  const key = 'gitea:gitea.example/octo/demo#7';
  const first = await provider.status.fetch([ref()], signal).then((m) => m.get(key));
  assert.equal(first.author, 'alice');
  assert.equal(typeof first.author, 'string');
  stub.pr.user = null;
  const second = await provider.status.fetch([ref()], signal).then((m) => m.get(key));
  assert.equal(second.author, null);
});

test('status.fetch reports per-ref failures for unsupported hosts and missing pulls', async () => {
  const { provider } = setup();
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  const result = await provider.status.fetch([ref(), ref(8), other], signal);
  assert.equal(result.size, 3);
  assert.equal(result.get('gitea:gitea.example/octo/demo#7').title, 'Add widget');
  const missing = result.get('gitea:gitea.example/octo/demo#8');
  assert.equal(missing.code, 'not-found');
  assert.equal(typeof missing.message, 'string');
  const unavailable = result.get('gitea:other.example/octo/demo#7');
  assert.equal(unavailable.code, 'unavailable');
  assert.match(unavailable.message, /does not serve other\.example/);
});

test('status.fetch returns a stale failure when Gitea cannot report a pull', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/repos/octo/demo/pulls/7', 500);
  const result = await provider.status.fetch([ref()], signal);
  assert.equal(result.get('gitea:gitea.example/octo/demo#7').code, 'unavailable');
});

test('snapshot marks non-draft mergeable pulls ready and follows repository permissions', async () => {
  const { provider, stub } = setup();
  stub.pr.draft = false;
  stub.pr.mergeable = null;
  let snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.mergeability, 'unknown');
  assert.equal(snap.mergeReady, false);
  stub.pr.mergeable = true;
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.mergeReady, true);
  assert.deepEqual(snap.stateChanges, ['close']);

  stub.repo.permissions = { admin: false, push: false, pull: true };
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.mergeReady, false);
  assert.equal(snap.canRequestReviews, false);
  assert.deepEqual(snap.stateChanges, ['close']);
  assert.equal(snap.autoMerge.canDisable, true);
  assert.equal(snap.autoMerge.canEnable, false);

  stub.pr.user = { login: 'dave', type: 'User' };
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap.stateChanges, []);
  assert.equal(snap.autoMerge.canDisable, false);
  assert.equal(snap.canRequestReviews, false);
});

test('snapshot distinguishes merged and closed pulls', async () => {
  const { provider, stub } = setup();
  stub.pr.merged = true;
  stub.pr.merged_at = '2026-01-04T00:00:00Z';
  stub.pr.state = 'closed';
  stub.pr.closed_at = '2026-01-04T00:00:00Z';
  stub.pr.draft = false;
  let snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.state, 'merged');
  assert.equal(snap.mergeReady, false);
  assert.deepEqual(snap.stateChanges, []);
  assert.deepEqual(snap.autoMerge, { enabled: true, method: 'squash', enabledBy: 'alice', canEnable: false, canDisable: false });
  assert.equal(snap.closedAt, '2026-01-04T00:00:00Z');

  stub.pr.merged = false;
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.state, 'closed');
  assert.deepEqual(snap.stateChanges, ['reopen']);
  assert.equal(snap.mergeReady, false);
});

test('snapshot respects repository merge and update settings', async () => {
  const { provider, stub } = setup();
  stub.repo.allow_merge_commits = false;
  stub.repo.allow_squash_merge = true;
  stub.repo.allow_rebase = false;
  stub.repo.allow_rebase_explicit = true;
  stub.repo.default_merge_style = 'rebase-merge';
  stub.repo.allow_merge_update = true;
  stub.repo.allow_rebase_update = true;
  const snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap.mergeMethods, ['rebase', 'squash']);
  assert.deepEqual(snap.branchUpdates, ['merge', 'rebase']);

  stub.repo.allow_merge_commits = false;
  stub.repo.allow_squash_merge = false;
  stub.repo.allow_rebase = false;
  stub.repo.allow_rebase_explicit = false;
  stub.repo.allow_fast_forward_only_merge = true;
  stub.repo.default_merge_style = 'fast-forward-only';
  stub.repo.allow_rebase_update = false;
  const snap2 = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap2.mergeMethods, ['merge']);
  assert.deepEqual(snap2.branchUpdates, ['merge']);

  stub.pr.merge_base = BASE;
  const snap3 = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap3.branchUpdates, []);
});

test('snapshot exposes an absent auto-merge and maps methods', async () => {
  const { provider, stub } = setup();
  delete stub.pr.auto_merge;
  let snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap.autoMerge, { enabled: false, method: null, enabledBy: null, canEnable: true, canDisable: false });
  stub.pr.auto_merge = { enabled_by: { login: 'bob' }, merge_method: 'rebase-merge' };
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.autoMerge.method, 'rebase');
  assert.equal(snap.autoMerge.enabledBy, 'bob');
  stub.pr.auto_merge = { enabled_by: { login: 'bob' }, merge_method: 'bogus' };
  snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(snap.autoMerge.method, null);
});

test('checks fall back to an empty rollup when Gitea has no status for the commit', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/repos/octo/demo/commits/' + HEAD + '/status', 404);
  const snap = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.deepEqual(snap.checks, []);
  assert.equal(snap.checksRollup, 'none');
  assert.equal(snap.checksTruncated, false);

  stub.fail('GET', '/repos/octo/demo/commits/' + HEAD + '/status', 500);
  const failed = await provider.status.fetch([ref()], signal).then((m) => m.get('gitea:gitea.example/octo/demo#7'));
  assert.equal(failed.code, 'unavailable');
});

test('status.fetchChecks returns the snapshot or a failure', async () => {
  const { provider } = setup();
  const snap = await provider.status.fetchChecks(ref(), signal);
  assert.equal(snap.headSha, HEAD);
  assert.equal(snap.unresolvedThreads, 2);
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  const failure = await provider.status.fetchChecks(other, signal);
  assert.equal(failure.code, 'unavailable');
});
