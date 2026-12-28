/** Registers the Gitea provider of ctx.forge, reading and writing pull requests through the Gitea REST API. */
import { GiteaClient } from './client.js';
import { normalizeConfig } from './config.js';
import { createGiteaProvider } from './provider.js';
import { isCredentialRefName } from './credentials-ref.js';

export const name = 'forge-gitea';
export const inject = ['forge'];

export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig || {});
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
      try {
        const logger = ctx.logger;
        if (logger && typeof logger.warn === 'function') {
          logger.warn('forge-gitea: credential lookup failed: ' + (error?.message || String(error)));
        }
      } catch {
        // Logging must not make a credential lookup fail the caller.
      }
      return undefined;
    }
  };
  const client = new GiteaClient(config, { resolveCredential });
  const provider = createGiteaProvider(config, client);
  ctx.forge.register(provider);
}

export default { name, inject, apply };
