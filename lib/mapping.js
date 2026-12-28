/** Pure mapping helpers between Gitea REST payloads and forge snapshot/review shapes. */

/** Map a Gitea user object to a forge comment author. */
export function authorOf(user) {
  if (!user || typeof user !== 'object') return null;
  const login = user.login ?? user.username ?? user.name;
  if (typeof login !== 'string' || !login) return null;
  return { login, avatarUrl: user.avatar_url || null, bot: user.type === 'Bot' };
}

function checkState(state) {
  switch (state) {
    case 'pending':
    case 'running':
      return 'pending';
    case 'success':
      return 'success';
    case 'error':
    case 'failure':
      return 'failure';
    case 'skipped':
      return 'skipped';
    case 'warning':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function rollupOf(checks) {
  if (checks.length === 0) return 'none';
  if (checks.some((check) => check.state === 'pending')) return 'pending';
  if (checks.some((check) => check.state === 'failure')) return 'failure';
  return 'success';
}

/** Gitea status target URLs are often root-relative; resolve them against the instance web base. */
function absoluteUrl(value, base) {
  if (!value) return null;
  if (!base || !value.startsWith('/')) return value;
  try {
    return new URL(value, base).toString();
  } catch {
    return value;
  }
}

/**
 * Map a Gitea CombinedStatus to bounded checks and their rollup. Gitea reports one latest status per context;
 * total_count covers contexts omitted from the returned array, which marks the list truncated.
 */
export function checksOf(combined, maxChecks, base) {
  const statuses = Array.isArray(combined?.statuses) ? combined.statuses : [];
  const checks = statuses.map((status) => {
    const state = checkState(status.status);
    return {
      name: status.context || 'status',
      state,
      url: absoluteUrl(status.target_url, base),
      workflow: null,
      startedAt: status.created_at || null,
      completedAt: state === 'pending' ? null : status.updated_at || null,
      rerun: null,
    };
  });
  const total = typeof combined?.total_count === 'number' ? combined.total_count : checks.length;
  const truncated = total > statuses.length || checks.length > maxChecks;
  return {
    checks: checks.slice(0, maxChecks),
    checksRollup: rollupOf(checks),
    checksTruncated: truncated,
  };
}

export function verdictOf(review) {
  if (!review) return null;
  if (review.dismissed) return 'dismissed';
  switch (review.state) {
    case 'APPROVED':
      return 'approved';
    case 'REQUEST_CHANGES':
      return 'changes-requested';
    case 'COMMENT':
      return 'commented';
    default:
      return null;
  }
}

function reviewTime(review) {
  const time = Date.parse(review.submitted_at || review.updated_at || '');
  return Number.isFinite(time) ? time : 0;
}

function newerReview(candidate, current) {
  if (!current) return true;
  const a = reviewTime(candidate);
  const b = reviewTime(current);
  if (a !== b) return a > b;
  return Number(candidate.id ?? 0) >= Number(current.id ?? 0);
}

/** Latest submitted review per reviewer login (case-insensitive). Pending and request-only reviews are ignored. */
export function latestReviews(reviews) {
  const latest = new Map();
  for (const review of reviews ?? []) {
    if (!review || review.state === 'PENDING' || review.state === 'REQUEST_REVIEW') continue;
    const login = review.user?.login;
    if (typeof login !== 'string' || !login) continue;
    const key = login.toLowerCase();
    if (newerReview(review, latest.get(key))) latest.set(key, review);
  }
  return latest;
}

export function teamLogin(team, fallbackOrg) {
  const org = team?.organization?.username || team?.organization?.name || fallbackOrg || 'unknown';
  return `${org}/${team?.name ?? team?.id ?? 'team'}`;
}

/**
 * Build the reviewer list and review decision from requested reviewers and submitted reviews. Requested users and
 * teams come first, followed by other users who submitted reviews (never the change request author).
 */
export function reviewersOf(pr, repo, reviews, reviewsTruncated) {
  const latest = latestReviews(reviews);
  const requestedUsers = Array.isArray(pr.requested_reviewers) ? pr.requested_reviewers : [];
  const requestedTeams = Array.isArray(pr.requested_reviewers_teams) ? pr.requested_reviewers_teams : [];
  const authorLogin = (pr.user?.login || '').toLowerCase();
  const reviewers = [];
  const seen = new Set();

  for (const user of requestedUsers) {
    const login = user?.login;
    if (typeof login !== 'string' || !login) continue;
    const key = `user:${login.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const review = latest.get(login.toLowerCase());
    reviewers.push({
      kind: user.type === 'Bot' ? 'bot' : 'user',
      login,
      avatarUrl: user.avatar_url || null,
      requested: true,
      codeOwner: false,
      verdict: verdictOf(review),
      reviewedSha: review?.commit_id || null,
    });
  }

  for (const team of requestedTeams) {
    if (!team) continue;
    const login = teamLogin(team, repo?.owner);
    const key = `team:${login.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    reviewers.push({
      kind: 'team',
      login,
      avatarUrl: null,
      requested: true,
      codeOwner: false,
      verdict: null,
      reviewedSha: null,
    });
  }

  const reviewed = [...latest.values()].sort((a, b) => reviewTime(b) - reviewTime(a) || Number(b.id ?? 0) - Number(a.id ?? 0));
  for (const review of reviewed) {
    const user = review.user;
    const login = user?.login;
    if (typeof login !== 'string' || !login) continue;
    const lower = login.toLowerCase();
    if (lower === authorLogin) continue;
    const key = `user:${lower}`;
    if (seen.has(key)) continue;
    seen.add(key);
    reviewers.push({
      kind: user.type === 'Bot' ? 'bot' : 'user',
      login,
      avatarUrl: user.avatar_url || null,
      requested: false,
      codeOwner: false,
      verdict: verdictOf(review),
      reviewedSha: review.commit_id || null,
    });
  }

  const verdicts = new Set(reviewers.map((reviewer) => reviewer.verdict));
  let reviewDecision;
  if (verdicts.has('changes-requested')) reviewDecision = 'changes-requested';
  else if (requestedUsers.length > 0 || requestedTeams.length > 0) reviewDecision = 'review-required';
  else if (verdicts.has('approved')) reviewDecision = 'approved';
  else reviewDecision = 'none';

  return { reviewers, reviewDecision, reviewersTruncated: Boolean(reviewsTruncated) };
}

export function labelColor(color) {
  if (typeof color !== 'string') return null;
  let value = color.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(value)) value = value.split('').map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/.test(value) ? value : null;
}

export function labelsOf(pr, limit) {
  const labels = Array.isArray(pr?.labels) ? pr.labels : [];
  return {
    labels: labels.slice(0, limit).map((label) => ({ name: String(label?.name ?? ''), color: labelColor(label?.color) })),
    labelsTruncated: labels.length > limit,
  };
}

/** Map the common Gitea timeline event names onto forge activity kinds. */
export function timelineKindOf(type) {
  switch (type) {
    case 'comment':
      return 'comment';
    case 'review':
      return 'review';
    case 'commit':
    case 'commits':
      return 'commit';
    case 'close':
    case 'closed':
      return 'closed';
    case 'reopen':
    case 'reopened':
      return 'reopened';
    case 'merge':
    case 'merged':
      return 'merged';
    case 'review_request':
    case 'review_requested':
      return 'review-requested';
    case 'ready_for_review':
      return 'ready-for-review';
    case 'convert_to_draft':
    case 'converted_to_draft':
    case 'draft':
      return 'converted-to-draft';
    case 'auto_merge_enabled':
      return 'auto-merge-enabled';
    case 'auto_merge_disabled':
      return 'auto-merge-disabled';
    case 'title':
    case 'renamed':
      return 'renamed';
    default:
      return 'other';
  }
}
