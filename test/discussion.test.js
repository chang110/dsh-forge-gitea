import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD, C1 } from './helpers/stub.js';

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

test('readDescription maps body, labels and created time', async () => {
  const { provider, stub } = setup();
  const description = await provider.discussion.readDescription(ref(), signal);
  assert.deepEqual(description, {
    body: 'Body text',
    labels: [{ name: 'bug', color: 'ff0000' }, { name: 'feature', color: '00ff00' }],
    labelsTruncated: false,
    images: {},
    imagesExpireAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  });

  stub.pr.labels = Array.from({ length: 51 }, (_, i) => ({ name: 'label' + i, color: 'abcdef' }));
  const truncated = await provider.discussion.readDescription(ref(), signal);
  assert.equal(truncated.labels.length, 50);
  assert.equal(truncated.labelsTruncated, true);

  stub.pr.body = null;
  const noBody = await provider.discussion.readDescription(ref(), signal);
  assert.equal(noBody.body, '');
});

test('readDescription reports unserved hosts and missing pulls', async () => {
  const { provider, stub } = setup();
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.discussion.readDescription(other, signal)).code, 'unavailable');
  stub.fail('GET', '/repos/octo/demo/pulls/7', 404);
  assert.equal((await provider.discussion.readDescription(ref(), signal)).code, 'not-found');
});

test('addComment posts to the issue comments endpoint', async () => {
  const { provider, stub } = setup();
  assert.equal(await provider.discussion.addComment(ref(), 'hello there', signal), undefined);
  const calls = stub.requests.filter((r) => r.path === '/repos/octo/demo/issues/7/comments');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { body: 'hello there' });
});

test('addComment rejects empty bodies and reports failure and uncertainty', async () => {
  const { provider, stub } = setup();
  await assertInvalid(async () => provider.discussion.addComment(ref(), '', signal), /comment body/);
  await assertInvalid(async () => provider.discussion.addComment(ref(), 5, signal), /comment body/);
  assert.equal(stub.writes().length, 0);

  stub.commentResponse = {};
  let result = await provider.discussion.addComment(ref(), 'hello', signal);
  assert.equal(result.code, 'unknown');
  assert.match(result.message, /no comment id/);
  stub.commentResponse = { id: 555 };
  stub.fail('POST', '/repos/octo/demo/issues/7/comments', 500);
  assert.equal((await provider.discussion.addComment(ref(), 'hello', signal)).code, 'unknown');
  stub.fail('POST', '/repos/octo/demo/issues/7/comments', 422);
  assert.equal((await provider.discussion.addComment(ref(), 'hello', signal)).code, 'failed');
  stub.fail('POST', '/repos/octo/demo/issues/7/comments', 404);
  result = await provider.discussion.addComment(ref(), 'hello', signal);
  assert.equal(result.code, 'failed');
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.discussion.addComment(other, 'hello', signal)).code, 'failed');

  const anonymous = setup({ tokens: {} });
  assert.equal((await anonymous.provider.discussion.addComment(ref(), 'hello', signal)).code, 'unauthenticated');
});

test('readActivity merges timeline entries and commits oldest first', async () => {
  const { provider } = setup();
  const activity = await provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.truncated, false);
  assert.equal(activity.viewerCanComment, true);
  assert.deepEqual(activity.items.map((item) => item.kind), [
    'commit', 'comment', 'ready-for-review', 'review', 'commit', 'review-requested', 'renamed',
  ]);
  const alice = { login: 'alice', avatarUrl: null, bot: false };
  const bob = { login: 'bob', avatarUrl: null, bot: false };
  assert.deepEqual(activity.items[0], { at: '2026-01-01T00:30:00Z', actor: alice, kind: 'commit', sha: C1, title: 'first commit' });
  assert.deepEqual(activity.items[1], {
    at: '2026-01-01T01:00:00Z', actor: alice, kind: 'comment', body: 'first comment', url: 'https://gitea.example/issuecomment/1',
  });
  assert.deepEqual(activity.items[2], { at: '2026-01-01T02:00:00Z', actor: alice, kind: 'ready-for-review' });
  assert.deepEqual(activity.items[3], {
    at: '2026-01-02T00:00:00Z', actor: bob, kind: 'review', verdict: 'approved', body: 'lgtm', comments: 2,
    url: 'https://gitea.example/review/11',
  });
  assert.deepEqual(activity.items[4], { at: '2026-01-02T00:00:00Z', actor: null, kind: 'commit', sha: HEAD, title: 'second commit' });
  assert.deepEqual(activity.items[5], { at: '2026-01-02T03:00:00Z', actor: alice, kind: 'review-requested', reviewer: 'carol' });
  assert.deepEqual(activity.items[6], { at: '2026-01-02T04:00:00Z', actor: alice, kind: 'renamed', from: 'Old', to: 'Add widget' });
});

test('readActivity maps unknown timeline entries and relies on timeline when commits fail', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/repos/octo/demo/pulls/7/commits', 500);
  stub.timeline.push({ type: 'closed', id: 7, user: { login: 'alice', type: 'User' }, created_at: '2026-01-02T05:00:00Z' });
  stub.timeline.push({ type: 'mystery_event', id: 8, ref_action: 'mystery', user: { login: 'alice', type: 'User' }, created_at: '2026-01-02T06:00:00Z' });
  stub.timeline.push({ type: 'labeled', id: 9, user: { login: 'alice', type: 'User' }, created_at: '2026-01-02T07:00:00Z' });
  const activity = await provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.truncated, false);
  const kinds = activity.items.map((item) => item.kind);
  assert.deepEqual(kinds, ['commit', 'comment', 'ready-for-review', 'review', 'review-requested', 'renamed', 'closed', 'other', 'other']);
  const commit = activity.items.find((item) => item.kind === 'commit');
  assert.deepEqual(commit, { at: '2026-01-01T00:30:00Z', actor: { login: 'alice', avatarUrl: null, bot: false }, kind: 'commit', sha: C1, title: 'first commit' });
  assert.deepEqual(activity.items[7], {
    at: '2026-01-02T06:00:00Z', actor: { login: 'alice', avatarUrl: null, bot: false }, kind: 'other', text: 'mystery',
  });
  assert.deepEqual(activity.items[8], {
    at: '2026-01-02T07:00:00Z', actor: { login: 'alice', avatarUrl: null, bot: false }, kind: 'other', text: 'labeled',
  });
});

test('readActivity reports viewer capability and fails when timeline or reviews fail', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/user', 401);
  let activity = await provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.viewerCanComment, false);

  const closed = setup();
  closed.stub.pr.state = 'closed';
  activity = await closed.provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.viewerCanComment, false);

  const noTimeline = setup();
  noTimeline.stub.fail('GET', '/repos/octo/demo/issues/7/timeline', 500);
  assert.equal((await noTimeline.provider.discussion.readActivity(ref(), signal)).code, 'unavailable');

  const noReviews = setup();
  noReviews.stub.fail('GET', '/repos/octo/demo/pulls/7/reviews', 500);
  assert.equal((await noReviews.provider.discussion.readActivity(ref(), signal)).code, 'unavailable');

  const missing = setup();
  missing.stub.fail('GET', '/repos/octo/demo/pulls/7', 404);
  assert.equal((await missing.provider.discussion.readActivity(ref(), signal)).code, 'not-found');
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.discussion.readActivity(other, signal)).code, 'unavailable');
});

test('readActivity pages the latest timeline entries using X-Total-Count', async () => {
  const timeline = Array.from({ length: 60 }, (_, i) => ({
    type: 'comment', id: i + 1, body: 'c' + (i + 1), user: { login: 'alice', type: 'User' },
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    html_url: 'https://gitea.example/issuecomment/' + (i + 1),
  }));
  const { provider, stub } = setup({ maxTimelineItems: 10 }, { timeline, timelineTotal: 60, commits: [] });
  const activity = await provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.truncated, true);
  assert.equal(activity.items.length, 10);
  assert.deepEqual(activity.items.map((item) => item.body), ['c51', 'c52', 'c53', 'c54', 'c55', 'c56', 'c57', 'c58', 'c59', 'c60']);
  assert.equal(activity.items[0].actor.login, 'alice');
  assert.equal(stub.requests.some((r) => r.path === '/repos/octo/demo/pulls/7/commits'), true);
});

test('readActivity pages timelines without a total header and bounds the result', async () => {
  const timeline = Array.from({ length: 60 }, (_, i) => ({
    type: 'comment', id: i + 1, body: 'c' + (i + 1), user: { login: 'alice', type: 'User' },
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    html_url: null,
  }));
  const all = setup({ maxTimelineItems: 200 }, { timeline, commits: [] });
  let activity = await all.provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.items.length, 60);
  assert.equal(activity.truncated, false);
  assert.equal(activity.items[0].body, 'c1');
  assert.equal(activity.items[59].body, 'c60');

  const bounded = setup({ maxTimelineItems: 10 }, { timeline, commits: [] });
  activity = await bounded.provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.items.length, 10);
  assert.equal(activity.truncated, true);
  assert.equal(activity.items[0].body, 'c51');
  assert.equal(activity.items[9].body, 'c60');

  const unbounded = setup({ maxTimelineItems: 3 });
  activity = await unbounded.provider.discussion.readActivity(ref(), signal);
  assert.equal(activity.truncated, true);
  assert.deepEqual(activity.items.map((item) => item.kind), ['commit', 'review-requested', 'renamed']);
});
