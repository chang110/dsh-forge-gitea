/** URL parsing and construction for Gitea remotes, change request pages and raw files. */
import { isServedHost } from './config.js';

/** Web origin (optionally with a path prefix) that serves the Gitea UI and API for a configured host. */
export function webBase(config, host) {
  return config.baseUrls[host] ?? `https://${host}`;
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

function stripBasePrefix(pathname, baseUrl) {
  if (!baseUrl) return pathname;
  let prefix = '';
  try {
    prefix = new URL(baseUrl).pathname.replace(/\/+$/, '');
  } catch {
    return pathname;
  }
  if (!prefix) return pathname;
  if (pathname === prefix) return '/';
  if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
  return pathname;
}

function repoFromPath(config, host, pathname) {
  const path = stripBasePrefix(pathname, config.baseUrls[host]);
  const segments = path.replace(/^\/+|\/+$/g, '').split('/');
  if (segments.length !== 2) return undefined;
  const owner = safeDecode(segments[0]);
  let name = safeDecode(segments[1]);
  if (!owner || !name) return undefined;
  name = name.replace(/\.git$/i, '');
  if (!owner || !name) return undefined;
  return { forge: 'gitea', host, owner, name };
}

function splitHostAndPort(hostname, port) {
  return port ? `${hostname.toLowerCase()}:${port}` : hostname.toLowerCase();
}

/**
 * Recognize a Gitea clone URL for a configured host. Supports http(s), git://, ssh:// and scp-style remotes as
 * well as deployments mounted under a path prefix declared through the baseUrls setting.
 * @returns {import('./types.js').ForgeRepository | undefined}
 */
export function repositoryFromRemote(config, remote) {
  if (typeof remote !== 'string') return undefined;
  const input = remote.trim();
  if (!input || /[\r\n\0]/.test(remote)) return undefined;

  // scp-like syntax: [user@]host:owner/name(.git)
  const scp = /^(?:[^@/\s:]+@)?([^:/\s]+):(.+)$/.exec(input);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    const host = scp[1].toLowerCase();
    if (!isServedHost(config, host)) return undefined;
    let pathname = scp[2].replace(/^\/+/, '');
    if (!pathname.startsWith('/')) pathname = `/${pathname}`;
    return repoFromPath(config, host, pathname);
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return undefined;
  }
  const protocol = parsed.protocol.toLowerCase();
  const supported = new Set(['http:', 'https:', 'git:', 'ssh:']);
  if (!supported.has(protocol)) return undefined;
  if (protocol === 'http:' || protocol === 'https:') {
    if (parsed.search || parsed.hash) return undefined;
  }
  // ssh:// URLs keep their default port 22 in URL.port, while git:// URLs keep 9418; treat those as the bare host
  // unless that exact host:port pair is the one that was configured.
  const defaultPort = protocol === 'ssh:' ? '22' : protocol === 'git:' ? '9418' : '';
  const hostWithPort = splitHostAndPort(parsed.hostname, parsed.port);
  const host = parsed.port && parsed.port === defaultPort && !isServedHost(config, hostWithPort)
    ? parsed.hostname.toLowerCase()
    : hostWithPort;
  if (!isServedHost(config, host)) return undefined;
  return repoFromPath(config, host, parsed.pathname);
}

/**
 * Recognize a Gitea change request page URL for a configured host.
 * @returns {import('./types.js').ChangeRequestRef | undefined}
 */
export function changeRequestFromUrl(config, value) {
  if (typeof value !== 'string') return undefined;
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  const host = splitHostAndPort(parsed.hostname, parsed.port);
  if (!isServedHost(config, host)) return undefined;
  const path = stripBasePrefix(parsed.pathname, config.baseUrls[host]);
  const match = /^\/([^/]+)\/([^/]+)\/pulls\/(\d+)(?:\/.*)?$/.exec(path);
  if (!match) return undefined;
  const owner = safeDecode(match[1]);
  const name = safeDecode(match[2]);
  const number = Number(match[3]);
  if (!owner || !name || !Number.isSafeInteger(number) || number <= 0) return undefined;
  return { repository: { forge: 'gitea', host, owner, name }, number };
}

/** Canonical web URL of a change request. */
export function changeRequestUrl(config, ref) {
  const { repository } = ref;
  return `${webBase(config, repository.host)}/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/pulls/${ref.number}`;
}

/** Encode a repository path while keeping its slash separators. */
export function encodePath(path) {
  return String(path).split('/').map(encodeURIComponent).join('/');
}
