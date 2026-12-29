import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function loadClientBundle() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  let definition;
  const window = {
    __ModuleLoader__: {
      load(value) { definition = value; },
    },
  };
  vm.runInNewContext(source, { window }, { filename: 'client.js' });
  assert.ok(definition, 'client bundle registers a module');
  assert.equal(definition.id, 'dsh-forge-gitea');
  return definition;
}

function createReact() {
  return {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children };
    },
    useId() { return 'test-id'; },
    useRef(initial) { return { current: initial }; },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}]; },
    useMemo(factory) { return factory(); },
    useEffect() {},
  };
}

function collectText(node, output = []) {
  if (node === null || node === undefined || node === false) return output;
  if (typeof node === 'string' || typeof node === 'number') { output.push(String(node)); return output; }
  if (Array.isArray(node)) { for (const child of node) collectText(child, output); return output; }
  if (typeof node === 'object' && node.children) for (const child of node.children) collectText(child, output);
  return output;
}

test('client bundle registers the Gitea plugin settings slot and dictionaries', () => {
  const definition = loadClientBundle();
  const react = createReact();
  const module = definition.factory((name) => {
    assert.equal(name, 'react');
    return react;
  });
  assert.deepEqual([...module.inject], ['slots', 'locale']);
  assert.equal(typeof module.apply, 'function');

  const effects = [];
  const locales = [];
  const slots = [];
  const ctx = {
    effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') effects.push(cleanup); },
    locale: {
      register(ns, dicts) { locales.push({ ns, dicts }); return () => {}; },
    },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'plugins.row.config');
        callback();
      },
      register(options, component) { slots.push({ options, component }); },
    },
  };
  module.apply(ctx);
  assert.equal(locales.length, 1);
  assert.equal(locales[0].ns, 'forgeGitea');
  assert.deepEqual(Object.keys(locales[0].dicts).sort(), ['en', 'zh']);
  assert.deepEqual(Object.keys(locales[0].dicts.zh).sort(), Object.keys(locales[0].dicts.en).sort());
  for (const [key, value] of Object.entries(locales[0].dicts.zh)) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.length > 0, key);
  }
  assert.equal(slots.length, 1);
  assert.equal(slots[0].options.name, 'plugins.row.config');
  assert.equal(slots[0].options.key, 'dsh-forge-gitea#forge-gitea');
  assert.equal(slots[0].options.locale, 'forgeGitea');
  assert.equal(typeof slots[0].component, 'function');
});

test('settings component renders summary, loading, unavailable and validation states', () => {
  const definition = loadClientBundle();
  const react = createReact();
  const module = definition.factory(() => react);
  const locales = [];
  const slots = [];
  module.apply({
    effect(fn) { return fn(); },
    locale: { register(ns, dicts) { locales.push({ ns, dicts }); return () => {}; } },
    slots: {
      inject(name, callback) { callback(); },
      register(options, component) { slots.push({ options, component }); },
    },
  });
  const component = slots[0].component;
  const zh = locales[0].dicts.zh;
  const translate = (key, params = {}) => zh[key].replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '');

  const summary = component({ view: 'summary', t: translate });
  assert.ok(collectText(summary).includes(zh.summary));

  const loading = component({ view: 'page', t: translate, form: { state: { status: 'loading' } } });
  assert.ok(collectText(loading).includes(zh.loading));

  const unavailable = component({ view: 'page', t: translate, form: { state: { status: 'unavailable' } } });
  assert.ok(collectText(unavailable).includes(zh.unavailable));

  const noForm = component({ view: 'page', t: translate });
  assert.ok(collectText(noForm).includes(zh.unavailable));

  const ready = component({
    view: 'page',
    t: translate,
    form: {
      state: {
        status: 'ready',
        writable: false,
        revision: 2,
        value: {
          hosts: ['Example.Example', 'example.example'],
          baseUrls: { 'example.example': 'ftp://example.example' },
        },
      },
      async mutate() { return false; },
    },
  });
  const text = collectText(ready);
  assert.ok(text.includes(zh.readOnly));
  assert.ok(text.includes(zh['error.hostDuplicate'].replace('{host}', 'example.example')));
  assert.ok(text.includes(zh['error.baseInvalid']));
  assert.ok(text.includes(zh['hosts.title']));
  assert.ok(text.includes(zh.save));
  assert.ok(text.includes(zh.discard));
});
