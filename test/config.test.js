/** Configuration normalization tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, hostTokenEnv, isServedHost, normalizeConfig, normalizeHost } from '../lib/config.js';

test('defaults target gitea.com with bounded limits', () => {
  const config = normalizeConfig(undefined);
  assert.deepEqual(config.hosts, ['gitea.com']);
  assert.deepEqual([...config.hostSet], ['gitea.com']);
  assert.equal(config.tokenEnv, 'GITEA_TOKEN');
  assert.equal(config.timeoutMs, 20000);
  assert.equal(config.snapshotBatchSize, 8);
  assert.equal(config.maxConcurrentRequests, 4);
  assert.equal(config.maxCommits, 250);
  assert.equal(config.maxReviewThreads, 1000);
  assert.equal(config.maxTimelineItems, 200);
  assert.equal(config.maxChecks, 100);
  assert.equal(config.maxViewerItems, 50);
  assert.equal(config.maxOutputBytes, 16 * 1024 * 1024);
  assert.equal(DEFAULTS.hosts.length, 1);
});

test('hosts are trimmed, lowercased and de-duplicated', () => {
  assert.equal(normalizeHost('  Gitea.Example:3000 '), 'gitea.example:3000');
  const config = normalizeConfig({ hosts: ['Gitea.Example', 'gitea.example', 'localhost:3000'] });
  assert.deepEqual(config.hosts, ['gitea.example', 'localhost:3000']);
  assert.equal(isServedHost(config, 'GITEA.EXAMPLE'), true);
  assert.equal(isServedHost(config, 'other.example'), false);
  assert.equal(isServedHost(config, undefined), false);
});

test('baseUrls are validated and trimmed of trailing slashes', () => {
  const config = normalizeConfig({ baseUrls: { 'Gitea.Example': 'http://gitea.example:3000/gitea/' } });
  assert.deepEqual(config.baseUrls, { 'gitea.example': 'http://gitea.example:3000/gitea' });
  assert.throws(() => normalizeConfig({ baseUrls: { 'gitea.example': 'ftp://gitea.example' } }), /must be an http\(s\) URL/);
  assert.throws(() => normalizeConfig({ baseUrls: { 'gitea.example': 'https://gitea.example/?a=1' } }), /must not carry a query or fragment/);
  assert.throws(() => normalizeConfig({ baseUrls: { 'gitea.example': 'https://gitea.example/#x' } }), /must not carry a query or fragment/);
  assert.throws(() => normalizeConfig({ baseUrls: [] }), /baseUrls must be an object/);
  assert.throws(() => normalizeConfig({ baseUrls: { 'bad host': 'https://x.example' } }), /not a valid host/);
});

test('viewerHosts lists one alias per API base URL while hosts keep every alias', () => {
  const config = normalizeConfig({
    hosts: ['localhost:5600', 'git.local', 'other.example'],
    baseUrls: { 'localhost:5600': 'http://localhost:5600/', 'git.local': 'http://localhost:5600' },
  });
  assert.deepEqual(config.hosts, ['localhost:5600', 'git.local', 'other.example']);
  assert.deepEqual(config.viewerHosts, ['localhost:5600', 'other.example']);
  assert.equal(isServedHost(config, 'git.local'), true);
});

test('tokens are trimmed and empty tokens are dropped', () => {
  const config = normalizeConfig({ tokens: { 'Gitea.Example': '  secret  ', 'other.example': '   ' } });
  assert.deepEqual(config.tokens, { 'gitea.example': 'secret' });
  assert.throws(() => normalizeConfig({ tokens: [] }), /tokens must be an object/);
  assert.throws(() => normalizeConfig({ tokens: { 'gitea.example': 42 } }), /must be a string/);
});

test('per-host token environment variable names are derived from the host', () => {
  assert.equal(hostTokenEnv('gitea.example'), 'GITEA_TOKEN_GITEA_EXAMPLE');
  assert.equal(hostTokenEnv('localhost:3000'), 'GITEA_TOKEN_LOCALHOST_3000');
  assert.equal(hostTokenEnv('git.my-team.example:8443'), 'GITEA_TOKEN_GIT_MY_TEAM_EXAMPLE_8443');
});

test('invalid hosts, hosts lists and limits are rejected', () => {
  assert.throws(() => normalizeConfig({ hosts: [] }), /at least one host/);
  assert.throws(() => normalizeConfig({ hosts: 'gitea.example' }), /at least one host/);
  assert.throws(() => normalizeConfig({ hosts: ['https://gitea.example'] }), /not a valid host/);
  assert.throws(() => normalizeConfig({ hosts: ['gitea.example:0'] }), /invalid port/);
  assert.throws(() => normalizeConfig({ hosts: ['gitea.example:70000'] }), /invalid port/);
  assert.throws(() => normalizeConfig({ tokenEnv: 'BAD-NAME' }), /tokenEnv must be an environment variable name/);
  for (const key of ['timeoutMs', 'snapshotBatchSize', 'maxConcurrentRequests', 'maxCommits', 'maxReviewThreads', 'maxTimelineItems', 'maxChecks', 'maxViewerItems', 'maxOutputBytes']) {
    assert.throws(() => normalizeConfig({ [key]: 0 }), new RegExp(key + ' must be a positive safe integer'), key);
    assert.throws(() => normalizeConfig({ [key]: 1.5 }), new RegExp(key + ' must be a positive safe integer'), key);
  }
  assert.throws(() => normalizeConfig({ maxViewerItems: 51 }), /no greater than 50/);
  assert.throws(() => normalizeConfig({ timeoutMs: 2147483648 }), /timeoutMs must be a positive safe integer/);
  assert.throws(() => normalizeConfig([]), /configuration must be an object/);
  assert.throws(() => normalizeConfig('hosts'), /configuration must be an object/);
});

test('explicit values are preserved and unknown keys are ignored', () => {
  const config = normalizeConfig({ hosts: ['git.example'], timeoutMs: 5000, maxViewerItems: 10, extra: true });
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.maxViewerItems, 10);
  assert.equal('extra' in config, false);
});
