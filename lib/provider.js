/** Gitea forge provider: status, actions, code, discussion and viewer reads over the Gitea REST API. */
import { isServedHost } from './config.js';
import { authorOf, checksOf, labelsOf, latestReviews, reviewersOf, timelineKindOf, verdictOf } from './mapping.js';
import { createReviewProvider } from './review.js';
import { actionHostFailure, assertCommit, assertRef, hostFailure, invalidArgument, isCommit, mapPool, parseTotal, prPath, repoPath, toFailure } from './support.js';
import { changeRequestFromUrl, changeRequestUrl, encodePath, repositoryFromRemote, webBase } from './urls.js';

const SEARCH_PAGE = 50;
const VIEWER_SCAN_PAGES = 10;
const MAX_TIMELINE_PAGES = 40;
const COMMIT_PAGE = 50;
const MAX_COMMIT_PAGES = 20;
const MAX_LABELS = 50;
const VIEWER_FILTERS = new Set(['review-requested', 'authored', 'involved']);
const NEWLINE = String.fromCharCode(10);

function repoPathOf(host, owner, name) {
  return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name);
}

function changeRequestKeyOf(ref) {
  const { repository, number } = ref;
  return ('gitea:' + repository.host + '/' + repository.owner + '/' + repository.name + '#' + number).toLowerCase();
}

function staleFailure(ref, headSha, actual) {
  return {
    code: 'stale',
    message: 'change request ' + ref.repository.owner + '/' + ref.repository.name + '#' + ref.number +
      ' head is ' + (actual || 'unknown') + ', not ' + headSha,
  };
}

function actionError(error) {
  if (error.uncertain) return { code: 'unknown', message: error.message };
  if (error.code === 'unauthenticated' || error.code === 'stale') return { code: error.code, message: error.message };
  return { code: 'failed', message: error.message };
}

function mapAutoMergeMethod(value) {
  switch (value) {
    case 'squash':
      return 'squash';
    case 'rebase':
    case 'rebase-merge':
      return 'rebase';
    case 'merge':
    case 'fast-forward-only':
      return 'merge';
    default:
      return null;
  }
}

function mergeCapabilities(repo) {
  const allowMerge = repo?.allow_merge_commits !== false;
  const allowSquash = repo?.allow_squash_merge !== false;
  const allowRebase = repo?.allow_rebase === true || repo?.allow_rebase_explicit === true;
  const allowFastForward = repo?.allow_fast_forward_only_merge === true;
  let methods = [];
  if (allowMerge) methods.push('merge');
  if (allowSquash) methods.push('squash');
  if (allowRebase) methods.push('rebase');
  if (methods.length === 0 && allowFastForward) methods.push('merge');
  const style = repo?.default_merge_style;
  let preferred = null;
  if (style === 'squash') preferred = 'squash';
  else if (style === 'rebase' || style === 'rebase-merge') preferred = 'rebase';
  else if (style === 'merge' || style === 'fast-forward-only') preferred = 'merge';
  if (preferred !== null && methods.includes(preferred)) {
    methods = [preferred].concat(methods.filter((method) => method !== preferred));
  }
  return {
    methods,
    doFor(method) {
      if (method === 'merge') {
        if (allowMerge) return 'merge';
        if (allowFastForward) return 'fast-forward-only';
        return null;
      }
      if (method === 'squash') return allowSquash ? 'squash' : null;
      if (method === 'rebase') {
        if (repo?.allow_rebase === true) return 'rebase';
        if (repo?.allow_rebase_explicit === true) return 'rebase-merge';
        return null;
      }
      return null;
    },
  };
}

function stateOf(pr) {
  if (pr.merged === true) return 'merged';
  return pr.state === 'open' ? 'open' : 'closed';
}

function splitFullName(fullName) {
  if (typeof fullName !== 'string') return null;
  const index = fullName.indexOf('/');
  if (index <= 0 || index === fullName.length - 1) return null;
  const owner = fullName.slice(0, index);
  const name = fullName.slice(index + 1);
  if (name.includes('/')) return null;
  return { owner, name };
}

function issueRepoOf(issue) {
  const meta = issue?.repository;
  if (!meta || typeof meta !== 'object') return null;
  const fromFull = splitFullName(meta.full_name);
  if (fromFull) return fromFull;
  if (typeof meta.owner === 'string' && typeof meta.name === 'string' && meta.owner && meta.name) {
    return { owner: meta.owner, name: meta.name };
  }
  return null;
}

function issueKeyOf(issue) {
  const repo = issueRepoOf(issue);
  if (!repo || !issue || issue.number === undefined) return '';
  return (repo.owner + '/' + repo.name + '#' + issue.number).toLowerCase();
}

function issueMatchesState(issue, state) {
  if (!issue || !issue.pull_request) return false;
  const merged = issue.pull_request.merged === true;
  if (state === 'open') return issue.state === 'open' && !merged;
  if (state === 'merged') return merged;
  return issue.state === 'closed' && !merged;
}

function issueMatchesRepo(issue, repository) {
  if (!repository) return true;
  const repo = issueRepoOf(issue);
  if (!repo) return false;
  return repo.owner.toLowerCase() === String(repository.owner).toLowerCase() &&
    repo.name.toLowerCase() === String(repository.name).toLowerCase();
}

function issueMatchesAuthor(issue, author) {
  if (author === null || author === undefined) return true;
  const login = issue?.user?.login;
  return typeof login === 'string' && login.toLowerCase() === String(author).toLowerCase();
}

function firstLine(text) {
  if (typeof text !== 'string') return '';
  const index = text.indexOf(NEWLINE);
  return (index >= 0 ? text.slice(0, index) : text).trim();
}

function commitOf(commit) {
  const inner = commit?.commit || {};
  const message = typeof inner.message === 'string' ? inner.message : (typeof commit?.message === 'string' ? commit.message : '');
  const parents = Array.isArray(commit?.parents) ? commit.parents : [];
  const author = inner.author?.name || inner.committer?.name || commit?.author?.name || commit?.author?.login || null;
  const authoredAt = inner.author?.date || commit?.created || inner.committer?.date || '';
  return {
    sha: typeof commit?.sha === 'string' ? commit.sha : '',
    parent: typeof parents[0]?.sha === 'string' ? parents[0].sha : null,
    title: firstLine(message),
    author,
    authoredAt,
  };
}

function searchPagedParams(extras) {
  return Object.assign({ type: 'pulls' }, extras);
}

const TIMELINE_STATE_KINDS = new Set([
  'merged', 'closed', 'reopened', 'ready-for-review', 'converted-to-draft',
  'auto-merge-enabled', 'auto-merge-disabled',
]);

export function createGiteaProvider(config, client) {
  const review = createReviewProvider(config, client);

  function writeGate(ref) {
    const unserved = actionHostFailure(config, ref?.repository?.host);
    if (unserved) return unserved;
    const invalid = assertRef(ref, config);
    if (invalid) return { code: 'failed', message: invalid.message };
    return null;
  }

  async function loadViewer(host, signal) {
    const result = await client.request(host, 'GET', '/user', { signal });
    return result.ok && typeof result.data?.login === 'string' ? result.data.login : null;
  }

  function fetchRepo(ref, signal, cache) {
    const repository = ref.repository;
    const key = (repository.host + '/' + repository.owner + '/' + repository.name).toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const promise = client.request(repository.host, 'GET', repoPath(ref), { signal }).then((result) => (
      result.ok ? { ok: true, data: result.data || {} } : { ok: false, error: result.error }
    ));
    cache.set(key, promise);
    return promise;
  }

  async function fetchReviewList(ref, signal) {
    const host = ref.repository.host;
    const reviews = [];
    let truncated = false;
    for (let page = 1; page <= 2; page += 1) {
      const result = await client.request(host, 'GET', prPath(ref) + '/reviews', { query: { limit: 50, page }, signal });
      if (!result.ok) return { failure: toFailure(result.error) };
      const items = Array.isArray(result.data) ? result.data : [];
      reviews.push(...items);
      if (items.length < 50) break;
      if (page === 2) truncated = true;
    }
    return { reviews, truncated };
  }

  async function fetchChecksData(ref, headSha, pr, signal) {
    const host = ref.repository.host;
    const paths = [repoPath(ref)];
    const headFull = splitFullName(pr?.head?.repo?.full_name);
    if (headFull) {
      const headPath = repoPathOf(host, headFull.owner, headFull.name);
      if (!paths.includes(headPath)) paths.push(headPath);
    }
    let lastError = null;
    for (const base of paths) {
      const result = await client.request(host, 'GET', base + '/commits/' + encodeURIComponent(headSha) + '/status', { signal });
      if (result.ok) return checksOf(result.data, config.maxChecks, webBase(config, host));
      lastError = result.error;
      if (result.error.code !== 'not-found') return { failure: toFailure(result.error) };
    }
    if (lastError && lastError.code !== 'not-found') return { failure: toFailure(lastError) };
    return { checks: [], checksRollup: 'none', checksTruncated: false };
  }

  async function countUnresolved(ref, reviews, signal) {
    const host = ref.repository.host;
    let unresolvedThreads = 0;
    let scanned = 0;
    let threadsTruncated = false;
    outer: for (const item of reviews) {
      if (!item || item.state === 'PENDING' || item.state === 'REQUEST_REVIEW') continue;
      if (!(Number(item.comments_count) > 0)) continue;
      const result = await client.request(host, 'GET', prPath(ref) + '/reviews/' + encodeURIComponent(String(item.id)) + '/comments', { signal });
      if (!result.ok) {
        if (result.error.code === 'unauthenticated') return { failure: toFailure(result.error) };
        threadsTruncated = true;
        break;
      }
      const comments = Array.isArray(result.data) ? result.data : [];
      for (const comment of comments) {
        if (scanned >= config.maxReviewThreads) {
          threadsTruncated = true;
          break outer;
        }
        scanned += 1;
        if (!(comment && typeof comment.resolver === 'object' && comment.resolver !== null)) unresolvedThreads += 1;
      }
    }
    return { unresolvedThreads, threadsTruncated };
  }

  async function snapshotOf(ref, viewer, repoCache, signal) {
    const host = ref.repository.host;
    const prResult = await client.request(host, 'GET', prPath(ref), { signal });
    if (!prResult.ok) return toFailure(prResult.error);
    const pr = prResult.data || {};
    const headSha = pr.head?.sha;
    if (!isCommit(headSha)) {
      return { code: 'unavailable', message: 'Gitea reported no head commit for ' + ref.repository.owner + '/' + ref.repository.name + '#' + ref.number };
    }
    const results = await Promise.all([
      fetchRepo(ref, signal, repoCache),
      fetchReviewList(ref, signal),
      fetchChecksData(ref, headSha, pr, signal),
    ]);
    const repoResult = results[0];
    const reviewList = results[1];
    const checks = results[2];
    if (!repoResult.ok) return toFailure(repoResult.error);
    if (reviewList.failure) return reviewList.failure;
    if (checks.failure) return checks.failure;
    const repo = repoResult.data || {};

    const state = stateOf(pr);
    const draft = pr.draft === true;
    const permissions = repo.permissions || {};
    const canMerge = permissions.push === true || permissions.admin === true;
    const viewerLower = viewer ? viewer.toLowerCase() : '';
    const authorLogin = String(pr.user?.login || '').toLowerCase();
    const authoredByViewer = Boolean(viewerLower) && authorLogin === viewerLower;
    const canUpdate = canMerge || authoredByViewer;
    const caps = mergeCapabilities(repo);
    const mergeability = pr.mergeable === true ? 'mergeable' : pr.mergeable === false ? 'conflicting' : 'unknown';
    const mergeReady = state === 'open' && !draft && canMerge && pr.mergeable === true;

    const autoRaw = pr.auto_merge && typeof pr.auto_merge === 'object' ? pr.auto_merge : null;
    const autoEnabled = autoRaw !== null;
    const autoMerge = {
      enabled: autoEnabled,
      method: autoEnabled ? mapAutoMergeMethod(autoRaw.merge_method) : null,
      enabledBy: autoEnabled ? (autoRaw.enabled_by?.login || null) : null,
      canEnable: !autoEnabled && state === 'open' && canMerge && caps.methods.length > 0,
      canDisable: autoEnabled && state === 'open' && canUpdate,
    };

    const branchUpdates = [];
    if (
      state === 'open' && canMerge && pr.mergeable !== false &&
      typeof pr.merge_base === 'string' && typeof pr.base?.sha === 'string' && pr.merge_base !== pr.base.sha
    ) {
      if (repo.allow_merge_update === true) branchUpdates.push('merge');
      if (repo.allow_rebase_update === true) branchUpdates.push('rebase');
    }

    const reviewInfo = reviewersOf(pr, { owner: ref.repository.owner }, reviewList.reviews, reviewList.truncated);
    const unresolved = await countUnresolved(ref, reviewList.reviews, signal);
    if (unresolved.failure) return unresolved.failure;

    const stateChanges = state === 'merged' || !canUpdate ? [] : state === 'open' ? ['close'] : ['reopen'];
    const snapshot = {
      ref: {
        repository: { forge: 'gitea', host, owner: ref.repository.owner, name: ref.repository.name },
        number: ref.number,
      },
      url: typeof pr.html_url === 'string' && pr.html_url ? pr.html_url : changeRequestUrl(config, ref),
      title: typeof pr.title === 'string' ? pr.title : '',
      state,
      draft,
      author: authorOf(pr.user)?.login ?? null,
      headBranch: pr.head?.ref || '',
      headSha,
      baseBranch: pr.base?.ref || '',
      additions: Number(pr.additions) || 0,
      deletions: Number(pr.deletions) || 0,
      mergeability,
      mergeReady,
      mergeMethods: caps.methods,
      autoMerge,
      branchUpdates,
      reviewDecision: reviewInfo.reviewDecision,
      reviewers: reviewInfo.reviewers,
      reviewersTruncated: reviewInfo.reviewersTruncated,
      canRequestReviews: state === 'open' && canMerge,
      checks: checks.checks,
      checksRollup: checks.checksRollup,
      checksTruncated: checks.checksTruncated,
      canRerunChecks: false,
      unresolvedThreads: unresolved.unresolvedThreads,
      threadsTruncated: unresolved.threadsTruncated,
      closingIssues: [],
      closingIssuesTruncated: false,
      updatedAt: pr.updated_at || '',
      closedAt: pr.closed_at || null,
      stateChanges,
    };
    const baseSha = isCommit(pr.merge_base) ? pr.merge_base : (isCommit(pr.base?.sha) ? pr.base.sha : undefined);
    if (baseSha) snapshot.baseSha = baseSha;
    return snapshot;
  }

  async function readPull(ref, signal) {
    const result = await client.request(ref.repository.host, 'GET', prPath(ref), { signal });
    if (!result.ok) return { ok: false, failure: actionError(result.error) };
    return { ok: true, pr: result.data || {} };
  }

  async function mergeInto(ref, method, headSha, schedule, signal) {
    const host = ref.repository.host;
    const pull = await readPull(ref, signal);
    if (!pull.ok) return pull.failure;
    if (pull.pr.head?.sha !== headSha) return staleFailure(ref, headSha, pull.pr.head?.sha);
    const repoResult = await fetchRepo(ref, signal, new Map());
    if (!repoResult.ok) return actionError(repoResult.error);
    const doName = mergeCapabilities(repoResult.data).doFor(method);
    if (!doName) return { code: 'failed', message: "Gitea's repository settings do not allow a " + method + ' merge' };
    const result = await client.request(host, 'POST', prPath(ref) + '/merge', {
      body: { do: doName, head_commit_id: headSha, merge_when_checks_succeed: schedule },
      write: true,
      parse: 'none',
      signal,
    });
    if (result.ok) return undefined;
    if (result.error.maybeStale && !result.error.uncertain) {
      const again = await readPull(ref, signal);
      if (again.ok && again.pr.head?.sha !== headSha) return staleFailure(ref, headSha, again.pr.head?.sha);
    }
    return actionError(result.error);
  }

  async function runSearch(host, params, signal) {
    const items = [];
    let headerTotal = null;
    let truncated = false;
    for (let page = 1; page <= VIEWER_SCAN_PAGES; page += 1) {
      const result = await client.request(host, 'GET', '/repos/issues/search', {
        query: Object.assign(searchPagedParams({}), params, { page, limit: SEARCH_PAGE }),
        signal,
      });
      if (!result.ok) return { failure: toFailure(result.error) };
      if (page === 1) headerTotal = parseTotal(result.headers.get('x-total-count'), null);
      const list = Array.isArray(result.data) ? result.data : [];
      items.push(...list);
      if (list.length < SEARCH_PAGE) break;
      if (page === VIEWER_SCAN_PAGES) truncated = true;
    }
    return { items, headerTotal, truncated };
  }

  function searchExtras(filter, state) {
    const apiState = state === 'open' ? 'open' : 'closed';
    if (filter === 'involved') return { state: apiState };
    if (filter === 'authored') return { state: apiState, created: true };
    return { state: apiState, review_requested: true };
  }

  function filterIssueList(issues, query, viewerLower) {
    const filter = query.filter;
    const author = query.author;
    return issues.filter((issue) => {
      if (!issue || !issue.pull_request) return false;
      if (!issueMatchesState(issue, query.state)) return false;
      if (!issueMatchesRepo(issue, query.repository)) return false;
      if (!issueMatchesAuthor(issue, author)) return false;
      if (filter === 'authored' && author !== null && author !== undefined) {
        const login = String(issue.user?.login || '').toLowerCase();
        if (login !== String(author).toLowerCase()) return false;
      }
      return true;
    });
  }

  async function collectAuthored(query, signal) {
    const result = await runSearch(query.host, searchExtras('authored', query.state), signal);
    if (result.failure) return result;
    return {
      items: filterIssueList(result.items, query, ''),
      headerTotal: result.headerTotal,
      truncated: result.truncated,
      error: null,
    };
  }

  async function collectRequested(query, signal) {
    const result = await runSearch(query.host, searchExtras('review-requested', query.state), signal);
    if (result.failure) return result;
    return {
      items: filterIssueList(result.items, query, ''),
      headerTotal: result.headerTotal,
      truncated: result.truncated,
      error: null,
    };
  }

  async function collectInvolved(query, viewerLower, signal) {
    const seen = new Map();
    const requested = await collectRequested(query, signal);
    if (requested.failure) return requested;
    const requestedKeys = new Set(requested.items.map(issueKeyOf));
    for (const flag of ['reviewed', 'assigned', 'mentioned']) {
      const result = await runSearch(query.host, { state: query.state === 'open' ? 'open' : 'closed', [flag]: true }, signal);
      if (result.failure) return result;
      const filtered = filterIssueList(result.items, query, viewerLower);
      for (const issue of filtered) {
        const key = issueKeyOf(issue);
        if (!key || seen.has(key)) continue;
        if (String(issue.user?.login || '').toLowerCase() === viewerLower) continue;
        if (requestedKeys.has(key)) continue;
        seen.set(key, issue);
      }
    }
    return { items: [...seen.values()], headerTotal: null, truncated: false, error: null };
  }

  async function summarizeIssue(issue, host, viewer, signal) {
    const repoInfo = issueRepoOf(issue);
    if (!repoInfo) return { failure: { code: 'unavailable', message: 'Gitea issue search result did not name its repository' } };
    const ref = {
      repository: { forge: 'gitea', host, owner: repoInfo.owner, name: repoInfo.name },
      number: Number(issue.number),
    };
    const prResult = await client.request(host, 'GET', prPath(ref), { signal });
    if (!prResult.ok) return { failure: toFailure(prResult.error) };
    const pr = prResult.data || {};
    const headSha = pr.head?.sha;
    if (!isCommit(headSha)) {
      return { failure: { code: 'unavailable', message: 'Gitea pull request ' + ref.number + ' reported no head commit' } };
    }
    const results = await Promise.all([
      fetchChecksData(ref, headSha, pr, signal),
      fetchReviewList(ref, signal),
    ]);
    const checks = results[0];
    const reviewList = results[1];
    if (checks.failure) return { failure: checks.failure };
    if (reviewList.failure) return { failure: reviewList.failure };
    const reviewInfo = reviewersOf(pr, { owner: repoInfo.owner }, reviewList.reviews, reviewList.truncated);
    const viewerLower = viewer ? viewer.toLowerCase() : '';
    const latest = latestReviews(reviewList.reviews);
    const mine = viewerLower ? latest.get(viewerLower) : undefined;
    const verdict = verdictOf(mine);
    const viewerReview = verdict ? { verdict, reviewedSha: mine?.commit_id || null } : null;
    const requestedUsers = Array.isArray(pr.requested_reviewers) ? pr.requested_reviewers : [];
    const viewerRequest = viewerLower && requestedUsers.some((user) => String(user?.login || '').toLowerCase() === viewerLower)
      ? { team: null }
      : null;
    return {
      value: {
        ref,
        state: stateOf(pr),
        url: typeof pr.html_url === 'string' && pr.html_url ? pr.html_url : changeRequestUrl(config, ref),
        title: typeof pr.title === 'string' ? pr.title : (typeof issue.title === 'string' ? issue.title : ''),
        draft: pr.draft === true,
        author: authorOf(pr.user || issue.user),
        headSha,
        checksRollup: checks.checksRollup,
        reviewDecision: reviewInfo.reviewDecision,
        viewerReview,
        viewerRequest,
        updatedAt: pr.updated_at || issue.updated_at || '',
        createdAt: pr.created_at || issue.created_at || '',
      },
    };
  }

  async function readTimeline(ref, limit, signal) {
    const host = ref.repository.host;
    const path = repoPath(ref) + '/issues/' + ref.number + '/timeline';
    const first = await client.request(host, 'GET', path, { query: { limit: SEARCH_PAGE, page: 1 }, signal });
    if (!first.ok) return { failure: toFailure(first.error) };
    const firstItems = Array.isArray(first.data) ? first.data : [];
    const total = parseTotal(first.headers.get('x-total-count'), null);
    if (total !== null) {
      const pages = Math.max(1, Math.ceil(total / SEARCH_PAGE));
      let startPage = 1;
      let skipFirst = 0;
      if (total > limit) {
        const skip = total - limit;
        startPage = Math.floor(skip / SEARCH_PAGE) + 1;
        skipFirst = skip - (startPage - 1) * SEARCH_PAGE;
      }
      const byPage = new Map([[1, firstItems]]);
      for (let page = startPage; page <= pages; page += 1) {
        if (byPage.has(page) && page === 1) continue;
        if (byPage.has(page)) continue;
        const result = await client.request(host, 'GET', path, { query: { limit: SEARCH_PAGE, page }, signal });
        if (!result.ok) return { failure: toFailure(result.error) };
        byPage.set(page, Array.isArray(result.data) ? result.data : []);
      }
      const ordered = [];
      for (let page = startPage; page <= pages; page += 1) ordered.push(...(byPage.get(page) || []));
      const entries = ordered.slice(skipFirst);
      return { entries: entries.slice(-limit), truncated: total > limit || entries.length > limit };
    }
    const entries = [...firstItems];
    let page = 1;
    let ended = firstItems.length < SEARCH_PAGE;
    while (!ended && page < MAX_TIMELINE_PAGES) {
      page += 1;
      const result = await client.request(host, 'GET', path, { query: { limit: SEARCH_PAGE, page }, signal });
      if (!result.ok) return { failure: toFailure(result.error) };
      const items = Array.isArray(result.data) ? result.data : [];
      entries.push(...items);
      if (items.length < SEARCH_PAGE) ended = true;
    }
    const truncated = !ended || entries.length > limit;
    return { entries: entries.slice(-limit), truncated };
  }

  async function readCommits(ref, signal) {
    const host = ref.repository.host;
    const path = prPath(ref);
    const prResult = await client.request(host, 'GET', path, { signal });
    if (!prResult.ok) return { failure: toFailure(prResult.error) };
    const pr = prResult.data || {};
    const headSha = pr.head?.sha;
    const fetchPage = async (page) => {
      const result = await client.request(host, 'GET', path + '/commits', {
        query: { page, limit: COMMIT_PAGE, verification: 'false', files: 'false' },
        signal,
      });
      if (!result.ok) return { failure: toFailure(result.error) };
      return {
        items: Array.isArray(result.data) ? result.data : [],
        total: parseTotal(result.headers.get('x-total-count'), null),
      };
    };
    const first = await fetchPage(1);
    if (first.failure) return first;
    const firstItems = first.items;
    const total = first.total;
    const limit = config.maxCommits;
    if (firstItems.length === 0) {
      return { failure: { code: 'unavailable', message: 'Gitea lists no commits for pull request ' + ref.number } };
    }
    const newestFirst = firstItems.length > 1 && firstItems[0]?.sha === headSha;
    let ordered;
    let truncated;
    if (newestFirst) {
      if (total !== null) {
        const pages = Math.max(1, Math.ceil(total / COMMIT_PAGE));
        const take = Math.min(limit, total);
        const skip = total - take;
        const startPage = Math.floor(skip / COMMIT_PAGE) + 1;
        const byPage = new Map([[1, firstItems]]);
        for (let page = startPage; page <= pages; page += 1) {
          if (byPage.has(page)) continue;
          const result = await fetchPage(page);
          if (result.failure) return result;
          byPage.set(page, result.items);
        }
        const allNewest = [];
        for (let page = startPage; page <= pages; page += 1) allNewest.push(...(byPage.get(page) || []));
        const offset = skip - (startPage - 1) * COMMIT_PAGE;
        ordered = allNewest.slice(offset, offset + take).reverse();
        truncated = total > limit;
      } else {
        const allNewest = [...firstItems];
        let page = 1;
        let ended = firstItems.length < COMMIT_PAGE;
        while (!ended && page < MAX_COMMIT_PAGES) {
          page += 1;
          const result = await fetchPage(page);
          if (result.failure) return result;
          allNewest.push(...result.items);
          if (result.items.length < COMMIT_PAGE) ended = true;
        }
        ordered = allNewest.reverse().slice(0, limit);
        truncated = !ended || allNewest.length > limit;
      }
    } else {
      const allOldest = [...firstItems];
      let page = 1;
      let ended = firstItems.length < COMMIT_PAGE;
      while (!ended && page < MAX_COMMIT_PAGES && (total === null ? allOldest.length <= limit : allOldest.length < Math.min(total, limit))) {
        page += 1;
        const result = await fetchPage(page);
        if (result.failure) return result;
        allOldest.push(...result.items);
        if (result.items.length < COMMIT_PAGE) ended = true;
      }
      ordered = allOldest.slice(0, limit);
      truncated = total !== null ? total > limit : (!ended || allOldest.length > limit);
    }
    const commits = ordered.map(commitOf).filter((commit) => isCommit(commit.sha));
    const resultHead = isCommit(headSha) ? headSha : (newestFirst ? (firstItems[0]?.sha || '') : (ordered[ordered.length - 1]?.sha || ordered[0]?.sha || ''));
    if (!isCommit(resultHead)) {
      return { failure: { code: 'unavailable', message: 'Gitea reported no head commit for pull request ' + ref.number } };
    }
    return { headSha: resultHead, commits, truncated };
  }

  async function readDescription(ref, signal) {
    const invalid = assertRef(ref, config);
    if (invalid) return invalid;
    const host = ref.repository.host;
    const result = await client.request(host, 'GET', prPath(ref), { signal });
    if (!result.ok) return toFailure(result.error);
    const pr = result.data || {};
    const labelInfo = labelsOf(pr, MAX_LABELS);
    return {
      body: typeof pr.body === 'string' ? pr.body : '',
      labels: labelInfo.labels,
      labelsTruncated: labelInfo.labelsTruncated,
      images: {},
      imagesExpireAt: null,
      createdAt: pr.created_at || '',
    };
  }

  async function addComment(ref, body, signal) {
    const gate = writeGate(ref);
    if (gate) return gate;
    if (typeof body !== 'string' || body.length === 0) invalidArgument('comment body must be a non-empty string');
    const result = await client.request(ref.repository.host, 'POST', repoPath(ref) + '/issues/' + ref.number + '/comments', {
      body: { body },
      write: true,
      signal,
    });
    if (!result.ok) return actionError(result.error);
    if (result.data?.id === undefined || result.data?.id === null) {
      return { code: 'unknown', message: 'Gitea accepted the comment request but its response named no comment id' };
    }
    return undefined;
  }

  async function readActivity(ref, signal) {
    const invalid = assertRef(ref, config);
    if (invalid) return invalid;
    const host = ref.repository.host;
    const prResult = await client.request(host, 'GET', prPath(ref), { signal });
    if (!prResult.ok) return toFailure(prResult.error);
    const pr = prResult.data || {};
    const [userResult, timeline, reviewList, commitsResult] = await Promise.all([
      client.request(host, 'GET', '/user', { signal }),
      readTimeline(ref, config.maxTimelineItems, signal),
      fetchReviewList(ref, signal),
      readCommits(ref, signal),
    ]);
    if (timeline.failure) return timeline.failure;
    if (reviewList.failure) return reviewList.failure;
    const viewer = userResult.ok && typeof userResult.data?.login === 'string' ? userResult.data.login : null;
    const reviewById = new Map();
    for (const item of reviewList.reviews || []) {
      if (item && item.id !== undefined) reviewById.set(String(item.id), item);
    }
    const commitsOk = !commitsResult.failure && Array.isArray(commitsResult.commits);
    const commits = commitsOk ? commitsResult.commits : [];
    const commitBySha = new Map();
    for (const commit of commits) if (commit.sha) commitBySha.set(commit.sha, commit);

    const items = [];
    const seenCommitShas = new Set();
    for (const entry of timeline.entries || []) {
      if (!entry || typeof entry !== 'object') continue;
      const rawType = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
      const normalizedType = rawType === 'commit_ref' ? 'commit' : rawType;
      const kind = timelineKindOf(normalizedType);
      const actor = authorOf(entry.user);
      const at = entry.created_at || entry.updated_at || '';
      if (kind === 'comment') {
        if (typeof entry.body !== 'string' || entry.body.length === 0) {
          items.push({ at, actor, kind: 'other', text: rawType });
        } else {
          items.push({ at, actor, kind: 'comment', body: entry.body, url: entry.html_url || null });
        }
        continue;
      }
      if (kind === 'review') {
        const found = entry.review_id !== undefined && entry.review_id !== null ? reviewById.get(String(entry.review_id)) : undefined;
        items.push({
          at, actor, kind: 'review',
          verdict: verdictOf(found) || 'commented',
          body: typeof entry.body === 'string' ? entry.body : (found?.body || ''),
          comments: Number(found?.comments_count) || 0,
          url: entry.html_url || found?.html_url || null,
        });
        continue;
      }
      if (kind === 'commit') {
        const sha = String(entry.ref_commit_sha || entry.commit_id || entry.sha || '');
        if (!sha) {
          items.push({ at, actor, kind: 'other', text: entry.body || 'commit' });
        } else {
          seenCommitShas.add(sha);
          const full = commitBySha.get(sha);
          items.push({ at, actor, kind: 'commit', sha, title: full?.title || firstLine(entry.body) || '' });
        }
        continue;
      }
      if (kind === 'review-requested') {
        items.push({ at, actor, kind: 'review-requested', reviewer: entry.assignee?.login || entry.assignee_team?.name || null });
        continue;
      }
      if (kind === 'renamed') {
        items.push({ at, actor, kind: 'renamed', from: String(entry.old_title ?? ''), to: String(entry.new_title ?? '') });
        continue;
      }
      if (TIMELINE_STATE_KINDS.has(kind)) {
        items.push({ at, actor, kind });
        continue;
      }
      items.push({
        at, actor, kind: 'other',
        text: typeof entry.body === 'string' && entry.body ? entry.body : (entry.ref_action || rawType || 'event'),
      });
    }
    for (const commit of commits) {
      if (seenCommitShas.has(commit.sha)) continue;
      items.push({ at: commit.authoredAt || '', actor: null, kind: 'commit', sha: commit.sha, title: commit.title });
    }
    items.sort((left, right) => {
      const a = Date.parse(left.at || '');
      const b = Date.parse(right.at || '');
      return (Number.isFinite(a) ? a : 0) - (Number.isFinite(b) ? b : 0);
    });
    const bounded = items.slice(-config.maxTimelineItems);
    const truncated = timeline.truncated || (commitsOk && commitsResult.truncated === true) || items.length > config.maxTimelineItems;
    return {
      items: bounded,
      truncated,
      viewerCanComment: Boolean(viewer) && pr.state === 'open' && !pr.merged,
    };
  }

  const history = {
    async commits(ref, signal) {
      const invalid = assertRef(ref, config);
      if (invalid) return invalid;
      const result = await readCommits(ref, signal);
      if (result.failure) return result.failure;
      return { headSha: result.headSha, commits: result.commits, truncated: result.truncated };
    },
    async compare(ref, base, head, signal) {
      const invalid = assertRef(ref, config);
      if (invalid) return invalid;
      assertCommit(base, 'base commit');
      assertCommit(head, 'head commit');
      const result = await client.request(ref.repository.host, 'GET', repoPath(ref) + '/compare/' + encodeURIComponent(base + '...' + head), {
        query: { output: 'diff' },
        parse: 'text',
        accept: 'text/plain',
        signal,
      });
      if (!result.ok) return toFailure(result.error);
      return result.data;
    },
  };

  const actions = {
    async markReady(ref, signal) {
      const gate = writeGate(ref);
      if (gate) return gate;
      return {
        code: 'failed',
        message: "Gitea's API cannot mark a draft pull request ready for review; convert it in the Gitea web interface",
      };
    },
    async merge(ref, request, signal) {
      const gate = writeGate(ref);
      if (gate) return gate;
      const method = request?.method;
      if (method !== 'merge' && method !== 'squash' && method !== 'rebase') {
        invalidArgument("merge method must be 'merge', 'squash' or 'rebase'");
      }
      assertCommit(request?.headSha);
      return mergeInto(ref, method, request.headSha, false, signal);
    },
    async changeState(ref, change, signal) {
      const gate = writeGate(ref);
      if (gate) return gate;
      if (change === 'ready') {
        return { code: 'failed', message: "Gitea's API cannot mark a draft pull request ready for review; convert it in the Gitea web interface" };
      }
      if (change === 'draft') {
        return { code: 'failed', message: "Gitea's API cannot convert a pull request to draft; use the Gitea web interface" };
      }
      if (change !== 'close' && change !== 'reopen') invalidArgument('change state must be ready, draft, close or reopen');
      const pull = await readPull(ref, signal);
      if (!pull.ok) return pull.failure;
      const state = stateOf(pull.pr);
      if (change === 'close') {
        if (state === 'closed') return undefined;
        if (state === 'merged') return { code: 'failed', message: 'A merged pull request cannot be closed' };
      } else {
        if (state === 'open') return undefined;
        if (state === 'merged') return { code: 'failed', message: 'A merged pull request cannot be reopened' };
      }
      const result = await client.request(ref.repository.host, 'PATCH', prPath(ref), {
        body: { state: change === 'close' ? 'closed' : 'open' },
        write: true,
        parse: 'none',
        signal,
      });
      return result.ok ? undefined : actionError(result.error);
    },
    async setAutoMerge(ref, request, signal) {
      const gate = writeGate(ref);
      if (gate) return gate;
      if (!request || typeof request.enabled !== 'boolean') invalidArgument('auto-merge request must carry enabled');
      if (!request.enabled) {
        const pull = await readPull(ref, signal);
        if (!pull.ok) return pull.failure;
        if (!pull.pr.auto_merge) return undefined;
        const result = await client.request(ref.repository.host, 'DELETE', prPath(ref) + '/merge', {
          write: true, parse: 'none', signal,
        });
        if (result.ok) return undefined;
        if (!result.error.uncertain) {
          const again = await readPull(ref, signal);
          if (again.ok && !again.pr.auto_merge) return undefined;
        }
        return actionError(result.error);
      }
      const method = request.method;
      if (method !== 'merge' && method !== 'squash' && method !== 'rebase') {
        invalidArgument("auto-merge method must be 'merge', 'squash' or 'rebase'");
      }
      assertCommit(request.headSha);
      const pull = await readPull(ref, signal);
      if (!pull.ok) return pull.failure;
      if (stateOf(pull.pr) !== 'open') return { code: 'failed', message: 'Automatic merge can only be enabled on an open pull request' };
      return mergeInto(ref, method, request.headSha, true, signal);
    },
    async updateBranch(ref, request, signal) {
      const gate = writeGate(ref);
      if (gate) return gate;
      const method = request?.method;
      if (method !== 'merge' && method !== 'rebase') invalidArgument("branch update method must be 'merge' or 'rebase'");
      assertCommit(request?.headSha);
      const pull = await readPull(ref, signal);
      if (!pull.ok) return pull.failure;
      if (pull.pr.head?.sha !== request.headSha) return staleFailure(ref, request.headSha, pull.pr.head?.sha);
      const result = await client.request(ref.repository.host, 'POST', prPath(ref) + '/update', {
        query: { style: method }, write: true, parse: 'none', signal,
      });
      if (result.ok) return undefined;
      if (result.error.maybeStale && !result.error.uncertain) {
        const again = await readPull(ref, signal);
        if (again.ok && again.pr.head?.sha !== request.headSha) return staleFailure(ref, request.headSha, again.pr.head?.sha);
      }
      return actionError(result.error);
    },
    reviewers: {
      async requestReviews(ref, request, signal) {
        const gate = writeGate(ref);
        if (gate) return gate;
        const reviewers = Array.isArray(request?.reviewers) ? request.reviewers : invalidArgument('reviewers must be an array');
        const logins = [];
        for (const entry of reviewers) {
          if (!entry || typeof entry !== 'object') invalidArgument('each reviewer must carry a kind and login');
          if (entry.kind === 'team') {
            return { code: 'failed', message: 'Gitea review requests name teams by slug, which this provider does not resolve from team logins' };
          }
          if (typeof entry.login !== 'string' || entry.login.length === 0) invalidArgument('reviewer login must be a non-empty string');
          if (!logins.includes(entry.login)) logins.push(entry.login);
        }
        if (logins.length === 0) return undefined;
        const result = await client.request(ref.repository.host, 'POST', prPath(ref) + '/requested_reviewers', {
          body: { reviewers: logins, team_reviewers: [] }, write: true, parse: 'none', signal,
        });
        return result.ok ? undefined : actionError(result.error);
      },
      async reviewerCandidates(ref, query, signal) {
        const invalid = assertRef(ref, config);
        if (invalid) return invalid;
        const result = await client.request(ref.repository.host, 'GET', repoPath(ref) + '/reviewers', { signal });
        if (!result.ok) return toFailure(result.error);
        const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
        const list = Array.isArray(result.data) ? result.data : [];
        const candidates = [];
        for (const user of list) {
          if (!user || typeof user.login !== 'string') continue;
          const name = typeof user.full_name === 'string' && user.full_name ? user.full_name : null;
          if (needle) {
            const login = user.login.toLowerCase();
            const full = name ? name.toLowerCase() : '';
            if (!login.includes(needle) && !full.includes(needle)) continue;
          }
          candidates.push({
            login: user.login,
            name,
            avatarUrl: user.avatar_url || null,
            suggested: false,
          });
          if (candidates.length >= 50) break;
        }
        return candidates;
      },
    },
  };

  const code = {
    async diff(ref, headSha, signal, base) {
      const invalid = assertRef(ref, config);
      if (invalid) return invalid;
      assertCommit(headSha);
      const host = ref.repository.host;
      const prResult = await client.request(host, 'GET', prPath(ref), { signal });
      if (!prResult.ok) return toFailure(prResult.error);
      const actual = prResult.data?.head?.sha;
      if (actual !== headSha) return staleFailure(ref, headSha, actual);
      const result = await client.request(host, 'GET', prPath(ref) + '.diff', {
        parse: 'text', accept: 'text/plain', signal,
      });
      if (!result.ok) return toFailure(result.error);
      return result.data;
    },
    async fileText(ref, commit, path, signal) {
      const invalid = assertRef(ref, config);
      if (invalid) return invalid;
      assertCommit(commit, 'commit');
      if (typeof path !== 'string' || path.length === 0) invalidArgument('file path must be a non-empty string');
      const result = await client.request(ref.repository.host, 'GET', repoPath(ref) + '/raw/' + encodePath(path), {
        query: { ref: commit }, parse: 'text', accept: '*/*', signal,
      });
      if (!result.ok) return toFailure(result.error);
      return result.data;
    },
    fileUrl(ref, commit, path) {
      const { repository } = ref;
      return webBase(config, repository.host) + '/' + encodeURIComponent(repository.owner) + '/' +
        encodeURIComponent(repository.name) + '/src/commit/' + encodeURIComponent(commit) + '/' + encodePath(path);
    },
    async mergeBase(ref, base, head, signal) {
      const invalid = assertRef(ref, config);
      if (invalid) return invalid;
      assertCommit(base, 'base commit');
      assertCommit(head, 'head commit');
      const result = await client.request(ref.repository.host, 'GET', repoPath(ref) + '/compare/' + encodeURIComponent(base + '...' + head), { signal });
      if (!result.ok) return toFailure(result.error);
      const mergeBase = result.data?.merge_base_commit?.sha;
      if (!isCommit(mergeBase)) {
        return { code: 'unavailable', message: 'Gitea reported no merge base for ' + base + ' and ' + head };
      }
      return mergeBase;
    },
    history,
  };

  const discussion = {
    readDescription,
    readActivity,
    addComment,
  };

  const viewer = {
    hosts: config.viewerHosts,
    filters: VIEWER_FILTERS,
    maxItems: config.maxViewerItems,
    async list(query, signal) {
      if (!query || typeof query !== 'object') invalidArgument('viewer query must be an object');
      const host = typeof query.host === 'string' ? query.host.toLowerCase() : '';
      if (!isServedHost(config, host)) {
        return { code: 'unsupported', message: 'This provider does not list change requests on ' + (query.host || 'that host') };
      }
      if (!VIEWER_FILTERS.has(query.filter)) {
        return { code: 'unsupported', message: 'This provider does not read the ' + String(query.filter) + ' list' };
      }
      if (!Number.isSafeInteger(query.limit) || query.limit <= 0 || query.limit > config.maxViewerItems) {
        invalidArgument('viewer list limit must be a positive integer no greater than ' + config.maxViewerItems);
      }
      if (query.state !== 'open' && query.state !== 'closed' && query.state !== 'merged') {
        invalidArgument("viewer list state must be 'open', 'closed' or 'merged'");
      }
      if (query.order !== 'updated' && query.order !== 'newest' && query.order !== 'oldest') {
        invalidArgument("viewer list order must be 'updated', 'newest' or 'oldest'");
      }
      if (query.author !== null && query.author !== undefined && typeof query.author !== 'string') {
        invalidArgument('viewer list author must be a login or null');
      }
      if (query.repository !== null && query.repository !== undefined) {
        if (typeof query.repository !== 'object' || typeof query.repository.owner !== 'string' || typeof query.repository.name !== 'string') {
          invalidArgument('viewer list repository must carry owner and name or be null');
        }
      }
      const normalized = {
        host, filter: query.filter, state: query.state, order: query.order,
        author: typeof query.author === 'string' ? query.author : null,
        repository: query.repository || null,
        limit: query.limit,
      };
      const userResult = await client.request(host, 'GET', '/user', { signal });
      if (!userResult.ok) return toFailure(userResult.error);
      const viewerLogin = typeof userResult.data?.login === 'string' ? userResult.data.login : null;
      if (!viewerLogin) return { code: 'unavailable', message: 'Gitea /user returned no login' };
      const viewerLower = viewerLogin.toLowerCase();
      if (normalized.filter === 'authored' && normalized.author !== null && normalized.author.toLowerCase() !== viewerLower) {
        return { viewer: viewerLogin, items: [], total: 0 };
      }

      let collected;
      if (normalized.filter === 'authored') collected = await collectAuthored(normalized, signal);
      else if (normalized.filter === 'review-requested') collected = await collectRequested(normalized, signal);
      else collected = await collectInvolved(normalized, viewerLower, signal);
      if (collected.failure) return collected.failure;

      const issues = collected.items.slice();
      const timeOf = (issue, order) => {
        const raw = order === 'updated' ? (issue.updated_at || issue.created_at) : issue.created_at;
        const value = Date.parse(raw || '');
        return Number.isFinite(value) ? value : 0;
      };
      issues.sort((left, right) => {
        const delta = normalized.order === 'oldest'
          ? timeOf(left, 'newest') - timeOf(right, 'newest')
          : timeOf(right, normalized.order) - timeOf(left, normalized.order);
        if (delta !== 0) return delta;
        return normalized.order === 'oldest'
          ? Number(left.number) - Number(right.number)
          : Number(right.number) - Number(left.number);
      });
      const unfilteredOpen = normalized.repository === null && normalized.author === null && normalized.state === 'open' &&
        normalized.filter !== 'involved' && collected.headerTotal !== null && collected.headerTotal !== undefined;
      const total = unfilteredOpen ? collected.headerTotal : issues.length;
      const chosen = issues.slice(0, normalized.limit);
      const summaries = await mapPool(chosen, config.maxConcurrentRequests, async (issue) => summarizeIssue(issue, host, viewerLogin, signal));
      const items = [];
      for (const summary of summaries) {
        if (summary.failure) return summary.failure;
        items.push(summary.value);
      }
      return { viewer: viewerLogin, items, total: Math.max(total, items.length) };
    },
    async count(host, signal) {
      const normalizedHost = typeof host === 'string' ? host.toLowerCase() : '';
      if (!isServedHost(config, normalizedHost)) {
        return { code: 'unsupported', message: 'This provider does not list change requests on ' + (host || 'that host') };
      }
      const userResult = await client.request(normalizedHost, 'GET', '/user', { signal });
      if (!userResult.ok) return toFailure(userResult.error);
      const viewerLogin = typeof userResult.data?.login === 'string' ? userResult.data.login : null;
      if (!viewerLogin) return { code: 'unavailable', message: 'Gitea /user returned no login' };
      const viewerLower = viewerLogin.toLowerCase();
      const queryBase = {
        host: normalizedHost, state: 'open', author: null, repository: null,
      };
      const authored = await collectAuthored(Object.assign({}, queryBase, { filter: 'authored' }), signal);
      if (authored.failure) return authored.failure;
      const requested = await collectRequested(Object.assign({}, queryBase, { filter: 'review-requested' }), signal);
      if (requested.failure) return requested.failure;
      const authoredKeys = new Set(authored.items.map(issueKeyOf));
      const requestedKeys = new Set(requested.items.map(issueKeyOf));
      const involvedKeys = new Set();
      for (const flag of ['reviewed', 'assigned', 'mentioned']) {
        const result = await runSearch(normalizedHost, { state: 'open', [flag]: true }, signal);
        if (result.failure) return result.failure;
        for (const issue of result.items) {
          if (!issue || !issue.pull_request || !issueMatchesState(issue, 'open')) continue;
          const key = issueKeyOf(issue);
          if (!key || authoredKeys.has(key) || requestedKeys.has(key)) continue;
          if (String(issue.user?.login || '').toLowerCase() === viewerLower) continue;
          involvedKeys.add(key);
        }
      }
      const authoredCount = authored.headerTotal !== null && authored.headerTotal !== undefined ? authored.headerTotal : authored.items.length;
      const requestedCount = requested.headerTotal !== null && requested.headerTotal !== undefined ? requested.headerTotal : requested.items.length;
      return new Map([
        ['authored', authoredCount],
        ['review-requested', requestedCount],
        ['involved', involvedKeys.size],
      ]);
    },
  };

  return {
    forge: 'gitea',
    hosts: config.hosts,
    label: 'Gitea',
    changeRequestNoun: 'pull-request',
    status: {
      snapshotBatchSize: config.snapshotBatchSize,
      async fetch(refs, signal) {
        const results = new Map();
        if (!Array.isArray(refs)) return results;
        const byHost = new Map();
        for (const ref of refs) {
          const invalid = assertRef(ref, config);
          if (invalid) {
            results.set(changeRequestKeyOf(ref), invalid);
            continue;
          }
          const host = ref.repository.host;
          if (!byHost.has(host)) byHost.set(host, []);
          byHost.get(host).push(ref);
        }
        for (const [host, group] of byHost) {
          const viewerLogin = await loadViewer(host, signal);
          const cache = new Map();
          const entries = await mapPool(group, config.maxConcurrentRequests, async (ref) => [
            ref, await snapshotOf(ref, viewerLogin, cache, signal),
          ]);
          for (const [ref, value] of entries) results.set(changeRequestKeyOf(ref), value);
        }
        return results;
      },
      async fetchChecks(ref, signal) {
        const invalid = assertRef(ref, config);
        if (invalid) return invalid;
        const viewerLogin = await loadViewer(ref.repository.host, signal);
        return snapshotOf(ref, viewerLogin, new Map(), signal);
      },
    },
    actions,
    code,
    review,
    discussion,
    viewer,
    repositoryFromRemote(remote) {
      return repositoryFromRemote(config, remote);
    },
    changeRequestFromUrl(url) {
      return changeRequestFromUrl(config, url);
    },
    changeRequestUrl(ref) {
      return changeRequestUrl(config, ref);
    },
    async findByHead(repository, branch, signal) {
      const unserved = hostFailure(config, repository?.host);
      if (unserved) return unserved;
      if (!repository || (typeof repository.forge === 'string' && repository.forge !== 'gitea')) {
        return { code: 'unavailable', message: 'findByHead requires a Gitea repository' };
      }
      if (typeof repository.owner !== 'string' || !repository.owner || typeof repository.name !== 'string' || !repository.name) {
        invalidArgument('repository owner and name must be non-empty');
      }
      if (typeof branch !== 'string' || branch.length === 0) invalidArgument('branch must be a non-empty string');
      const host = repository.host;
      const repoResult = await client.request(host, 'GET', '/repos/' + encodeURIComponent(repository.owner) + '/' + encodeURIComponent(repository.name), { signal });
      if (!repoResult.ok) return toFailure(repoResult.error);
      if (repoResult.data?.default_branch === branch) return [];
      const fullName = (repository.owner + '/' + repository.name).toLowerCase();
      const refs = [];
      for (let page = 1; page <= VIEWER_SCAN_PAGES; page += 1) {
        const result = await client.request(host, 'GET', '/repos/' + encodeURIComponent(repository.owner) + '/' + encodeURIComponent(repository.name) + '/pulls', {
          query: { state: 'open', page, limit: SEARCH_PAGE }, signal,
        });
        if (!result.ok) return toFailure(result.error);
        const list = Array.isArray(result.data) ? result.data : [];
        for (const pr of list) {
          if (!pr || pr.merged === true || pr.state !== 'open') continue;
          if (pr.head?.ref !== branch) continue;
          const headRepo = pr.head?.repo;
          if (headRepo && typeof headRepo.full_name === 'string' && headRepo.full_name.toLowerCase() !== fullName) continue;
          if (typeof pr.number === 'number' && Number.isSafeInteger(pr.number) && pr.number > 0) {
            refs.push({ repository: { forge: 'gitea', host, owner: repository.owner, name: repository.name }, number: pr.number });
          }
        }
        if (list.length < SEARCH_PAGE) break;
      }
      refs.sort((left, right) => right.number - left.number);
      return refs;
    },
    async readiness(host, signal) {
      const normalizedHost = typeof host === 'string' ? host.toLowerCase() : String(host || '');
      if (!isServedHost(config, normalizedHost)) {
        return {
          state: 'unavailable',
          message: 'forge-gitea does not serve ' + normalizedHost + '; add it to the provider hosts setting',
          signIn: null,
        };
      }
      const result = await client.request(normalizedHost, 'GET', '/user', { signal });
      if (result.ok) return { state: 'ready', message: null, signIn: null };
      if (result.error.code === 'unauthenticated') {
        return {
          state: 'unauthenticated',
          message: 'Configure a Gitea access token in the plugin tokens setting, a GITEA_TOKEN_<HOST> environment variable, or the GITEA_TOKEN credential',
          signIn: null,
        };
      }
      return { state: 'unavailable', message: result.error.message, signIn: null };
    },
  };
}
