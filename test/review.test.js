/** Review threads, pending reviews and review submission tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD, HEAD2, C1 } from './helpers/stub.js';

const signal = new AbortController().signal;
const line = (path, side, startLine, endLine, body = 'nit') => ({ path, side, startLine, endLine, body });

test('read maps review threads, anchors and the pending review', async () => {
  const { provider, stub } = setup();
  const data = await provider.review.read(ref(), HEAD, signal);
  assert.equal(data.headSha, HEAD);
  assert.equal(data.viewer, 'alice');
  assert.equal(data.viewerCanReview, true);
  assert.deepEqual(data.reviewEvents, ['comment', 'approve', 'request-changes']);
  assert.equal(data.truncated, false);
  assert.deepEqual(data.pendingReview, { id: '12', comments: 1 });
  assert.deepEqual(data.threads.map((thread) => thread.id), ['101', '102', '141']);
  const [first, second, third] = data.threads;
  assert.equal(first.path, 'src/a.js');
  assert.equal(first.side, 'R');
  assert.equal(first.subject, 'line');
  assert.deepEqual(first.current, { commit: HEAD, startLine: 3, endLine: 3 });
  assert.deepEqual(first.original, { commit: HEAD, startLine: 3, endLine: 3 });
  assert.equal(first.diffHunk, '@@ -1 +1 @@');
  assert.equal(first.resolved, false);
  assert.equal(first.viewerCanReply, true);
  assert.equal(first.viewerCanResolve, true);
  assert.deepEqual(first.comments, [{
    id: '101', author: { login: 'bob', avatarUrl: null, bot: false }, body: 'nit here',
    createdAt: '2026-01-02T00:01:00Z', pending: false, url: 'https://gitea.example/c/101',
    viewerCanEdit: false, viewerCanDelete: false,
  }]);
  assert.equal(second.current, null);
  assert.deepEqual(second.original, { commit: C1, startLine: 5, endLine: 5 });
  assert.equal(second.resolved, true);
  assert.deepEqual(third.current, { commit: HEAD, startLine: 7, endLine: 7 });
  assert.equal(third.comments[0].url, null);
  // comments are fetched once per reviewed review; pending and empty reviews are skipped
  assert.deepEqual(stub.requests.filter((r) => r.path.endsWith('/comments')).map((r) => r.path), [
    '/repos/octo/demo/pulls/7/reviews/11/comments',
    '/repos/octo/demo/pulls/7/reviews/14/comments',
  ]);
});

test('read reports stale heads, unserved hosts and invalid commits', async () => {
  const { provider, stub } = setup();
  const stale = await provider.review.read(ref(), HEAD2, signal);
  assert.equal(stale.code, 'stale');
  assert.match(stale.message, /head is a{40}, not d{40}/);
  const unserved = await provider.review.read(ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } }), HEAD, signal);
  assert.equal(unserved.code, 'unavailable');
  assert.match(unserved.message, /does not serve other\.example/);
  await assert.rejects(() => provider.review.read(ref(), 'HEAD', signal), (error) => error.name === 'ForgeError' && error.code === 'FORGE_INVALID_ARGUMENT');
  stub.fail('GET', '/repos/octo/demo/pulls/7/reviews', 500);
  const failed = await provider.review.read(ref(), HEAD, signal);
  assert.equal(failed.code, 'unavailable');
});

test('read degrades read-only when the viewer is unknown and on closed change requests', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/user', 401);
  const anonymous = await provider.review.read(ref(), HEAD, signal);
  assert.equal(anonymous.viewer, null);
  assert.equal(anonymous.pendingReview, null);
  assert.equal(anonymous.viewerCanReview, false);
  assert.deepEqual(anonymous.reviewEvents, []);
  assert.equal(anonymous.threads[0].viewerCanReply, false);
  assert.equal(anonymous.threads[0].viewerCanResolve, false);

  const closed = setup();
  closed.stub.pr.state = 'closed';
  const data = await closed.provider.review.read(ref(), HEAD, signal);
  assert.equal(data.viewer, 'alice');
  assert.equal(data.viewerCanReview, false);
  assert.equal(data.threads[0].viewerCanReply, false);
  assert.equal(data.threads[0].viewerCanResolve, false);
  assert.deepEqual(data.reviewEvents, ['comment', 'approve', 'request-changes']);
});

test('read truncates thread materials at maxReviewThreads', async () => {
  const { provider } = setup({ maxReviewThreads: 2 });
  const data = await provider.review.read(ref(), HEAD, signal);
  assert.deepEqual(data.threads.map((thread) => thread.id), ['101', '102']);
  assert.equal(data.truncated, true);
  const none = setup({ maxReviewThreads: 1 });
  const only = await none.provider.review.read(ref(), HEAD, signal);
  assert.deepEqual(only.threads.map((thread) => thread.id), ['101']);
  assert.equal(only.truncated, true);
});

test('reply posts a reply to the thread and rejects unsupported kinds', async () => {
  const { provider, stub } = setup();
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: 'thanks', pending: false }, signal), { ok: true });
  const [write] = stub.writes();
  assert.equal(write.method, 'POST');
  assert.equal(write.path, '/repos/octo/demo/pulls/7/comments/101/replies');
  assert.deepEqual(write.body, { body: 'thanks' });

  assert.equal((await provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: 'later', pending: true }, signal)).code, 'unsupported');
  assert.equal((await provider.review.write(ref(), { headSha: HEAD, kind: 'edit-comment', comment: '101', body: 'x' }, signal)).code, 'unsupported');
  assert.equal((await provider.review.write(ref(), { headSha: HEAD, kind: 'delete-comment', comment: '101' }, signal)).code, 'unsupported');
  assert.equal(stub.writes().length, 1);
  await assert.rejects(() => provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: '' }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
});

test('resolve toggles the thread resolution state', async () => {
  const { provider, stub } = setup();
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'resolve', thread: '101', resolved: true }, signal), { ok: true });
  assert.equal(stub.requests.at(-1).path, '/repos/octo/demo/pulls/comments/101/resolve');
  assert.notEqual(stub.reviewComments[11][0].resolver, null);
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'resolve', thread: '101', resolved: false }, signal), { ok: true });
  assert.equal(stub.requests.at(-1).path, '/repos/octo/demo/pulls/comments/101/unresolve');
  assert.equal(stub.reviewComments[11][0].resolver, null);
});

test('add-pending creates a single-line pending review comment on either side', async () => {
  const { provider, stub } = setup();
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('src/a.js', 'R', 3, 3, 'nit') }, signal), { ok: true });
  let write = stub.writes().at(-1);
  assert.equal(write.path, '/repos/octo/demo/pulls/7/reviews');
  assert.deepEqual(write.body, {
    event: 'PENDING', commit_id: HEAD, body: '',
    comments: [{ path: 'src/a.js', body: 'nit', new_position: 3, old_position: 0 }],
  });
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('src/a.js', 'L', 5, 5, 'old') }, signal), { ok: true });
  write = stub.writes().at(-1);
  assert.deepEqual(write.body.comments, [{ path: 'src/a.js', body: 'old', new_position: 0, old_position: 5 }]);
  const before = stub.writes().length;
  assert.equal((await provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('src/a.js', 'R', 3, 5, 'range') }, signal)).code, 'unsupported');
  assert.equal(stub.writes().length, before);
  await assert.rejects(() => provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('', 'R', 1, 1) }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
  await assert.rejects(() => provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('a.js', 'X', 1, 1) }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
  await assert.rejects(() => provider.review.write(ref(), { headSha: HEAD, kind: 'add-pending', comment: line('a.js', 'R', 3, 2) }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
});

test('submit-pending and discard-pending operate on the pending review id', async () => {
  const { provider, stub } = setup();
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'submit-pending', review: '12', event: 'request-changes', body: 'fix it' }, signal), { ok: true });
  assert.equal(stub.requests.at(-1).path, '/repos/octo/demo/pulls/7/reviews/12');
  assert.deepEqual(stub.requests.at(-1).body, { event: 'REQUEST_CHANGES', body: 'fix it' });
  assert.equal(stub.reviews.find((review) => review.id === 12).state, 'REQUEST_CHANGES');
  assert.deepEqual(await provider.review.write(ref(), { headSha: HEAD, kind: 'discard-pending', review: 12 }, signal), { ok: true });
  assert.equal(stub.requests.at(-1).method, 'DELETE');
  assert.equal(stub.reviews.some((review) => review.id === 12), false);
});

test('submit maps comment and review events onto Gitea review creation', async () => {
  const { provider, stub } = setup();
  const comment = await provider.review.submit(ref(), { headSha: HEAD, kind: 'comment', comment: line('src/a.js', 'R', 2, 2, 'hello') }, signal);
  assert.deepEqual(comment, { ok: true, url: 'https://gitea.example/octo/demo/pulls/7#pullreview-41' });
  let write = stub.writes().at(-1);
  assert.equal(write.path, '/repos/octo/demo/pulls/7/reviews');
  assert.deepEqual(write.body, {
    event: 'COMMENT', commit_id: HEAD, body: '',
    comments: [{ path: 'src/a.js', body: 'hello', new_position: 2, old_position: 0 }],
  });
  const review = await provider.review.submit(ref(), { headSha: HEAD, kind: 'review', event: 'approve', body: 'lgtm', comments: [line('src/b.js', 'L', 4, 4, 'old line')] }, signal);
  assert.equal(review.ok, true);
  write = stub.writes().at(-1);
  assert.equal(write.body.event, 'APPROVED');
  assert.equal(write.body.body, 'lgtm');
  assert.deepEqual(write.body.comments, [{ path: 'src/b.js', body: 'old line', new_position: 0, old_position: 4 }]);
  assert.equal(stub.reviews.at(-1).state, 'APPROVED');
  await provider.review.submit(ref(), { headSha: HEAD, kind: 'review', event: 'request-changes', body: 'nope' }, signal);
  assert.equal(stub.writes().at(-1).body.event, 'REQUEST_CHANGES');
  await provider.review.submit(ref(), { headSha: HEAD, kind: 'review', event: 'comment', body: 'fyi' }, signal);
  assert.equal(stub.writes().at(-1).body.event, 'COMMENT');
});

test('submit returns unsupported for multi-line comments, stale heads and write failures', async () => {
  const { provider, stub } = setup();
  const before = stub.writes().length;
  assert.equal((await provider.review.submit(ref(), { headSha: HEAD, kind: 'comment', comment: line('src/a.js', 'R', 2, 4) }, signal)).code, 'unsupported');
  assert.equal(stub.writes().length, before);
  const stale = await provider.review.submit(ref(), { headSha: HEAD2, kind: 'review', event: 'approve', body: 'x', comments: [] }, signal);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale');
  assert.equal(stub.writes().length, before);
  stub.fail('POST', '/repos/octo/demo/pulls/7/reviews', 500);
  const unknown = await provider.review.submit(ref(), { headSha: HEAD, kind: 'review', event: 'approve', body: 'x', comments: [] }, signal);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'unknown');
  await assert.rejects(() => provider.review.submit(ref(), { headSha: HEAD, kind: 'comment', comment: line('src/a.js', 'L', 1, 1, '') }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
  await assert.rejects(() => provider.review.submit(ref(), { headSha: HEAD, kind: 'review', event: 'bogus', body: '', comments: [] }, signal), (error) => error.code === 'FORGE_INVALID_ARGUMENT');
});

test('write failures preserve authentication, uncertainty and unserved hosts', async () => {
  const { provider, stub } = setup();
  const stale = await provider.review.write(ref(), { headSha: HEAD2, kind: 'reply', thread: '101', body: 'x' }, signal);
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'stale');
  assert.equal(stub.writes().length, 0);
  stub.fail('POST', '/repos/octo/demo/pulls/7/comments/101/replies', 500);
  const unknown = await provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: 'x' }, signal);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'unknown');
  stub.fail('POST', '/repos/octo/demo/pulls/7/comments/101/replies', 422);
  const invalid = await provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: 'x' }, signal);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'failed');
  const unserved = await provider.review.write(ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } }), { headSha: HEAD, kind: 'reply', thread: '101', body: 'x' }, signal);
  assert.equal(unserved.ok, false);
  assert.equal(unserved.code, 'failed');

  const noAuth = setup({ tokens: {} });
  const unauthenticated = await noAuth.provider.review.write(ref(), { headSha: HEAD, kind: 'reply', thread: '101', body: 'x' }, signal);
  assert.equal(unauthenticated.ok, false);
  assert.equal(unauthenticated.code, 'failed');
});
