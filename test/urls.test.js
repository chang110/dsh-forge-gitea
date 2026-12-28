/** URL parsing and construction tests. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../lib/config.js';
import { changeRequestFromUrl, changeRequestUrl, encodePath, repositoryFromRemote, webBase } from '../lib/urls.js';

const config = normalizeConfig({ hosts: ['gitea.example', 'localhost:3000'], baseUrls: { 'gitea.example': 'https://gitea.example/gitea/' } });
const repo = { forge: 'gitea', host: 'gitea.example', owner: 'octo', name: 'demo' };

test('http(s) remotes resolve for served hosts', () => {
  assert.deepEqual(repositoryFromRemote(config, 'https://gitea.example/gitea/octo/demo.git'), repo);
  assert.deepEqual(repositoryFromRemote(config, 'https://gitea.example/gitea/octo/demo'), repo);
  assert.deepEqual(repositoryFromRemote(config, '  http://localhost:3000/octo/demo.git  '), { forge: 'gitea', host: 'localhost:3000', owner: 'octo', name: 'demo' });
  assert.deepEqual(repositoryFromRemote(config, 'https://GITEA.example/gitea/octo/demo/'), repo);
});

test('ssh, git and scp-style remotes resolve for served hosts', () => {
  assert.deepEqual(repositoryFromRemote(config, 'git@gitea.example:octo/demo.git'), repo);
  assert.deepEqual(repositoryFromRemote(config, 'git@gitea.example:octo/demo'), repo);
  assert.deepEqual(repositoryFromRemote(config, 'git@localhost:octo/demo.git'), undefined);
  assert.deepEqual(repositoryFromRemote(normalizeConfig({ hosts: ['gitea.example'] }), 'git@gitea.example:octo/demo.git'), repo);
  assert.deepEqual(repositoryFromRemote(normalizeConfig({ hosts: ['gitea.example'] }), 'ssh://git@gitea.example:22/octo/demo.git'), repo);
  assert.deepEqual(repositoryFromRemote(normalizeConfig({ hosts: ['gitea.example'] }), 'git://gitea.example/octo/demo.git'), repo);
  assert.deepEqual(repositoryFromRemote(normalizeConfig({ hosts: ['gitea.example'] }), 'git@gitea.example:/octo/demo'), repo);
});

test('unserved hosts, unsupported schemes and malformed remotes are ignored', () => {
  assert.equal(repositoryFromRemote(config, 'https://github.com/octo/demo.git'), undefined);
  assert.equal(repositoryFromRemote(config, 'file:///octo/demo.git'), undefined);
  assert.equal(repositoryFromRemote(config, 'not a url'), undefined);
  assert.equal(repositoryFromRemote(config, ''), undefined);
  assert.equal(repositoryFromRemote(config, null), undefined);
  assert.equal(repositoryFromRemote(config, 'https://gitea.example/octo/demo/extra'), undefined);
  assert.equal(repositoryFromRemote(config, 'https://gitea.example/octo'), undefined);
  assert.equal(repositoryFromRemote(config, 'https://gitea.example/octo/demo?x=1'), undefined);
  assert.equal(repositoryFromRemote(config, 'https://gitea.example/octo/%ZZ'), undefined);
  assert.equal(repositoryFromRemote(config, 'https://gitea.example/octo/.git'), undefined);
  assert.equal(repositoryFromRemote(config, 'git@gitea.example:octo/demo\n'), undefined);
});

test('change request URLs are parsed on served hosts', () => {
  assert.deepEqual(changeRequestFromUrl(config, 'https://gitea.example/gitea/octo/demo/pulls/12'), { repository: repo, number: 12 });
  assert.deepEqual(changeRequestFromUrl(config, 'https://gitea.example/gitea/octo/demo/pulls/12/files'), { repository: repo, number: 12 });
  assert.deepEqual(changeRequestFromUrl(config, 'http://localhost:3000/octo/demo/pulls/3#issuecomment-1'), {
    repository: { forge: 'gitea', host: 'localhost:3000', owner: 'octo', name: 'demo' }, number: 3,
  });
  assert.equal(changeRequestFromUrl(config, 'https://gitea.example/gitea/octo/demo/issues/12'), undefined);
  assert.equal(changeRequestFromUrl(config, 'https://gitea.example/gitea/octo/demo/pulls/0'), undefined);
  assert.equal(changeRequestFromUrl(config, 'https://gitea.example/gitea/octo/demo/pulls/abc'), undefined);
  assert.equal(changeRequestFromUrl(config, 'https://other.example/octo/demo/pulls/1'), undefined);
  assert.equal(changeRequestFromUrl(config, 'ftp://gitea.example/gitea/octo/demo/pulls/1'), undefined);
  assert.equal(changeRequestFromUrl(config, 'not a url'), undefined);
  assert.equal(changeRequestFromUrl(config, undefined), undefined);
});

test('change request URLs are built from the configured web base', () => {
  assert.equal(changeRequestUrl(config, { repository: repo, number: 12 }), 'https://gitea.example/gitea/octo/demo/pulls/12');
  assert.equal(changeRequestUrl(config, { repository: { forge: 'gitea', host: 'localhost:3000', owner: 'a b', name: 'd#m' }, number: 1 }), 'https://localhost:3000/a%20b/d%23m/pulls/1');
  assert.equal(webBase(config, 'gitea.example'), 'https://gitea.example/gitea');
  assert.equal(webBase(config, 'localhost:3000'), 'https://localhost:3000');
  assert.equal(webBase(normalizeConfig({ hosts: ['localhost:3000'], baseUrls: { 'localhost:3000': 'http://localhost:3000/' } }), 'localhost:3000'), 'http://localhost:3000');
});

test('repository paths keep separators and encode each segment', () => {
  assert.equal(encodePath('src/a b.js'), 'src/a%20b.js');
  assert.equal(encodePath('a/b#c/d?e'), 'a/b%23c/d%3Fe');
  assert.equal(encodePath('file.txt'), 'file.txt');
});
