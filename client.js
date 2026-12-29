/* DSH client settings page for dsh-forge-gitea. */
window.__ModuleLoader__.load({
  id: 'dsh-forge-gitea',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useId, useMemo, useRef, useState } = React;
    const NS = 'forgeGitea';
    const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d+)?$/i;
    const BASE_URL_PATTERN = /^https?:\/\/[^\s?#]+$/i;

    const zh = {
  "summary": "Gitea 主机与 API 地址",
  "loading": "正在读取配置…",
  "unavailable": "当前配置不可用。",
  "readOnly": "当前部署以只读方式保存设置，无法修改主机配置。",
  "hosts.title": "主机",
  "hosts.hint": "配置用于识别 Gitea 链接和 Git 远端的主机。API 地址可选，用于反向代理或本机映射；多个主机共享同一 API 地址时，列表只显示一次。",
  "hosts.hostColumn": "主机名",
  "hosts.baseUrlColumn": "API 基地址（可选）",
  "hosts.hostPlaceholder": "gitea.example.com",
  "hosts.baseUrlPlaceholder": "https://gitea.example.com",
  "hosts.add": "添加主机",
  "hosts.remove": "移除",
  "hosts.keepOne": "至少保留一个主机。",
  "hosts.tokenHint": "访问令牌通过 Gitea 凭据或环境变量提供，不在此页面填写。",
  "error.hostRequired": "请输入主机名称。",
  "error.hostInvalid": "请输入有效的主机名（可包含端口），例如 gitea.example.com:3000。",
  "error.hostDuplicate": "主机 {host} 已存在。",
  "error.baseInvalid": "请输入有效的 http(s) URL，不能包含查询参数或片段。",
  "save": "保存",
  "saving": "保存中…",
  "discard": "放弃",
  "saveFailed": "保存失败，修改尚未应用，请重试。"
};

    const en = {
  "summary": "Gitea hosts and API base URLs",
  "loading": "Loading configuration…",
  "unavailable": "Configuration is currently unavailable.",
  "readOnly": "This deployment stores settings read-only, so host configuration cannot be changed.",
  "hosts.title": "Hosts",
  "hosts.hint": "Hosts whose Gitea links and Git remotes this plugin recognizes. API base URLs are optional for reverse proxies or local mappings; hosts sharing one API base URL appear once in review lists.",
  "hosts.hostColumn": "Host",
  "hosts.baseUrlColumn": "API base URL (optional)",
  "hosts.hostPlaceholder": "gitea.example.com",
  "hosts.baseUrlPlaceholder": "https://gitea.example.com",
  "hosts.add": "Add host",
  "hosts.remove": "Remove",
  "hosts.keepOne": "Keep at least one host.",
  "hosts.tokenHint": "Access tokens come from Gitea credentials or environment variables and are not entered on this page.",
  "error.hostRequired": "Enter a host name.",
  "error.hostInvalid": "Enter a valid host name with an optional port, such as gitea.example.com:3000.",
  "error.hostDuplicate": "Host {host} is already listed.",
  "error.baseInvalid": "Enter a valid http(s) URL without a query string or fragment.",
  "save": "Save",
  "saving": "Saving…",
  "discard": "Discard",
  "saveFailed": "Save failed; your changes were not applied. Try again."
};

    const STYLE = ".fgitea-config { display: flex; flex-direction: column; gap: 12px; padding: 8px 0 4px; font: inherit; color: var(--dsw-alias-label-primary); }\n.fgitea-config, .fgitea-config * { box-sizing: border-box; }\n.fgitea-field { display: flex; flex-direction: column; gap: 6px; }\n.fgitea-label { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }\n.fgitea-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }\n.fgitea-state { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }\n.fgitea-readOnly { margin: 0; padding: 8px 10px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-4); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }\n.fgitea-list { border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); overflow: hidden; }\n.fgitea-listHead, .fgitea-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) 64px; align-items: start; column-gap: 8px; padding: 8px 10px; }\n.fgitea-listHead { padding-top: 6px; padding-bottom: 6px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-module-platform); font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }\n.fgitea-row + .fgitea-row { border-top: 0.5px solid var(--dsw-alias-border-l2); }\n.fgitea-cell { display: flex; flex-direction: column; gap: 4px; min-width: 0; }\n.fgitea-input { width: 100%; height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); }\n.fgitea-input::placeholder { color: var(--dsw-alias-label-tertiary); }\n.fgitea-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }\n.fgitea-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }\n.fgitea-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }\n.fgitea-error { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }\n.fgitea-removeCell { display: flex; justify-content: flex-end; align-items: center; min-height: 34px; }\n.fgitea-button { display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 14px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: transparent; font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); cursor: pointer; white-space: nowrap; }\n.fgitea-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }\n.fgitea-removeButton { height: 30px; padding: 0 10px; color: var(--dsw-alias-label-secondary); }\n.fgitea-removeButton:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }\n.fgitea-button:disabled { opacity: 0.4; cursor: default; }\n.fgitea-button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }\n.fgitea-addRow { display: flex; justify-content: flex-start; }\n.fgitea-add { border-style: dashed; color: var(--dsw-alias-label-secondary); }\n.fgitea-footer { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; padding-top: 4px; }\n.fgitea-actions { display: flex; align-items: center; gap: 8px; }\n.fgitea-save { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-3)); border-color: transparent; }\n.fgitea-save:hover:not(:disabled) { background: var(--dsw-alias-button-primary-fill-hover, var(--dsw-alias-label-primary)); opacity: 0.9; }\n.fgitea-failed { flex: 1; min-width: 140px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }\n@media (max-width: 600px) {\n  .fgitea-listHead { display: none; }\n  .fgitea-row { display: flex; flex-wrap: wrap; }\n  .fgitea-cell { flex: 1 1 100%; }\n  .fgitea-removeCell { flex: 1 1 100%; justify-content: flex-end; }\n}";

    function isPlainObject(value) {
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    }

    function validPort(host) {
      const colon = host.lastIndexOf(':');
      if (colon < 0) return true;
      const port = Number(host.slice(colon + 1));
      return Number.isSafeInteger(port) && port >= 1 && port <= 65535;
    }

    function normalizeBaseUrl(text) {
      if (!BASE_URL_PATTERN.test(text)) return null;
      let parsed;
      try {
        parsed = new URL(text);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (parsed.search || parsed.hash) return null;
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }

    function savedValue(value) {
      const hosts = Array.isArray(value && value.hosts) ? value.hosts.filter((host) => typeof host === 'string').map((host) => host.toLowerCase()) : [];
      const source = isPlainObject(value && value.baseUrls) ? value.baseUrls : {};
      const lowered = {};
      for (const [key, raw] of Object.entries(source)) {
        if (typeof raw === 'string' && raw.trim() !== '') lowered[key.toLowerCase()] = raw.trim();
      }
      const baseUrls = {};
      for (const host of hosts) {
        const raw = lowered[host];
        if (typeof raw === 'string' && raw !== '') baseUrls[host] = normalizeBaseUrl(raw) || raw.replace(/\/+$/, '');
      }
      return { hosts, baseUrls };
    }

    function rowsFromValue(value) {
      const hosts = Array.isArray(value && value.hosts) ? value.hosts.filter((host) => typeof host === 'string') : [];
      const source = isPlainObject(value && value.baseUrls) ? value.baseUrls : {};
      const lowered = {};
      for (const [key, raw] of Object.entries(source)) {
        if (typeof raw === 'string') lowered[key.toLowerCase()] = raw;
      }
      if (hosts.length === 0) return [{ host: '', baseUrl: '' }];
      return hosts.map((host) => ({
        host,
        baseUrl: typeof lowered[host.toLowerCase()] === 'string' ? lowered[host.toLowerCase()] : '',
      }));
    }

    function draftKey(rows) {
      const hosts = rows.map((row) => row.host.trim().toLowerCase());
      const baseUrls = {};
      rows.forEach((row, index) => {
        const raw = row.baseUrl.trim();
        if (raw !== '' && hosts[index]) baseUrls[hosts[index]] = normalizeBaseUrl(raw) || raw;
      });
      return JSON.stringify({ hosts, baseUrls });
    }

    function validateRows(rows, t) {
      const errors = {};
      const hosts = [];
      const baseUrls = {};
      const seen = new Set();
      for (const row of rows) {
        const raw = row.host.trim();
        const host = raw.toLowerCase();
        let hostError = null;
        let baseError = null;
        if (!raw) hostError = t('error.hostRequired');
        else if (!HOST_PATTERN.test(host) || !validPort(host)) hostError = t('error.hostInvalid');
        else if (seen.has(host)) hostError = t('error.hostDuplicate', { host });
        else { seen.add(host); hosts.push(host); }
        const rawBase = row.baseUrl.trim();
        if (rawBase !== '') {
          const normalized = normalizeBaseUrl(rawBase);
          if (!normalized) baseError = t('error.baseInvalid');
          else if (!hostError) baseUrls[host] = normalized;
        }
        if (hostError) errors[row.id + ':host'] = hostError;
        if (baseError) errors[row.id + ':baseUrl'] = baseError;
      }
      return { hosts, baseUrls, errors, hasErrors: Object.keys(errors).length > 0 };
    }

    function GiteaConfigPage(props) {
      const view = props.view;
      const form = props.form;
      const t = typeof props.t === 'function' ? props.t : (key) => key;
      const baseId = useId();
      const nextId = useRef(1);
      const status = form && form.state ? form.state.status : 'unavailable';
      const value = status === 'ready' && form && form.state && isPlainObject(form.state.value) ? form.state.value : {};
      const saved = savedValue(value);
      const savedKey = JSON.stringify(saved);
      const savedRows = useMemo(() => rowsFromValue(value), [savedKey]);
      const keyedRows = (list) => list.map((row) => ({ ...row, id: 'fgitea-' + nextId.current++ }));
      const [rows, setRows] = useState(() => keyedRows(savedRows));
      const lastSavedKey = useRef(savedKey);
      const [saving, setSaving] = useState(false);
      const [saveFailed, setSaveFailed] = useState(false);
      useEffect(() => {
        if (lastSavedKey.current === savedKey) return;
        lastSavedKey.current = savedKey;
        setRows(keyedRows(savedRows));
        setSaving(false);
        setSaveFailed(false);
      }, [savedKey]);
      const validation = validateRows(rows, t);
      const dirty = draftKey(rows) !== savedKey;
      const writable = Boolean(form && form.state && form.state.writable);
      const disabled = !writable || saving;

      if (view === 'summary') return h('span', null, t('summary'));
      if (status === 'loading') return h('p', { className: 'fgitea-state', role: 'status' }, t('loading'));
      if (status === 'unavailable' || !form || !form.state) {
        return h('p', { className: 'fgitea-state', role: 'status' }, t('unavailable'));
      }

      const applyDraft = (next) => { setRows(next); setSaveFailed(false); };
      const addRow = () => {
        if (disabled) return;
        applyDraft([...rows, { id: 'fgitea-' + nextId.current++, host: '', baseUrl: '' }]);
      };
      const changeRow = (id, field, text) => {
        applyDraft(rows.map((row) => (row.id === id ? { ...row, [field]: text } : row)));
      };
      const removeRow = (id) => {
        if (disabled || rows.length <= 1) return;
        applyDraft(rows.filter((row) => row.id !== id));
      };
      const discard = () => {
        if (disabled || !dirty) return;
        lastSavedKey.current = savedKey;
        setRows(keyedRows(savedRows));
        setSaveFailed(false);
      };
      const save = async () => {
        if (disabled || !dirty || validation.hasErrors) return;
        setSaving(true);
        setSaveFailed(false);
        let ok = false;
        try {
          ok = await form.mutate([
            { op: 'set', path: ['hosts'], value: validation.hosts },
            { op: 'set', path: ['baseUrls'], value: validation.baseUrls },
          ], form.state.revision);
        } catch {
          ok = false;
        }
        setSaving(false);
        if (ok === true) {
          setRows(keyedRows(rowsFromValue({ hosts: validation.hosts, baseUrls: validation.baseUrls })));
          setSaveFailed(false);
        } else {
          setSaveFailed(true);
        }
      };

      const rowNodes = rows.map((row) => {
        const hostError = validation.errors[row.id + ':host'];
        const baseError = validation.errors[row.id + ':baseUrl'];
        const hostErrorId = baseId + '-' + row.id + '-host-error';
        const baseErrorId = baseId + '-' + row.id + '-base-error';
        return h('div', { className: 'fgitea-row', key: row.id, 'data-forge-gitea-row': row.id },
          h('div', { className: 'fgitea-cell' },
            h('input', {
              className: 'fgitea-input', type: 'text', value: row.host,
              placeholder: t('hosts.hostPlaceholder'), 'aria-label': t('hosts.hostColumn'),
              'aria-invalid': hostError ? 'true' : undefined,
              'aria-describedby': hostError ? hostErrorId : undefined,
              autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, disabled,
              onChange: (event) => { changeRow(row.id, 'host', event.target.value); },
            }),
            hostError ? h('p', { className: 'fgitea-error', id: hostErrorId, role: 'alert' }, hostError) : null
          ),
          h('div', { className: 'fgitea-cell' },
            h('input', {
              className: 'fgitea-input', type: 'text', value: row.baseUrl,
              placeholder: t('hosts.baseUrlPlaceholder'), 'aria-label': t('hosts.baseUrlColumn'),
              'aria-invalid': baseError ? 'true' : undefined,
              'aria-describedby': baseError ? baseErrorId : undefined,
              autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, disabled,
              onChange: (event) => { changeRow(row.id, 'baseUrl', event.target.value); },
            }),
            baseError ? h('p', { className: 'fgitea-error', id: baseErrorId, role: 'alert' }, baseError) : null
          ),
          h('div', { className: 'fgitea-removeCell' },
            h('button', {
              type: 'button', className: 'fgitea-button fgitea-removeButton',
              disabled: disabled || rows.length <= 1,
              title: rows.length <= 1 ? t('hosts.keepOne') : t('hosts.remove'),
              'aria-label': t('hosts.remove'),
              onClick: () => { removeRow(row.id); },
            }, t('hosts.remove'))
          )
        );
      });

      return h('div', { className: 'fgitea-config', 'data-forge-gitea-config': '' },
        !writable ? h('p', { className: 'fgitea-readOnly', role: 'status' }, t('readOnly')) : null,
        h('div', { className: 'fgitea-field' },
          h('span', { className: 'fgitea-label' }, t('hosts.title')),
          h('p', { className: 'fgitea-hint' }, t('hosts.hint')),
          h('div', { className: 'fgitea-list', role: 'group', 'aria-label': t('hosts.title') },
            h('div', { className: 'fgitea-listHead', 'aria-hidden': 'true' },
              h('span', null, t('hosts.hostColumn')),
              h('span', null, t('hosts.baseUrlColumn')),
              h('span', null)
            ),
            rowNodes
          ),
          h('div', { className: 'fgitea-addRow' },
            h('button', { type: 'button', className: 'fgitea-button fgitea-add', disabled, onClick: addRow }, '+ ' + t('hosts.add'))
          ),
          h('p', { className: 'fgitea-hint' }, t('hosts.tokenHint'))
        ),
        h('div', { className: 'fgitea-footer' },
          saveFailed ? h('p', { className: 'fgitea-failed', role: 'status' }, t('saveFailed')) : null,
          h('div', { className: 'fgitea-actions' },
            h('button', { type: 'button', className: 'fgitea-button', disabled: disabled || !dirty, onClick: discard }, t('discard')),
            h('button', { type: 'button', className: 'fgitea-button fgitea-save', disabled: disabled || !dirty || validation.hasErrors, onClick: save }, saving ? t('saving') : t('save'))
          )
        )
      );
    }

    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined' || !document.head) return undefined;
        const style = document.createElement('style');
        style.setAttribute('data-forge-gitea-config-style', '');
        style.textContent = STYLE;
        document.head.appendChild(style);
        return () => { if (style.parentNode) style.parentNode.removeChild(style); };
      }, 'forge-gitea: settings styles');
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'forge-gitea: settings copy');
      ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config',
        key: 'dsh-forge-gitea#forge-gitea',
        locale: NS,
      }, GiteaConfigPage));
    }

    return { inject: ['slots', 'locale'], apply };
  },
});
