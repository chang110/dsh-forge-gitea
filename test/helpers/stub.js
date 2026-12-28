/** In-memory Gitea REST stub and test fixtures. */
import { normalizeConfig } from '../../lib/config.js';
import { GiteaClient } from '../../lib/client.js';
import { createGiteaProvider } from '../../lib/provider.js';

export const HEAD = 'a'.repeat(40);
export const HEAD2 = 'd'.repeat(40);
export const BASE = 'b'.repeat(40);
export const MERGE_BASE = 'c'.repeat(40);
export const C1 = '1'.repeat(40);
export const C2 = '2'.repeat(40);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function empty(status = 204) {
  return new Response(null, { status });
}

export function text(value, status = 200, headers = {}) {
  return new Response(value, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...headers },
  });
}

export function makeConfig(overrides = {}) {
  return normalizeConfig({
    hosts: ['gitea.example'],
    tokens: { 'gitea.example': 'secret' },
    ...overrides,
  });
}

export class Stub {
  constructor() {
    this.requireAuth = true;
    this.requests = [];
    this.failures = new Map();
    this.repo = {
      id: 1,
      name: 'demo',
      owner: { login: 'octo', username: 'octo' },
      full_name: 'octo/demo',
      default_branch: 'main',
      permissions: { admin: true, push: true, pull: true },
      allow_merge_commits: true,
      allow_squash_merge: true,
      allow_rebase: true,
      allow_rebase_explicit: false,
      allow_rebase_update: false,
      allow_merge_update: true,
      allow_fast_forward_only_merge: false,
      default_merge_style: 'merge',
      has_actions: true,
    };
    this.pr = {
      id: 7,
      number: 7,
      user: { login: 'alice', full_name: 'Alice', avatar_url: 'https://avatars/alice', type: 'User' },
      title: 'Add widget',
      body: 'Body text',
      labels: [
        { name: 'bug', color: 'ff0000' },
        { name: 'feature', color: '#00ff00' },
      ],
      state: 'open',
      draft: true,
      mergeable: true,
      merged: false,
      merged_at: null,
      merge_base: MERGE_BASE,
      base: { ref: 'main', sha: BASE, repo: { full_name: 'octo/demo' } },
      head: { ref: 'feature', sha: HEAD, repo: { full_name: 'octo/demo' } },
      additions: 10,
      deletions: 2,
      requested_reviewers: [{ login: 'bob', full_name: 'Bob Builder', avatar_url: 'https://avatars/bob', type: 'User' }],
      requested_reviewers_teams: [{ id: 3, name: 'Core', organization: { username: 'octo', name: 'Octo' } }],
      auto_merge: { enabled_by: { login: 'alice' }, merge_method: 'squash' },
      html_url: 'https://gitea.example/octo/demo/pulls/7',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-03T00:00:00Z',
      closed_at: null,
    };
    this.prs = [this.pr];
    this.extraPrs = {};
    this.reviews = [
      {
        id: 11, state: 'APPROVED', user: { login: 'bob', full_name: 'Bob', avatar_url: 'https://avatars/bob', type: 'User' },
        commit_id: HEAD, body: 'lgtm', comments_count: 2, submitted_at: '2026-01-02T00:00:00Z',
        html_url: 'https://gitea.example/octo/demo/pulls/7#pullreview-11',
      },
      {
        id: 12, state: 'PENDING', user: { login: 'alice', type: 'User' },
        commit_id: HEAD, body: '', comments_count: 1, submitted_at: null, html_url: '',
      },
      {
        id: 14, state: 'REQUEST_CHANGES', user: { login: 'bob', type: 'User' },
        commit_id: HEAD, body: 'fix it', comments_count: 1, submitted_at: '2026-01-02T12:00:00Z',
        html_url: 'https://gitea.example/octo/demo/pulls/7#pullreview-14',
      },
    ];
    this.reviewComments = {
      11: [
        {
          id: 101, body: 'nit here', path: 'src/a.js', position: 3, original_position: 3,
          commit_id: HEAD, original_commit_id: HEAD, diff_hunk: '@@ -1 +1 @@',
          resolver: null, user: { login: 'bob', type: 'User' }, html_url: 'https://gitea.example/c/101',
          created_at: '2026-01-02T00:01:00Z',
        },
        {
          id: 102, body: 'resolved one', path: 'src/b.js', position: 0, original_position: 5,
          commit_id: HEAD, original_commit_id: C1, diff_hunk: '@@ -5 +5 @@',
          resolver: { login: 'alice', type: 'User' }, user: { login: 'bob', type: 'User' },
          html_url: 'https://gitea.example/c/102', created_at: '2026-01-02T00:02:00Z',
        },
      ],
      14: [
        {
          id: 141, body: 'old line', path: 'src/c.js', position: 7, original_position: 7,
          commit_id: HEAD, original_commit_id: HEAD, diff_hunk: '@@ -7 +7 @@',
          resolver: null, user: { login: 'bob', type: 'User' }, html_url: null,
          created_at: '2026-01-02T12:01:00Z',
        },
      ],
    };
    this.status = {
      state: 'failure',
      total_count: 2,
      statuses: [
        { context: 'ci/test', status: 'failure', target_url: 'https://ci/test/1', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:05:00Z' },
        { context: 'ci/lint', status: 'success', target_url: null, created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:06:00Z' },
      ],
    };
    this.timeline = [
      { type: 'comment', id: 1, body: 'first comment', user: { login: 'alice', type: 'User' }, created_at: '2026-01-01T01:00:00Z', html_url: 'https://gitea.example/issuecomment/1' },
      { type: 'ready_for_review', id: 2, user: { login: 'alice', type: 'User' }, created_at: '2026-01-01T02:00:00Z' },
      { type: 'commit_ref', id: 3, ref_commit_sha: C1, commit_id: C1, body: 'first commit', user: { login: 'alice', type: 'User' }, created_at: '2026-01-01T00:30:00Z' },
      { type: 'review', id: 4, review_id: 11, body: 'lgtm', user: { login: 'bob', type: 'User' }, created_at: '2026-01-02T00:00:00Z', html_url: 'https://gitea.example/review/11' },
      { type: 'review_requested', id: 5, assignee: { login: 'carol' }, user: { login: 'alice', type: 'User' }, created_at: '2026-01-02T03:00:00Z' },
      { type: 'renamed', id: 6, old_title: 'Old', new_title: 'Add widget', user: { login: 'alice', type: 'User' }, created_at: '2026-01-02T04:00:00Z' },
    ];
    this.timelineTotal = null;
    this.commits = [
      { sha: C1, created: '2026-01-01T00:30:00Z', parents: [], commit: { message: 'first commit\n\nbody', author: { name: 'Alice', date: '2026-01-01T00:30:00Z' } } },
      { sha: HEAD, created: '2026-01-02T00:00:00Z', parents: [{ sha: C1 }], commit: { message: 'second commit', author: { name: 'Alice', date: '2026-01-02T00:00:00Z' } } },
    ];
    this.commitsTotal = null;
    this.commitsNewestFirst = false;
    this.users = [
      { login: 'bob', full_name: 'Bob Builder', avatar_url: 'https://avatars/bob', type: 'User' },
      { login: 'carol', full_name: 'Carol Co', avatar_url: '', type: 'User' },
      { login: 'alice', full_name: 'Alice', avatar_url: null, type: 'User' },
    ];
    this.searchHandler = null;
    this.commentResponse = { id: 555, body: 'ok', html_url: 'https://gitea.example/issuecomment/555' };
    this.mergeExecutes = true;
  }

  fail(method, path, status, body = { message: 'forced failure' }) {
    this.failures.set(method + ' ' + path, { status, body });
  }

  writes() {
    return this.requests.filter((request) => request.method !== 'GET');
  }

  handler = async (url, init = {}) => {
    const parsed = new URL(url);
    const host = parsed.hostname + (parsed.port ? ':' + parsed.port : '');
    const path = parsed.pathname.replace(/^\/api\/v1/, '');
    const method = (init.method || 'GET').toUpperCase();
    const query = Object.fromEntries(parsed.searchParams.entries());
    const auth = init.headers?.Authorization || null;
    const body = typeof init.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined;
    const request = { host, method, path, query, auth, body, url };
    this.requests.push(request);
    if (this.requireAuth && host === 'gitea.example' && auth !== 'token secret') {
      return json({ message: 'user does not exist [uid: 0, name: ]' }, 401);
    }
    const failure = this.failures.get(method + ' ' + path);
    if (failure) return json(failure.body, failure.status);

    if (method === 'GET' && path === '/user') {
      return json({ login: 'alice', full_name: 'Alice', avatar_url: null, type: 'User' });
    }
    if (method === 'GET' && path === '/repos/issues/search') {
      const result = typeof this.searchHandler === 'function' ? this.searchHandler(query) : { items: [] };
      const items = Array.isArray(result) ? result : result.items || [];
      const page = Number(query.page || 1);
      const limit = Number(query.limit || 50);
      const headers = {};
      const total = Array.isArray(result) ? undefined : result.total;
      if (total !== undefined && total !== null) headers['X-Total-Count'] = String(total);
      return json(items.slice((page - 1) * limit, page * limit), 200, headers);
    }
    if (method === 'GET' && path === '/repos/octo/demo') return json(this.repo);
    if (method === 'GET' && path === '/repos/octo/notfound') return json({ message: 'not found' }, 404);
    if (method === 'GET' && path === '/repos/octo/demo/reviewers') return json(this.users);
    if (method === 'GET' && path === '/repos/octo/demo/pulls') {
      const state = this.prs.filter((pr) => query.state === undefined || pr.state === query.state);
      return json(state);
    }
    if (method === 'GET' && path === '/repos/octo/demo/pulls/7') return json(this.pr);
    const extraPull = /^\/repos\/octo\/demo\/pulls\/(\d+)$/.exec(path);
    if (method === 'GET' && extraPull) {
      const extra = this.extraPrs[extraPull[1]];
      if (extra) return json(extra);
      return json({ message: 'pull request not found' }, 404);
    }
    if (method === 'PATCH' && path === '/repos/octo/demo/pulls/7') {
      if (body.state) this.pr.state = body.state === 'closed' ? 'closed' : 'open';
      return json(this.pr);
    }
    if (method === 'GET' && path === '/repos/octo/demo/pulls/7/reviews') {
      const page = Number(query.page || 1);
      const limit = Number(query.limit || 50);
      return json(this.reviews.slice((page - 1) * limit, page * limit));
    }
    const otherReviews = /^\/repos\/octo\/demo\/pulls\/(\d+)\/reviews$/.exec(path);
    if (method === 'GET' && otherReviews) return json([]);
    if (method === 'POST' && path === '/repos/octo/demo/pulls/7/reviews') {
      if (body.event === 'PENDING') return json({ id: 40, state: 'PENDING', comments_count: body.comments?.length || 0 });
      const states = { COMMENT: 'COMMENT', APPROVED: 'APPROVED', REQUEST_CHANGES: 'REQUEST_CHANGES' };
      const id = 41;
      this.reviews.push({
        id, state: states[body.event] || body.event, user: { login: 'alice', type: 'User' },
        commit_id: body.commit_id, body: body.body || '', comments_count: body.comments?.length || 0,
        submitted_at: '2026-01-04T00:00:00Z', html_url: 'https://gitea.example/octo/demo/pulls/7#pullreview-41',
      });
      return json({ id, html_url: 'https://gitea.example/octo/demo/pulls/7#pullreview-41' });
    }
    const reviewComments = /^\/repos\/octo\/demo\/pulls\/7\/reviews\/(\d+)\/comments$/.exec(path);
    if (method === 'GET' && reviewComments) {
      return json(this.reviewComments[reviewComments[1]] || []);
    }
    const submitReview = /^\/repos\/octo\/demo\/pulls\/7\/reviews\/(\d+)$/.exec(path);
    if (method === 'POST' && submitReview) {
      const review = this.reviews.find((item) => String(item.id) === submitReview[1]);
      if (review) review.state = body.event === 'APPROVED' ? 'APPROVED' : body.event === 'REQUEST_CHANGES' ? 'REQUEST_CHANGES' : 'COMMENT';
      return json({ id: Number(submitReview[1]), state: review?.state });
    }
    if (method === 'DELETE' && submitReview) {
      this.reviews = this.reviews.filter((item) => String(item.id) !== submitReview[1]);
      return empty(204);
    }
    const reply = /^\/repos\/octo\/demo\/pulls\/7\/comments\/(\d+)\/replies$/.exec(path);
    if (method === 'POST' && reply) {
      return json({ id: 777, body: body.body, pull_request_review_id: Number(reply[1]) });
    }
    const resolve = /^\/repos\/octo\/demo\/pulls\/comments\/(\d+)\/(resolve|unresolve)$/.exec(path);
    if (method === 'POST' && resolve) {
      for (const list of Object.values(this.reviewComments)) {
        for (const comment of list) {
          if (String(comment.id) === resolve[1]) comment.resolver = resolve[2] === 'resolve' ? { login: 'alice', type: 'User' } : null;
        }
      }
      return json({});
    }
    if (method === 'POST' && path === '/repos/octo/demo/pulls/7/merge') {
      return empty(200);
    }
    if (method === 'DELETE' && path === '/repos/octo/demo/pulls/7/merge') {
      delete this.pr.auto_merge;
      return empty(204);
    }
    if (method === 'POST' && path === '/repos/octo/demo/pulls/7/update') {
      return empty(200);
    }
    if (method === 'POST' && path === '/repos/octo/demo/pulls/7/requested_reviewers') {
      this.pr.requested_reviewers = body.reviewers.map((login) => ({ login, type: 'User' }));
      return json(this.pr, 201);
    }
    if (method === 'GET' && path === '/repos/octo/demo/pulls/7/commits') {
      const page = Number(query.page || 1);
      const limit = Number(query.limit || 50);
      const source = this.commitsNewestFirst ? this.commits.slice().reverse() : this.commits.slice();
      const headers = {};
      if (this.commitsTotal !== null) headers['X-Total-Count'] = String(this.commitsTotal);
      return json(source.slice((page - 1) * limit, page * limit), 200, headers);
    }
    if (method === 'GET' && path === '/repos/octo/demo/pulls/7.diff') {
      return text('diff --git a/src/a.js b/src/a.js\n--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-old\n+new\n');
    }
    const statusMatch = /^\/repos\/octo\/demo\/commits\/([0-9a-f]{40})\/status$/.exec(path);
    if (method === 'GET' && statusMatch) {
      return json({ ...this.status, sha: statusMatch[1] });
    }
    if (method === 'GET' && path.startsWith('/repos/octo/demo/raw/')) {
      return text('raw:' + path.slice('/repos/octo/demo/raw/'.length) + ':' + query.ref);
    }
    const compareMatch = /^\/repos\/octo\/demo\/compare\/([^/]+)$/.exec(path);
    if (method === 'GET' && compareMatch) {
      if (query.output === 'diff') return text('compare diff ' + compareMatch[1]);
      return json({ merge_base_commit: { sha: MERGE_BASE }, total_commits: 2, commits: [] });
    }
    if (method === 'GET' && path === '/repos/octo/demo/issues/7/timeline') {
      const page = Number(query.page || 1);
      const limit = Number(query.limit || 50);
      const headers = {};
      if (this.timelineTotal !== null) headers['X-Total-Count'] = String(this.timelineTotal);
      return json(this.timeline.slice((page - 1) * limit, page * limit), 200, headers);
    }
    if (method === 'POST' && path === '/repos/octo/demo/issues/7/comments') {
      return json(this.commentResponse || {});
    }
    return json({ message: 'unhandled stub route ' + method + ' ' + path }, 404);
  };
}

export function setup(overrides = {}, stubOptions = {}) {
  const stub = new Stub();
  Object.assign(stub, stubOptions);
  const config = makeConfig(overrides);
  const client = new GiteaClient(config, { fetch: stub.handler, env: {} });
  const provider = createGiteaProvider(config, client);
  return { stub, config, client, provider };
}

export function ref(number = 7, overrides = {}) {
  return {
    repository: { forge: 'gitea', host: 'gitea.example', owner: 'octo', name: 'demo' },
    number,
    ...overrides,
  };
}
