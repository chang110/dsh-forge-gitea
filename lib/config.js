/** Configuration defaults and validation for the Gitea forge provider. */

export const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d+)?$/i;
const HOST = HOST_PATTERN;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_TIMER_DELAY_MS = 2147483647;

export const DEFAULTS = Object.freeze({
  hosts: ['gitea.com'],
  baseUrls: {},
  tokenEnv: 'GITEA_TOKEN',
  tokens: {},
  timeoutMs: 20000,
  snapshotBatchSize: 8,
  maxConcurrentRequests: 4,
  maxCommits: 250,
  maxReviewThreads: 1000,
  maxTimelineItems: 200,
  maxChecks: 100,
  maxViewerItems: 50,
  maxOutputBytes: 16 * 1024 * 1024,
});

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeHost(value, label = 'host') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`forge-gitea: ${label} must be a host name with an optional port`);
  }
  const host = value.trim().toLowerCase();
  if (!HOST.test(host)) throw new Error(`forge-gitea: ${label} is not a valid host: ${value}`);
  const port = host.includes(':') ? Number(host.slice(host.lastIndexOf(':') + 1)) : undefined;
  if (port !== undefined && (!Number.isSafeInteger(port) || port < 1 || port > 65535)) {
    throw new Error(`forge-gitea: ${label} has an invalid port: ${value}`);
  }
  return host;
}

function positiveInteger(value, key, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) {
    throw new Error(`forge-gitea: ${key} must be a positive safe integer no greater than ${max}`);
  }
  return value;
}

/**
 * Normalize and validate the raw plugin configuration. Unknown keys are ignored and the defaults fill every omitted
 * setting, so a profile patch may provide only the hosts and token references it needs.
 * @param {object} [raw] raw configuration passed by the Cordis loader.
 */
export function normalizeConfig(raw) {
  if (raw === undefined || raw === null) raw = {};
  if (!isPlainObject(raw)) throw new Error('forge-gitea: configuration must be an object');

  const rawHosts = raw.hosts === undefined ? DEFAULTS.hosts : raw.hosts;
  if (!Array.isArray(rawHosts) || rawHosts.length === 0) {
    throw new Error('forge-gitea: hosts must be an array with at least one host');
  }
  const hosts = [];
  for (const value of rawHosts) {
    const host = normalizeHost(value, 'hosts entry');
    if (!hosts.includes(host)) hosts.push(host);
  }

  const baseUrls = {};
  if (raw.baseUrls !== undefined) {
    if (!isPlainObject(raw.baseUrls)) throw new Error('forge-gitea: baseUrls must be an object mapping hosts to URLs');
    for (const [key, value] of Object.entries(raw.baseUrls)) {
      const host = normalizeHost(key, 'baseUrls key');
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`forge-gitea: baseUrls.${host} must be an http(s) URL`);
      }
      let parsed;
      try {
        parsed = new URL(value.trim());
      } catch {
        throw new Error(`forge-gitea: baseUrls.${host} must be an http(s) URL`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`forge-gitea: baseUrls.${host} must be an http(s) URL`);
      }
      if (parsed.search || parsed.hash) {
        throw new Error(`forge-gitea: baseUrls.${host} must not carry a query or fragment`);
      }
      baseUrls[host] = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  }

  const tokens = {};
  if (raw.tokens !== undefined) {
    if (!isPlainObject(raw.tokens)) throw new Error('forge-gitea: tokens must be an object mapping hosts to tokens');
    for (const [key, value] of Object.entries(raw.tokens)) {
      const host = normalizeHost(key, 'tokens key');
      if (typeof value !== 'string') throw new Error(`forge-gitea: tokens.${host} must be a string`);
      if (value.trim().length > 0) tokens[host] = value.trim();
    }
  }

  const tokenEnv = raw.tokenEnv === undefined ? DEFAULTS.tokenEnv : raw.tokenEnv;
  if (typeof tokenEnv !== 'string' || !ENV_NAME.test(tokenEnv)) {
    throw new Error('forge-gitea: tokenEnv must be an environment variable name such as GITEA_TOKEN');
  }

  const timeoutMs = positiveInteger(raw.timeoutMs === undefined ? DEFAULTS.timeoutMs : raw.timeoutMs, 'timeoutMs', MAX_TIMER_DELAY_MS);
  const snapshotBatchSize = positiveInteger(raw.snapshotBatchSize === undefined ? DEFAULTS.snapshotBatchSize : raw.snapshotBatchSize, 'snapshotBatchSize');
  const maxConcurrentRequests = positiveInteger(raw.maxConcurrentRequests === undefined ? DEFAULTS.maxConcurrentRequests : raw.maxConcurrentRequests, 'maxConcurrentRequests');
  const maxCommits = positiveInteger(raw.maxCommits === undefined ? DEFAULTS.maxCommits : raw.maxCommits, 'maxCommits');
  const maxReviewThreads = positiveInteger(raw.maxReviewThreads === undefined ? DEFAULTS.maxReviewThreads : raw.maxReviewThreads, 'maxReviewThreads');
  const maxTimelineItems = positiveInteger(raw.maxTimelineItems === undefined ? DEFAULTS.maxTimelineItems : raw.maxTimelineItems, 'maxTimelineItems');
  const maxChecks = positiveInteger(raw.maxChecks === undefined ? DEFAULTS.maxChecks : raw.maxChecks, 'maxChecks');
  const maxViewerItems = positiveInteger(raw.maxViewerItems === undefined ? DEFAULTS.maxViewerItems : raw.maxViewerItems, 'maxViewerItems', 50);
  const maxOutputBytes = positiveInteger(raw.maxOutputBytes === undefined ? DEFAULTS.maxOutputBytes : raw.maxOutputBytes, 'maxOutputBytes');

  const hostSet = new Set(hosts);
  // Host aliases that share one API base URL read the same server and return the same change requests. List only the
  // first alias there, while every alias stays in hostSet so links and remotes using any of them still resolve.
  const viewerHosts = [];
  const listedBases = new Set();
  for (const host of hosts) {
    const base = baseUrls[host] ?? `https://${host}`;
    if (listedBases.has(base)) continue;
    listedBases.add(base);
    viewerHosts.push(host);
  }
  return {
    hosts,
    viewerHosts,
    hostSet,
    baseUrls,
    tokens,
    tokenEnv,
    timeoutMs,
    snapshotBatchSize,
    maxConcurrentRequests,
    maxCommits,
    maxReviewThreads,
    maxTimelineItems,
    maxChecks,
    maxViewerItems,
    maxOutputBytes,
  };
}

/** Environment variable that supplies a per-host token, e.g. GITEA_TOKEN_LOCALHOST_3000. */
export function hostTokenEnv(host) {
  return `GITEA_TOKEN_${host.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

export function isServedHost(config, host) {
  return typeof host === 'string' && config.hostSet.has(host.toLowerCase());
}
