/** Registers the Gitea provider of ctx.forge, reading and writing pull requests through the Gitea REST API. */
import { GiteaClient } from './client.js';
import { normalizeConfig } from './config.js';
import { createGiteaProvider } from './provider.js';
import { isCredentialRefName } from './credentials-ref.js';
import { Config } from './schema.js';

export const name = 'forge-gitea';
export const inject = ['forge'];
export { Config };

function liveValue(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value;
}

function materializeConfig(rawConfig) {
  const config = liveValue(rawConfig);
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return config;
  const hosts = liveValue(config.hosts);
  const baseUrls = liveValue(config.baseUrls);
  if (hosts === config.hosts && baseUrls === config.baseUrls) return config;
  return { ...config, hosts, baseUrls };
}

export function apply(ctx, rawConfig) {
  const warn = (message) => {
    try {
      const logger = ctx.logger;
      if (logger && typeof logger.warn === 'function') logger.warn(message);
    } catch {
      // Logging must not make an operation fail the caller.
    }
  };
  const resolveCredential = async (ref) => {
    if (typeof ref !== 'string' || !isCredentialRefName(ref)) return undefined;
    let service;
    try {
      service = typeof ctx.get === 'function' ? ctx.get('credentials') : undefined;
    } catch {
      service = undefined;
    }
    if (!service || typeof service.resolve !== 'function') return undefined;
    try {
      const resolved = await service.resolve(ref);
      return typeof resolved?.value === 'string' && resolved.value.length > 0 ? resolved.value : undefined;
    } catch (error) {
      warn('forge-gitea: credential lookup failed: ' + (error?.message || String(error)));
      return undefined;
    }
  };
  const buildProvider = () => {
    const config = normalizeConfig(materializeConfig(rawConfig) || {});
    const client = new GiteaClient(config, { resolveCredential });
    return createGiteaProvider(config, client);
  };
  const registration = ctx.forge.register(buildProvider());
  if (registration && typeof registration.replace === 'function' && typeof ctx.on === 'function') {
    ctx.on('loader/volatile-update', () => {
      try {
        registration.replace(buildProvider());
      } catch (error) {
        warn('forge-gitea: configuration update rejected: ' + (error?.message || String(error)));
      }
    });
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['settings'], (scope) => {
      if (!scope || typeof scope.effect !== 'function' || typeof scope.settings?.configure !== 'function') return;
      scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber));
    });
  }
}
