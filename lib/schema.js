/** DSH configuration schema for the Gitea provider; hosts and baseUrls stay volatile so the Plugins page can edit them live. */
import z from '@deepseek-ai/schemastery';
import { DEFAULTS, HOST_PATTERN } from './config.js';

const BaseUrl = z.string().pattern(/^https?:\/\/[^\s?#]+$/i);

export const Config = z.object({
  hosts: z.array(z.string().pattern(HOST_PATTERN)).min(1).default([...DEFAULTS.hosts]).volatile()
    .description('Gitea hosts whose links and Git remotes this provider recognizes.'),
  baseUrls: z.dict(BaseUrl, z.string().pattern(HOST_PATTERN)).default({}).volatile()
    .description('Optional API base URL per host, for reverse proxies or local mappings.'),
  tokens: z.dict(z.string()).default({}),
  tokenEnv: z.string().default(DEFAULTS.tokenEnv),
  timeoutMs: z.number().default(DEFAULTS.timeoutMs),
  snapshotBatchSize: z.number().default(DEFAULTS.snapshotBatchSize),
  maxConcurrentRequests: z.number().default(DEFAULTS.maxConcurrentRequests),
  maxCommits: z.number().default(DEFAULTS.maxCommits),
  maxReviewThreads: z.number().default(DEFAULTS.maxReviewThreads),
  maxTimelineItems: z.number().default(DEFAULTS.maxTimelineItems),
  maxChecks: z.number().default(DEFAULTS.maxChecks),
  maxViewerItems: z.number().default(DEFAULTS.maxViewerItems),
  maxOutputBytes: z.number().default(DEFAULTS.maxOutputBytes),
});

export default Config;
