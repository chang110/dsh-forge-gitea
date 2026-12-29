import test from 'node:test';
import assert from 'node:assert/strict';
import { Config } from '../lib/index.js';
import { DEFAULTS } from '../lib/config.js';

test('Config exposes defaults with volatile hosts and baseUrls', () => {
  const config = Config({});
  assert.equal(typeof config.hosts.get, 'function');
  assert.equal(typeof config.baseUrls.get, 'function');
  assert.deepEqual(config.hosts.get(), [...DEFAULTS.hosts]);
  assert.deepEqual(config.baseUrls.get(), {});
  assert.equal(config.tokenEnv, DEFAULTS.tokenEnv);
  assert.equal(config.timeoutMs, DEFAULTS.timeoutMs);
  assert.equal(config.maxViewerItems, DEFAULTS.maxViewerItems);
});

test('Config accepts hosts, ports and API base URLs while rejecting malformed values', () => {
  const config = Config({
    hosts: ['Gitea.Example', 'localhost:5600'],
    baseUrls: { 'gitea.example': 'https://gitea.example/gitea/', 'localhost:5600': 'http://localhost:5600' },
  });
  assert.deepEqual(config.hosts.get(), ['Gitea.Example', 'localhost:5600']);
  assert.deepEqual(config.baseUrls.get(), {
    'gitea.example': 'https://gitea.example/gitea/',
    'localhost:5600': 'http://localhost:5600',
  });
  assert.throws(() => Config({ hosts: [] }), /expected array length >= 1/);
  assert.throws(() => Config({ hosts: ['bad host!'] }), /expect string to match regexp/);
  assert.throws(() => Config({ baseUrls: { 'gitea.example': 'ftp://gitea.example' } }), /expect string to match regexp/);
  assert.throws(() => Config({ baseUrls: { 'gitea.example': 'https://gitea.example/?a=1' } }), /expect string to match regexp/);
});

test('Config keeps non-volatile settings configurable by file', () => {
  const config = Config({ tokenEnv: 'CUSTOM_GITEA_TOKEN', timeoutMs: 1234, maxViewerItems: 12 });
  assert.equal(config.tokenEnv, 'CUSTOM_GITEA_TOKEN');
  assert.equal(config.timeoutMs, 1234);
  assert.equal(config.maxViewerItems, 12);
  assert.equal(typeof config.tokenEnv.get, 'undefined');
});
