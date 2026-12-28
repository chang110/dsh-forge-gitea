/** Review threads, pending reviews and review submission backed by the Gitea pull review API. */
import { authorOf, verdictOf } from './mapping.js';
import { assertCommit, assertRef, hostFailure, invalidArgument, prPath, repoPath } from './support.js';

const REVIEW_EVENTS = {
  comment: 'COMMENT',
  approve: 'APPROVED',
  'request-changes': 'REQUEST_CHANGES',
};

function failureResult(error) {
  return { ok: false, code: error.code, message: error.message };
}

function writeFailure(error) {
  if (error.uncertain) return { ok: false, code: 'unknown', message: error.message };
  let code = error.code;
  if (code !== 'failed' && code !== 'stale' && code !== 'unsupported') code = 'failed';
  return { ok: false, code, message: error.message };
}

function mapComment(comment) {
  if (!comment || typeof comment !== 'object') invalidArgument('comment must carry a path, side, line range and body');
  const { path, side, startLine, endLine, body } = comment;
  if (typeof path !== 'string' || path.length === 0) invalidArgument('comment path must be a non-empty string');
  if (side !== 'L' && side !== 'R') invalidArgument("comment side must be 'L' or 'R'");
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine <= 0 || endLine <= 0 || endLine < startLine) {
    invalidArgument('comment line range must be positive integers with endLine >= startLine');
  }
  if (typeof body !== 'string' || body.length === 0) invalidArgument('comment body must be a non-empty string');
  return { path, side, startLine, endLine, body };
}

function toGiteaComment(comment) {
  return {
    path: comment.path,
    body: comment.body,
    new_position: comment.side === 'R' ? comment.endLine : 0,
    old_position: comment.side === 'L' ? comment.endLine : 0,
  };
}

export function createReviewProvider(config, client) {
  async function read(ref, headSha, signal) {
    const unserved = assertRef(ref, config);
    if (unserved) return unserved;
    assertCommit(headSha);
    const host = ref.repository.host;
    const base = repoPath(ref);

    const prResult = await client.request(host, 'GET', prPath(ref), { signal });
    if (!prResult.ok) return failureResult(prResult.error);
    const pr = prResult.data ?? {};
    const actualHead = pr.head?.sha;
    if (actualHead !== headSha) {
      return { code: 'stale', message: `change request head is ${actualHead ?? 'unknown'}, not ${headSha}` };
    }

    const userResult = await client.request(host, 'GET', '/user', { signal });
    const viewer = userResult.ok && typeof userResult.data?.login === 'string' ? userResult.data.login : null;

    const reviews = [];
    let reviewsTruncated = false;
    for (let page = 1; page <= 2; page += 1) {
      const result = await client.request(host, 'GET', `${prPath(ref)}/reviews`, { query: { limit: 50, page }, signal });
      if (!result.ok) return failureResult(result.error);
      const items = Array.isArray(result.data) ? result.data : [];
      reviews.push(...items);
      if (items.length < 50) break;
      if (page === 2) reviewsTruncated = true;
    }

    let pendingReview = null;
    if (viewer) {
      const pending = reviews.find((review) => review?.state === 'PENDING' && review?.user?.login === viewer);
      if (pending) pendingReview = { id: String(pending.id), comments: Number(pending.comments_count) || 0 };
    }

    const threads = [];
    let truncated = reviewsTruncated;
    const open = pr.state === 'open' && !pr.merged;
    for (const review of reviews) {
      if (!review || review.state === 'PENDING' || review.state === 'REQUEST_REVIEW') continue;
      if (!(Number(review.comments_count) > 0)) continue;
      if (threads.length >= config.maxReviewThreads) {
        truncated = true;
        break;
      }
      const result = await client.request(host, 'GET', `${prPath(ref)}/reviews/${encodeURIComponent(String(review.id))}/comments`, { signal });
      if (!result.ok) return failureResult(result.error);
      const comments = Array.isArray(result.data) ? result.data : [];
      for (const comment of comments) {
        if (threads.length >= config.maxReviewThreads) {
          truncated = true;
          break;
        }
        const position = Number(comment.position) || 0;
        const originalPosition = Number(comment.original_position) || position;
        const commit = comment.commit_id || null;
        const originalCommit = comment.original_commit_id || commit;
        const current = position > 0 && commit === headSha
          ? { commit: headSha, startLine: position, endLine: position }
          : null;
        const original = originalPosition > 0 && originalCommit
          ? { commit: originalCommit, startLine: originalPosition, endLine: originalPosition }
          : null;
        const login = comment.user?.login ?? null;
        threads.push({
          id: String(comment.id),
          path: comment.path || '',
          side: 'R',
          subject: 'line',
          current,
          original,
          diffHunk: comment.diff_hunk || null,
          resolved: comment.resolver !== null && comment.resolver !== undefined,
          viewerCanReply: Boolean(viewer) && open,
          viewerCanResolve: Boolean(viewer) && open,
          comments: [{
            id: String(comment.id),
            author: authorOf(comment.user),
            body: comment.body ?? '',
            createdAt: comment.created_at,
            pending: false,
            url: comment.html_url || null,
            // Gitea exposes no API to edit or delete review comments.
            viewerCanEdit: false,
            viewerCanDelete: false,
          }],
        });
      }
    }

    return {
      headSha,
      viewer,
      threads,
      truncated,
      pendingReview,
      viewerCanReview: Boolean(viewer) && open,
      reviewEvents: viewer ? ['comment', 'approve', 'request-changes'] : [],
    };
  }

  async function checkHead(ref, headSha, signal) {
    const result = await client.request(ref.repository.host, 'GET', prPath(ref), { signal });
    if (!result.ok) return { ok: false, error: result.error };
    const actual = result.data?.head?.sha;
    if (actual !== headSha) {
      return { ok: false, stale: true, actual };
    }
    return { ok: true, pr: result.data };
  }

  function staleMessage(ref, headSha, actual) {
    return `change request ${ref.repository.owner}/${ref.repository.name}#${ref.number} head is ${actual ?? 'unknown'}, not ${headSha}`;
  }

  async function write(ref, request, signal) {
    const host = ref?.repository?.host;
    const unserved = hostFailure(config, host);
    if (unserved) return { ok: false, code: 'failed', message: unserved.message };
    const invalid = assertRef(ref, config);
    if (invalid) return { ok: false, code: 'failed', message: invalid.message };
    const headSha = request?.headSha;
    assertCommit(headSha);

    const head = await checkHead(ref, headSha, signal);
    if (!head.ok) {
      if (head.stale) return { ok: false, code: 'stale', message: staleMessage(ref, headSha, head.actual) };
      return writeFailure(head.error);
    }

    const base = repoPath(ref);
    const path = prPath(ref);
    const kind = request.kind;

    if (kind === 'edit-comment' || kind === 'delete-comment') {
      return { ok: false, code: 'unsupported', message: 'Gitea has no API to edit or delete review comments' };
    }

    if (kind === 'reply') {
      if (request.pending === true) {
        return { ok: false, code: 'unsupported', message: 'Gitea does not support pending replies; use submit-pending with a review event' };
      }
      if (typeof request.thread !== 'string' || request.thread.length === 0) invalidArgument('reply thread must be a comment id');
      if (typeof request.body !== 'string' || request.body.length === 0) invalidArgument('reply body must be a non-empty string');
      const result = await client.request(host, 'POST', `${path}/comments/${encodeURIComponent(request.thread)}/replies`, { body: { body: request.body }, write: true, signal });
      return result.ok ? { ok: true } : writeFailure(result.error);
    }

    if (kind === 'resolve') {
      if (typeof request.thread !== 'string' || request.thread.length === 0) invalidArgument('resolve thread must be a comment id');
      if (typeof request.resolved !== 'boolean') invalidArgument('resolve request must carry a boolean resolved flag');
      const action = request.resolved ? 'resolve' : 'unresolve';
      const result = await client.request(host, 'POST', `${base}/pulls/comments/${encodeURIComponent(request.thread)}/${action}`, { write: true, signal });
      return result.ok ? { ok: true } : writeFailure(result.error);
    }

    if (kind === 'add-pending') {
      const comment = mapComment(request.comment);
      if (comment.startLine !== comment.endLine) {
        return { ok: false, code: 'unsupported', message: 'Gitea line comments cover a single line; multi-line ranges are not supported' };
      }
      const result = await client.request(host, 'POST', `${path}/reviews`, {
        body: { event: 'PENDING', commit_id: headSha, body: '', comments: [toGiteaComment(comment)] },
        write: true,
        signal,
      });
      return result.ok ? { ok: true } : writeFailure(result.error);
    }

    if (kind === 'submit-pending') {
      const review = request.review;
      if ((typeof review !== 'string' && typeof review !== 'number') || String(review).length === 0) invalidArgument('submit-pending review must be a review id');
      const event = REVIEW_EVENTS[request.event];
      if (!event) invalidArgument('review event must be comment, approve or request-changes');
      if (typeof request.body !== 'string') invalidArgument('review body must be a string');
      const result = await client.request(host, 'POST', `${path}/reviews/${encodeURIComponent(String(review))}`, {
        body: { event, body: request.body },
        write: true,
        signal,
      });
      return result.ok ? { ok: true } : writeFailure(result.error);
    }

    if (kind === 'discard-pending') {
      const review = request.review;
      if ((typeof review !== 'string' && typeof review !== 'number') || String(review).length === 0) invalidArgument('discard-pending review must be a review id');
      const result = await client.request(host, 'DELETE', `${path}/reviews/${encodeURIComponent(String(review))}`, { write: true, signal });
      return result.ok ? { ok: true } : writeFailure(result.error);
    }

    invalidArgument(`unknown review write kind: ${String(kind)}`);
  }

  async function submit(ref, request, signal) {
    const host = ref?.repository?.host;
    const unserved = hostFailure(config, host);
    if (unserved) return { ok: false, code: 'failed', message: unserved.message };
    const invalid = assertRef(ref, config);
    if (invalid) return { ok: false, code: 'failed', message: invalid.message };
    const headSha = request?.headSha;
    assertCommit(headSha);
    if (request.kind !== 'comment' && request.kind !== 'review') invalidArgument('review request kind must be comment or review');
    const rawComments = request.kind === 'comment' ? [request.comment] : (request.comments ?? []);
    if (!Array.isArray(rawComments)) invalidArgument('review comments must be an array');
    const comments = rawComments.map(mapComment);
    if (comments.some((comment) => comment.startLine !== comment.endLine)) {
      return { ok: false, code: 'unsupported', message: 'Gitea line comments cover a single line; multi-line ranges are not supported' };
    }

    let event;
    let body = '';
    if (request.kind === 'comment') {
      event = 'COMMENT';
    } else {
      event = REVIEW_EVENTS[request.event];
      if (!event) invalidArgument('review event must be comment, approve or request-changes');
      if (typeof request.body !== 'string') invalidArgument('review body must be a string');
      body = request.body;
    }

    const head = await checkHead(ref, headSha, signal);
    if (!head.ok) {
      if (head.stale) return { ok: false, code: 'stale', message: staleMessage(ref, headSha, head.actual) };
      return writeFailure(head.error);
    }

    const path = prPath(ref);
    const result = await client.request(host, 'POST', `${path}/reviews`, {
      body: { event, commit_id: headSha, body, comments: comments.map(toGiteaComment) },
      write: true,
      signal,
    });
    if (!result.ok) return writeFailure(result.error);
    const url = typeof result.data?.html_url === 'string' && result.data.html_url
      ? result.data.html_url
      : `${config.baseUrls[host] ?? `https://${host}`}/${encodeURIComponent(ref.repository.owner)}/${encodeURIComponent(ref.repository.name)}/pulls/${ref.number}`;
    return { ok: true, url };
  }

  return { read, write, submit };
}

export { verdictOf };
