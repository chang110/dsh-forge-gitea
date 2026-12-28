/** Shared helpers: argument guards, host failures and bounded concurrency. */
import { isServedHost } from './config.js';

const COMMIT = /^[0-9a-f]{40}$/i;

export function isCommit(value) {
  return typeof value === 'string' && COMMIT.test(value);
}

export function repoPath(ref) {
  const { owner, name } = ref.repository;
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

export function prPath(ref) {
  return `${repoPath(ref)}/pulls/${ref.number}`;
}

/** Reason a host is not served, or undefined when this provider serves it. */
export function hostFailure(config, host) {
  const normalized = typeof host === 'string' ? host.toLowerCase() : String(host);
  if (isServedHost(config, normalized)) return undefined;
  return {
    code: 'unavailable',
    message: `forge-gitea does not serve ${normalized}; add it to the provider hosts setting`,
  };
}

/** Write operations cannot report `unavailable`; an unserved host is a failed action. */
export function actionHostFailure(config, host) {
  const failure = hostFailure(config, host);
  return failure ? { code: 'failed', message: failure.message } : undefined;
}

export function toFailure(error) {
  return { code: error.code, message: error.message };
}

export function toWriteFailure(error) {
  if (!error.uncertain) return { ok: false, code: error.code, message: error.message };
  return { ok: false, code: 'unknown', message: error.message };
}

export function toActionFailure(error) {
  return error.uncertain ? { code: 'unknown', message: error.message } : { code: error.code, message: error.message };
}

class GiteaArgumentError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ForgeError';
    this.code = 'FORGE_INVALID_ARGUMENT';
  }
}

export function invalidArgument(message) {
  throw new GiteaArgumentError(`forge-gitea: ${message}`);
}

export function assertCommit(headSha, label = 'head commit') {
  if (!isCommit(headSha)) invalidArgument(`${label} must be a 40-character hexadecimal commit`);
}

export function assertRef(ref, config) {
  if (!ref || !ref.repository || typeof ref.repository !== 'object') invalidArgument('change request reference is missing a repository');
  const { repository, number } = ref;
  if (typeof repository.forge === 'string' && repository.forge !== 'gitea') invalidArgument(`cannot read a ${repository.forge} change request`);
  const failure = hostFailure(config, repository.host);
  if (failure) return failure;
  if (typeof repository.owner !== 'string' || !repository.owner || typeof repository.name !== 'string' || !repository.name) {
    invalidArgument('repository owner and name must be non-empty');
  }
  if (!Number.isSafeInteger(number) || number <= 0) invalidArgument('change request number must be a positive integer');
  return undefined;
}

/** Run `worker` over the items with at most `limit` in flight, preserving input order. */
export async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const width = Math.max(1, Math.min(limit, items.length));
  const runners = [];
  for (let i = 0; i < width; i += 1) {
    runners.push((async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await worker(items[index], index);
      }
    })());
  }
  await Promise.all(runners);
  return results;
}

export function parseTotal(header, fallback) {
  const value = header ? Number(header) : NaN;
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}
