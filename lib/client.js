/** Thin Gitea REST client: authentication, timeouts, bounded bodies and error classification. */
import { hostTokenEnv } from './config.js';
import { webBase } from './urls.js';

class BodyTooLargeError extends Error {}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    try { await response.body?.cancel(); } catch { /* ignore */ }
    throw new BodyTooLargeError('response exceeds the configured byte limit');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new BodyTooLargeError('response exceeds the configured byte limit');
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

function errorMessage(data, text) {
  if (data && typeof data.message === 'string' && data.message.trim()) return data.message.trim();
  if (data && typeof data.error === 'string' && data.error.trim()) return data.error.trim();
  const trimmed = String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return trimmed.slice(0, 200);
}

function httpErrorMessage(status, message) {
  return message ? `Gitea returned HTTP ${status}: ${message}` : `Gitea returned HTTP ${status}`;
}

function isLoginPage(response) {
  try {
    const url = new URL(response.url);
    if (/\/user\/login\/?$/.test(url.pathname)) return true;
  } catch { /* ignore */ }
  const type = response.headers.get('content-type') ?? '';
  return false;
}

export class GiteaClient {
  /**
   * @param {ReturnType<import('./config.js').normalizeConfig>} config
   * @param {{ fetch?: typeof fetch, resolveCredential?: (name: string) => Promise<string | undefined>, env?: Record<string, string | undefined> }} [options]
   */
  constructor(config, options = {}) {
    this.config = config;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.resolveCredential = options.resolveCredential;
    this.env = options.env ?? process.env;
  }

  /** Resolve the API token for a host from explicit settings, a per-host environment variable, then the credential store. */
  async tokenFor(host) {
    const explicit = this.config.tokens[host];
    if (explicit) return explicit;
    const envName = hostTokenEnv(host);
    const perHost = this.env[envName];
    if (typeof perHost === 'string' && perHost.trim()) return perHost.trim();
    if (this.resolveCredential) {
      try {
        const value = await this.resolveCredential(this.config.tokenEnv);
        if (typeof value === 'string' && value.trim()) return value.trim();
      } catch { /* fall through to the process environment */ }
    }
    const fallback = this.env[this.config.tokenEnv];
    return typeof fallback === 'string' && fallback.trim() ? fallback.trim() : undefined;
  }

  /**
   * Send one API request. Resolves to { ok: true, status, headers, data } or { ok: false, error } where error carries
   * the classified failure code, whether a write outcome is uncertain, and whether a conflict may be stale-head.
   * Aborting the caller's signal rejects with the abort reason.
   */
  async request(host, method, path, options = {}) {
    const {
      query,
      body,
      signal,
      write = false,
      parse = 'json',
      maxBytes = this.config.maxOutputBytes,
      accept = 'application/json',
    } = options;
    const token = await this.tokenFor(host);
    let url = `${webBase(this.config, host)}/api/v1${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }

    const headers = { Accept: accept };
    if (token) headers.Authorization = `token ${token}`;
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const fail = (code, message, extra = {}) => ({
      ok: false,
      error: { code, message, uncertain: false, status: null, maybeStale: false, ...extra },
    });

    const tokenHint = write
      ? 'Gitea rejected the request; check that the configured token can write to this repository'
      : 'Gitea rejected the request; the configured token may be missing a required scope';

    let response;
    let text;
    try {
      response = await this.fetch(url, { method, headers, body: payload, redirect: 'follow', signal: combined });
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      const timedOut = timeout.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError';
      const reason = error?.cause?.message || error?.message || String(error);
      const message = timedOut
        ? `Gitea request to ${host} timed out after ${this.config.timeoutMs} ms`
        : `Unable to reach Gitea at ${host}: ${reason}`;
      if (write) return fail('unknown', message, { uncertain: true });
      return fail('unavailable', message);
    }

    try {
      text = await readLimited(response, maxBytes);
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      const timedOut = timeout.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError';
      if (error instanceof BodyTooLargeError) {
        const message = `Gitea response for ${method} ${path} exceeded the ${maxBytes}-byte limit`;
        if (write) return fail('unknown', message, { uncertain: true, status: response.status });
        return fail('too-large', message, { status: response.status });
      }
      const message = timedOut
        ? `Gitea request to ${host} timed out after ${this.config.timeoutMs} ms`
        : `Gitea response from ${host} could not be read: ${error?.message || String(error)}`;
      if (write) return fail('unknown', message, { uncertain: true, status: response.status });
      return fail('unavailable', message, { status: response.status });
    }

    let data = null;
    if (parse !== 'text' && text.length > 0) {
      try {
        data = JSON.parse(text);
      } catch {
        if (response.ok && isLoginPage(response)) {
          return fail('unauthenticated', 'Gitea redirected the request to its sign-in page; configure a token', { status: response.status });
        }
        if (response.ok) {
          const message = `Gitea returned an unreadable JSON response for ${method} ${path}`;
          if (write) return fail('unknown', message, { uncertain: true, status: response.status });
          return fail('unavailable', message, { status: response.status });
        }
      }
    }
    if (response.ok && parse === 'text' && isLoginPage(response)) {
      return fail('unauthenticated', 'Gitea redirected the request to its sign-in page; configure a token', { status: response.status });
    }

    if (response.ok) {
      return {
        ok: true,
        status: response.status,
        headers: response.headers,
        data: parse === 'none' ? null : parse === 'text' ? text : data,
      };
    }

    const status = response.status;
    const detail = errorMessage(data, text);
    const message = httpErrorMessage(status, detail);
    const extra = { status };
    if (status === 401) return fail('unauthenticated', `Gitea authentication failed; check the configured token. ${message}`, extra);
    if (status === 403) {
      if (write) return fail('failed', `Gitea refused the change: ${message}`, extra);
      return fail(token ? 'unavailable' : 'unauthenticated', token ? `Gitea refused the request: ${message}` : tokenHint, extra);
    }
    if (status === 404) {
      return write ? fail('failed', `Gitea could not find the resource: ${message}`, extra) : fail('not-found', message, extra);
    }
    if (status === 413) {
      return write ? fail('failed', `Gitea rejected the request as too large: ${message}`, extra) : fail('too-large', message, extra);
    }
    if (status === 422) {
      return write ? fail('failed', `Gitea rejected the change: ${message}`, extra) : fail('unavailable', message, extra);
    }
    if (status === 429) {
      return write ? fail('failed', `Gitea rate-limited the request: ${message}`, extra) : fail('rate-limited', message, extra);
    }
    if (status === 408 || status >= 500) {
      if (write) return fail('unknown', `Gitea returned HTTP ${status}; the outcome is uncertain: ${detail}`, { ...extra, uncertain: true });
      return fail('unavailable', message, extra);
    }
    if (write) {
      const maybeStale = status === 405 || status === 409 || status === 423;
      return fail('failed', message, { ...extra, maybeStale });
    }
    return fail('unavailable', message, extra);
  }
}

export function failureOf(error) {
  return { code: error.code, message: error.message };
}

export function isFailure(value) {
  return value !== null && typeof value === 'object' && typeof value.code === 'string' && typeof value.message === 'string';
}
