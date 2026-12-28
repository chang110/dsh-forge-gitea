import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, ref, HEAD, HEAD2, BASE, MERGE_BASE, C1, C2 } from './helpers/stub.js';

const signal = new AbortController().signal;

async function assertInvalid(fn, pattern) {
  await assert.rejects(fn, (error) => {
    assert.equal(error.name, 'ForgeError');
    assert.equal(error.code, 'FORGE_INVALID_ARGUMENT');
    assert.match(error.message, /^forge-gitea: /);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('diff reads the pull request diff for the current head', async () => {
  const { provider, stub } = setup();
  const diff = await provider.code.diff(ref(), HEAD, signal, BASE);
  assert.match(diff, /^diff --git a\/src\/a\.js b\/src\/a\.js/);
  assert.equal(stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7.diff').length, 1);
  const stale = await provider.code.diff(ref(), HEAD2, signal);
  assert.equal(stale.code, 'stale');
  assert.equal(stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7.diff').length, 1);
  await assertInvalid(async () => provider.code.diff(ref(), 'nope', signal), /head commit/);
  stub.fail('GET', '/repos/octo/demo/pulls/7', 404);
  assert.equal((await provider.code.diff(ref(), HEAD, signal)).code, 'not-found');
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.code.diff(other, HEAD, signal)).code, 'unavailable');
});

test('diff reports diff retrieval failures', async () => {
  const { provider, stub } = setup();
  stub.fail('GET', '/repos/octo/demo/pulls/7.diff', 413);
  assert.equal((await provider.code.diff(ref(), HEAD, signal)).code, 'too-large');
  stub.fail('GET', '/repos/octo/demo/pulls/7.diff', 500);
  assert.equal((await provider.code.diff(ref(), HEAD, signal)).code, 'unavailable');
});

test('fileText reads raw file contents at a commit and encodes the path', async () => {
  const { provider, stub } = setup();
  const text = await provider.code.fileText(ref(), HEAD, 'src/a b.js', signal);
  assert.equal(text, 'raw:src/a%20b.js:' + HEAD);
  const call = stub.requests.find((r) => r.path.startsWith('/repos/octo/demo/raw/'));
  assert.equal(call.query.ref, HEAD);
  assert.equal(call.path, '/repos/octo/demo/raw/src/a%20b.js');
  await assertInvalid(async () => provider.code.fileText(ref(), HEAD, '', signal), /file path/);
  await assertInvalid(async () => provider.code.fileText(ref(), 'short', 'a.js', signal), /commit/);
  stub.fail('GET', '/repos/octo/demo/raw/src/gone.js', 404);
  assert.equal((await provider.code.fileText(ref(), HEAD, 'src/gone.js', signal)).code, 'not-found');
  const other = ref(7, { repository: { forge: 'gitea', host: 'other.example', owner: 'octo', name: 'demo' } });
  assert.equal((await provider.code.fileText(other, HEAD, 'a.js', signal)).code, 'unavailable');
});

test('fileUrl builds a Gitea web URL and honours baseUrls', () => {
  const { provider } = setup();
  assert.equal(
    provider.code.fileUrl(ref(), HEAD, 'src/a b.js'),
    'https://gitea.example/octo/demo/src/commit/' + HEAD + '/src/a%20b.js',
  );
  const prefixed = setup({ baseUrls: { 'gitea.example': 'https://gitea.example/gitea/' } }).provider;
  assert.equal(
    prefixed.code.fileUrl(ref(), HEAD, 'README.md'),
    'https://gitea.example/gitea/octo/demo/src/commit/' + HEAD + '/README.md',
  );
});

test('mergeBase reads compare output', async () => {
  const { provider, stub } = setup();
  const base = await provider.code.mergeBase(ref(), BASE, HEAD, signal);
  assert.equal(base, MERGE_BASE);
  const call = stub.requests.find((r) => r.path.includes('/compare/'));
  assert.equal(call.path, '/repos/octo/demo/compare/' + BASE + '...' + HEAD);
  await assertInvalid(async () => provider.code.mergeBase(ref(), 'x', HEAD, signal), /base commit/);
  await assertInvalid(async () => provider.code.mergeBase(ref(), BASE, 'x', signal), /head commit/);
  stub.fail('GET', '/repos/octo/demo/compare/' + BASE + '...' + HEAD, 500);
  assert.equal((await provider.code.mergeBase(ref(), BASE, HEAD, signal)).code, 'unavailable');
});

test('mergeBase reports a compare result without a merge base', async () => {
  const { provider, client } = setup();
  const original = client.request.bind(client);
  client.request = async (host, method, path, options) => {
    if (path.includes('/compare/')) return { ok: true, status: 200, headers: new Headers(), data: { total_commits: 1, commits: [] } };
    return original(host, method, path, options);
  };
  const base = await provider.code.mergeBase(ref(), BASE, HEAD, signal);
  assert.equal(base.code, 'unavailable');
  assert.match(base.message, /no merge base/);
});

test('history.commits returns commits oldest first', async () => {
  const { provider } = setup();
  const list = await provider.code.history.commits(ref(), signal);
  assert.equal(list.headSha, HEAD);
  assert.equal(list.truncated, false);
  assert.deepEqual(list.commits, [
    { sha: C1, parent: null, title: 'first commit', author: 'Alice', authoredAt: '2026-01-01T00:30:00Z' },
    { sha: HEAD, parent: C1, title: 'second commit', author: 'Alice', authoredAt: '2026-01-02T00:00:00Z' },
  ]);
});

test('history.commits reverses a newest-first Gitea response', async () => {
  const { provider, stub } = setup();
  stub.commitsNewestFirst = true;
  const list = await provider.code.history.commits(ref(), signal);
  assert.deepEqual(list.commits.map((c) => c.sha), [C1, HEAD]);
  assert.equal(list.truncated, false);
});

test('history.commits honours maxCommits with a total header', async () => {
  const { provider, stub } = setup({ maxCommits: 1 });
  stub.commitsNewestFirst = true;
  stub.commitsTotal = 2;
  let list = await provider.code.history.commits(ref(), signal);
  assert.deepEqual(list.commits.map((c) => c.sha), [C1]);
  assert.equal(list.truncated, true);

  const oldest = setup({ maxCommits: 1 });
  oldest.stub.commitsTotal = 2;
  list = await oldest.provider.code.history.commits(ref(), signal);
  assert.deepEqual(list.commits.map((c) => c.sha), [C1]);
  assert.equal(list.truncated, true);
});

test('history.commits pages a newest-first history larger than one page', async () => {
  const commits = Array.from({ length: 120 }, (_, i) => ({
    sha: (i < 119 ? (i + 16).toString(16).padStart(40, '0') : HEAD),
    created: '2026-01-01T00:00:00Z',
    parents: i > 0 ? [{ sha: (i + 15).toString(16).padStart(40, '0') }] : [],
    commit: { message: 'commit ' + i, author: { name: 'Dev', date: '2026-01-01T00:00:00Z' } },
  }));
  commits[119].sha = HEAD;
  const { provider, stub } = setup({ maxCommits: 60 }, { commits, commitsNewestFirst: true, commitsTotal: 120 });
  const list = await provider.code.history.commits(ref(), signal);
  assert.equal(list.headSha, HEAD);
  assert.equal(list.commits.length, 60);
  assert.equal(list.truncated, true);
  assert.equal(list.commits[0].sha, commits[0].sha);
  assert.equal(list.commits[59].sha, commits[59].sha);
  assert.ok(!list.commits.some((c) => c.sha === HEAD));
  const pages = stub.requests.filter((r) => r.path === '/repos/octo/demo/pulls/7/commits').map((r) => Number(r.query.page));
  assert.deepEqual(pages.sort((a, b) => a - b), [1, 2, 3]);
});

test('history.commits pages without a total header and tolerates errors', async () => {
  const commits = Array.from({ length: 60 }, (_, i) => ({
    sha: (i < 59 ? (i + 16).toString(16).padStart(40, '0') : HEAD),
    created: '2026-01-01T00:00:00Z', parents: [], commit: { message: 'commit ' + i },
  }));
  commits[59].sha = HEAD;
  const { provider } = setup({ maxCommits: 70 }, { commits });
  const list = await provider.code.history.commits(ref(), signal);
  assert.equal(list.commits.length, 60);
  assert.equal(list.commits[0].sha, commits[0].sha);
  assert.equal(list.commits[59].sha, HEAD);
  assert.equal(list.truncated, false);

  const empty = setup({}, { commits: [] });
  assert.equal((await empty.provider.code.history.commits(ref(), signal)).code, 'unavailable');
  empty.stub.fail('GET', '/repos/octo/demo/pulls/7/commits', 500);
  assert.equal((await empty.provider.code.history.commits(ref(), signal)).code, 'unavailable');
});

test('compare returns the raw diff for a base and head commit', async () => {
  const { provider, stub } = setup();
  const diff = await provider.code.history.compare(ref(), BASE, HEAD, signal);
  assert.equal(diff, 'compare diff ' + BASE + '...' + HEAD + '');
  const call = stub.requests.find((r) => r.path.includes('/compare/'));
  assert.equal(call.query.output, 'diff');
  await assertInvalid(async () => provider.code.history.compare(ref(), 'x', HEAD, signal), /base commit/);
  await assertInvalid(async () => provider.code.history.compare(ref(), BASE, 'x', signal), /head commit/);
  stub.fail('GET', '/repos/octo/demo/compare/' + BASE + '...' + HEAD, 500);
  assert.equal((await provider.code.history.compare(ref(), BASE, HEAD, signal)).code, 'unavailable');
});
