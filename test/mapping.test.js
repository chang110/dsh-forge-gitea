/** Pure Gitea-to-forge mapping tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorOf, checksOf, labelColor, labelsOf, latestReviews, reviewersOf, rollupOf, teamLogin, timelineKindOf, verdictOf } from '../lib/mapping.js';

test('authorOf maps logins, avatars and bot flags', () => {
  assert.deepEqual(authorOf({ login: 'bob', avatar_url: 'https://a/b', type: 'User' }), { login: 'bob', avatarUrl: 'https://a/b', bot: false });
  assert.deepEqual(authorOf({ login: 'renovate', avatar_url: '', type: 'Bot' }), { login: 'renovate', avatarUrl: null, bot: true });
  assert.deepEqual(authorOf({ username: 'legacy' }), { login: 'legacy', avatarUrl: null, bot: false });
  assert.equal(authorOf(null), null);
  assert.equal(authorOf({}), null);
});

function status(context, state, extra = {}) {
  return { context, status: state, target_url: 'https://ci/' + context, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:10:00Z', ...extra };
}

test('checksOf maps commit statuses, rollup and truncation', () => {
  const combined = { total_count: 6, statuses: [
    status('a', 'pending'), status('b', 'running'), status('c', 'success'), status('d', 'failure'),
    status('e', 'error'), status('f', 'skipped'), status('g', 'warning'), status('h', 'mystery'),
  ] };
  const mapped = checksOf(combined, 100);
  assert.deepEqual(mapped.checks.map((check) => [check.name, check.state]), [
    ['a', 'pending'], ['b', 'pending'], ['c', 'success'], ['d', 'failure'],
    ['e', 'failure'], ['f', 'skipped'], ['g', 'neutral'], ['h', 'neutral'],
  ]);
  assert.equal(mapped.checksRollup, 'pending');
  assert.equal(mapped.checksTruncated, false);
  assert.deepEqual(mapped.checks[0], {
    name: 'a', state: 'pending', url: 'https://ci/a', workflow: null,
    startedAt: '2026-01-01T00:00:00Z', completedAt: null, rerun: null,
  });
  assert.equal(mapped.checks[2].completedAt, '2026-01-01T00:10:00Z');
  assert.equal(mapped.checks[2].rerun, null);
  assert.equal(checksOf({ total_count: 6, statuses: [status('a', 'success'), status('b', 'failure')] }, 100).checksTruncated, true);
  const capped = checksOf(combined, 2);
  assert.equal(capped.checks.length, 2);
  assert.equal(capped.checksTruncated, true);
  assert.equal(capped.checksRollup, 'pending');
  const alt = checksOf({ total_count: 2, statuses: [status('x', 'success'), status('y', 'skipped')] }, 100);
  assert.equal(alt.checksRollup, 'success');
  assert.equal(checksOf({ statuses: [status('x', 'failure'), status('y', 'success')] }, 100).checksRollup, 'failure');
  assert.deepEqual(checksOf({ statuses: [] }, 100), { checks: [], checksRollup: 'none', checksTruncated: false });
  assert.equal(rollupOf([]), 'none');
  const unnamed = checksOf({ total_count: 1, statuses: [status('', 'success')] }, 100);
  assert.equal(unnamed.checks[0].name, 'status');
});

test('checksOf resolves root-relative Gitea target URLs against the web base', () => {
  const mapped = checksOf({ statuses: [
    status('x', 'success', { target_url: '/gitea/owner/repo/actions/runs/1' }),
    status('y', 'success', { target_url: 'https://ci/y' }),
    status('z', 'success', { target_url: '' }),
  ] }, 100, 'https://gitea.example/gitea');
  assert.equal(mapped.checks[0].url, 'https://gitea.example/gitea/owner/repo/actions/runs/1');
  assert.equal(mapped.checks[1].url, 'https://ci/y');
  assert.equal(mapped.checks[2].url, null);
  assert.equal(checksOf({ statuses: [status('r', 'success', { target_url: '/root' })] }, 100, 'https://gitea.example/gitea').checks[0].url, 'https://gitea.example/root');
});

test('verdictOf maps review states and dismissals', () => {
  assert.equal(verdictOf(null), null);
  assert.equal(verdictOf({ state: 'APPROVED' }), 'approved');
  assert.equal(verdictOf({ state: 'REQUEST_CHANGES' }), 'changes-requested');
  assert.equal(verdictOf({ state: 'COMMENT' }), 'commented');
  assert.equal(verdictOf({ state: 'APPROVED', dismissed: true }), 'dismissed');
  assert.equal(verdictOf({ state: 'PENDING' }), null);
  assert.equal(verdictOf({ state: 'REQUEST_REVIEW' }), null);
});

test('latestReviews keeps the newest submitted review per login case-insensitively', () => {
  const reviews = [
    { id: 1, state: 'APPROVED', user: { login: 'Bob' }, submitted_at: '2026-01-01T00:00:00Z' },
    { id: 2, state: 'REQUEST_CHANGES', user: { login: 'bob' }, submitted_at: '2026-01-02T00:00:00Z' },
    { id: 3, state: 'PENDING', user: { login: 'bob' }, submitted_at: '2026-01-03T00:00:00Z' },
    { id: 4, state: 'REQUEST_REVIEW', user: { login: 'carol' }, submitted_at: '2026-01-03T00:00:00Z' },
    { id: 5, state: 'COMMENT', user: { login: 'dave' }, submitted_at: '2026-01-01T00:00:00Z' },
    { id: 6, state: 'APPROVED', user: { login: 'DAVE' }, submitted_at: '2026-01-01T00:00:00Z' },
    { id: 7, state: 'APPROVED', user: null, submitted_at: '2026-01-01T00:00:00Z' },
  ];
  const latest = latestReviews(reviews);
  assert.deepEqual([...latest.keys()].sort(), ['bob', 'dave']);
  assert.equal(latest.get('bob').id, 2);
  assert.equal(latest.get('dave').id, 6);
  assert.equal(teamLogin({ name: 'Core', organization: { username: 'octo' } }, 'fallback'), 'octo/Core');
  assert.equal(teamLogin({ name: 'Core', organization: { name: 'Octo Org' } }, 'fallback'), 'Octo Org/Core');
  assert.equal(teamLogin({ name: 'Core' }, 'fallback'), 'fallback/Core');
});

test('reviewersOf merges requested users, teams and submitted reviews', () => {
  const pr = {
    user: { login: 'alice' },
    requested_reviewers: [{ login: 'bob', avatar_url: 'https://a/bob', type: 'User' }],
    requested_reviewers_teams: [{ name: 'Core', organization: { username: 'octo' } }],
  };
  const reviews = [
    { id: 11, state: 'APPROVED', user: { login: 'bob' }, commit_id: 'a'.repeat(40), submitted_at: '2026-01-01T00:00:00Z' },
    { id: 12, state: 'REQUEST_CHANGES', user: { login: 'carol' }, commit_id: 'b'.repeat(40), submitted_at: '2026-01-02T00:00:00Z' },
    { id: 13, state: 'COMMENT', user: { login: 'alice' }, commit_id: 'b'.repeat(40), submitted_at: '2026-01-03T00:00:00Z' },
  ];
  const info = reviewersOf(pr, { owner: 'octo' }, reviews, false);
  assert.deepEqual(info.reviewers.map((r) => [r.kind, r.login, r.requested, r.verdict]), [
    ['user', 'bob', true, 'approved'],
    ['team', 'octo/Core', true, null],
    ['user', 'carol', false, 'changes-requested'],
  ]);
  assert.equal(info.reviewers[0].avatarUrl, 'https://a/bob');
  assert.equal(info.reviewers[0].reviewedSha, 'a'.repeat(40));
  assert.equal(info.reviewers[0].codeOwner, false);
  assert.equal(info.reviewDecision, 'changes-requested');
  assert.equal(info.reviewersTruncated, false);

  const approvedOnly = reviewersOf({ user: { login: 'alice' }, requested_reviewers: [], requested_reviewers_teams: [] }, { owner: 'octo' }, reviews.slice(0, 1), false);
  assert.equal(approvedOnly.reviewDecision, 'approved');
  assert.deepEqual(approvedOnly.reviewers.map((r) => r.login), ['bob']);
  const requestedOnly = reviewersOf(pr, { owner: 'octo' }, [], true);
  assert.equal(requestedOnly.reviewDecision, 'review-required');
  assert.equal(requestedOnly.reviewersTruncated, true);
  const none = reviewersOf({ user: { login: 'alice' } }, { owner: 'octo' }, [], false);
  assert.equal(none.reviewDecision, 'none');
  assert.deepEqual(none.reviewers, []);
  const bot = reviewersOf({ user: { login: 'alice' }, requested_reviewers: [{ login: 'botty', type: 'Bot' }] }, { owner: 'octo' }, [], false);
  assert.equal(bot.reviewers[0].kind, 'bot');
  assert.equal(bot.reviewDecision, 'review-required');
});

test('labels normalize colors and truncate beyond the limit', () => {
  assert.equal(labelColor('ff0000'), 'ff0000');
  assert.equal(labelColor('#00FF00'), '00ff00');
  assert.equal(labelColor('abc'), 'aabbcc');
  assert.equal(labelColor('red'), null);
  assert.equal(labelColor(null), null);
  assert.equal(labelColor('12345678'), null);
  const info = labelsOf({ labels: [{ name: 'bug', color: 'f00' }, { name: 'docs', color: null }, { name: 'skip', color: '000000' }] }, 2);
  assert.deepEqual(info.labels, [{ name: 'bug', color: 'ff0000' }, { name: 'docs', color: null }]);
  assert.equal(info.labelsTruncated, true);
  assert.deepEqual(labelsOf({}, 10), { labels: [], labelsTruncated: false });
});

test('timelineKindOf maps Gitea event names onto forge kinds', () => {
  const cases = {
    comment: 'comment', review: 'review', commit: 'commit', commits: 'commit',
    close: 'closed', closed: 'closed', reopen: 'reopened', reopened: 'reopened', merge: 'merged', merged: 'merged',
    review_request: 'review-requested', review_requested: 'review-requested',
    ready_for_review: 'ready-for-review', convert_to_draft: 'converted-to-draft', converted_to_draft: 'converted-to-draft', draft: 'converted-to-draft',
    auto_merge_enabled: 'auto-merge-enabled', auto_merge_disabled: 'auto-merge-disabled',
    title: 'renamed', renamed: 'renamed',
    label: 'other', milestone: 'other', assignee: 'other', something_new: 'other',
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(timelineKindOf(input), expected, input);
});
