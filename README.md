# dsh-forge-gitea

A Gitea forge provider plugin for DeepSeek Harness (DSH). It connects Gitea pull requests to the DSH forge registry through the Gitea REST API v1, so the change-request panel can read, review and act on Gitea PRs without `gh` or `glab`.

- Package: `dsh-forge-gitea`
- Forge id: `gitea` (`label: Gitea`, `changeRequestNoun: pull-request`)
- Runtime dependencies: `@deepseek-ai/schemastery` (configuration schema); pure ESM, Node.js >= 20
- API reference: Gitea REST API v1 (developed against the gitea.com `29.0.0+dev` swagger)

## Features

| Area | Supported capabilities |
| --- | --- |
| Change request status | Full snapshot: title, author, branches, head/base SHA, additions/deletions, draft, mergeability, mergeReady, mergeMethods, autoMerge, branchUpdates, reviewers and review decision, checks and rollup, unresolved threads, closing issues, timestamps |
| Actions | `merge` (mapped onto the repository's allowed methods: merge / squash / rebase / fast-forward-only / rebase-merge), `close` / `reopen`, enable or cancel auto-merge (`merge_when_checks_succeed`), update branch (merge / rebase), request reviewers |
| Code | unified diff, raw file contents, file URL, merge base, commit history, compare diff |
| Reviews | read review threads, reply to comments, resolve / unresolve threads, create a pending review, add / submit / discard pending review, submit approve / request-changes / comment reviews directly |
| Discussion | description (with labels), activity timeline (comments, reviews, commits, state changes, ...), add comment |
| Viewer | `review-requested` / `authored` / `involved` lists and counts, with ordering, state, repository and author filters |
| Other | `repositoryFromRemote` (http/https/ssh/git/scp remotes and sub-path deployments), `changeRequestFromUrl`, `changeRequestUrl`, `findByHead`, `readiness` |

## Installation

The package is not published to npm yet; install it from the GitHub repository or a local checkout. The following uses the DSH Desktop `desktop` profile (`C:\Users\<you>\.dsh\profiles\desktop`):

1. Add the plugin to `dependencies` in the profile `package.json`, for example:

   ```json
   "dsh-forge-gitea": "github:chang110/dsh-forge-gitea"
   ```

   For local development use `"dsh-forge-gitea": "link:F:/project/dsh-forge-gitea"` or `"file:..."` instead.

2. Add `"dsh-forge-gitea"` to the `dsh.profile.bundles` array in the profile `package.json`.

3. Append the plugin configuration to the profile `cordis.patch.yml`. The bundle patch already inserts the row `id: forge-gitea`, `name: dsh-forge-gitea`, so only the `config` is needed:

   ```yaml
   - id: forge-gitea
     name: dsh-forge-gitea
     config:
       hosts:
         - gitea.example
   ```

4. Install the profile dependencies (or let the DSH plugin manager do it), then restart DSH.

> Gitea hosts have their own settings page: open DSH **Plugins**, find the `dsh-forge-gitea` entry, and edit `hosts` and `baseUrls` there. The host rows on the official "GitHub change requests" page are hard-coded for GitHub and GitLab and do not include Gitea.

## Tokens and permissions

Create an access token in Gitea under Settings -> Applications -> Generate New Token. Anonymous reads work for public repositories where allowed; writes (merge, reviews, comments) and private repositories need at least `repo` (read/write) and `issue` (read/write, for PR comments), while `/user` usually needs the `user` read scope.

Tokens are resolved per host in this order:

1. `tokens[host]` in the plugin config (plaintext, highest priority; avoid committing it)
2. Environment variable `GITEA_TOKEN_<HOST>`, where the host is uppercased and every non-alphanumeric character becomes `_`: `gitea.example` -> `GITEA_TOKEN_GITEA_EXAMPLE`, `localhost:3000` -> `GITEA_TOKEN_LOCALHOST_3000`
3. The DSH credentials service: `tokenEnv` names the credential reference (default `GITEA_TOKEN`)
4. The `tokenEnv` environment variable (default `GITEA_TOKEN`)

PowerShell example:

```powershell
$env:GITEA_TOKEN_GITEA_EXAMPLE = 'your-token'
```

## Plugin settings page

Open DSH **Plugins** and the configuration view for `dsh-forge-gitea` (slot `dsh-forge-gitea#forge-gitea`) to edit the two live settings:

- **Hosts**: add or remove Gitea host names (with optional port). Host names are validated, lowercased and must be unique.
- **API base URLs**: optional per-host HTTP(S) base URL for reverse proxies or local mappings. Leave it empty to use `https://<host>`.

Changes are staged as a draft, validated inline, and applied only when you press **Save**; **Discard** restores the saved values. Saving updates the provider immediately without restarting DSH. Settings are read-only when the deployment makes settings immutable. Tokens are not entered on this page (see Tokens and permissions); the remaining options below are configured in the profile `cordis.patch.yml`.

## Configuration

| Option | Default | Description |
| --- | --- | --- |
| `hosts` | `["gitea.com"]` | Hosts served by this provider; at least one. Lowercase, optionally with a port. **A host can only be served by one forge provider**, so it must not be a host already used by `forge-github` or `forge-gitlab` |
| `baseUrls` | `{}` | host -> web base URL used for the HTTP API base, file/PR links and resolving root-relative `target_url` values. Supports reverse-proxy sub-paths such as `"https://gitea.example/gitea"`; no query or fragment. Host aliases sharing one base URL keep resolving links, but only the first alias is listed in change-request lists to avoid duplicate entries |
| `tokens` | `{}` | host -> plaintext access token |
| `tokenEnv` | `GITEA_TOKEN` | Credential reference name and fallback environment variable name; must be a valid variable name |
| `timeoutMs` | `20000` | Timeout of a single HTTP request |
| `snapshotBatchSize` | `8` | Number of refs fetched per batch by `status.fetch` |
| `maxConcurrentRequests` | `4` | Concurrent requests while fetching batches |
| `maxCommits` | `250` | Maximum commits returned by the history provider |
| `maxReviewThreads` | `1000` | Maximum review threads read |
| `maxTimelineItems` | `200` | Maximum latest items returned by activity/timeline reads |
| `maxChecks` | `100` | Maximum commit status checks |
| `maxViewerItems` | `50` | Maximum list page size; no greater than 50 |
| `maxOutputBytes` | `16777216` | Maximum response body size (16 MiB) |

## Known limitations

- **No draft / ready toggle**: the Gitea REST API has no endpoint to mark a draft pull request as ready for review (or the reverse). `markReady` and `changeState("ready" | "draft")` return `failed` and ask the user to use the Gitea web interface. Closing and reopening work normally.
- **Review threads are one per review comment**: Gitea review comments carry no thread id, so the provider uses the comment id as the thread id. Multi-line comments (`startLine !== endLine`) return `unsupported`; editing/deleting review comments, replying within a pending review and the `viewed` file state are not available.
- **Team reviewers**: Gitea takes team slugs when requesting reviewers, while DSH supplies team identifiers as `org/team` logins. This provider does not resolve that mapping and returns `failed` for team requests; only user logins are supported.
- **Auto-merge** uses Gitea's `merge_when_checks_succeed`. On older Gitea versions that do not support it, the action fails explicitly instead of pretending to succeed. Cancelling uses `DELETE /pulls/{index}/merge`.
- **Optional capabilities not implemented**: `rerunChecks`, `briefs`, `viewed`, multi-line comments, and edit/delete of review comments. Missing capabilities are treated as unsupported or their entry points are hidden by DSH.
- **Version compatibility**: targets recent Gitea releases (with `auto_merge`, review comment replies and resolve/unresolve endpoints). Older instances fail these calls explicitly. Forgejo has not been specifically tested.

## Development and tests

```powershell
node --test --test-isolation=none
```

The tests run in-process (`--test-isolation=none`) and need neither network access nor a real Gitea instance; `test/helpers/stub.js` emulates the Gitea REST API.

Layout:

```
lib/
  index.js       plugin entry (name/inject/apply), credentials lookup and provider registration
  provider.js    main GiteaProvider: status/actions/code/review/discussion/viewer etc.
  review.js      review read, write and submit
  client.js      Gitea HTTP client: timeouts, output size limits, error mapping
  mapping.js     Gitea -> forge mappings (reviewers, checks, labels, timeline, ...)
  urls.js        remote / URL parsing and canonicalisation
  config.js      config defaults and validation
  schema.js      DSH Config schema (volatile hosts/baseUrls)
  support.js     shared helpers (failure conversion, pool, path building)
  credentials-ref.js  credential reference name validation
cordis.patch.yml  bundle insert declaration
test/             node:test unit and integration tests
```

## License

MIT, see [LICENSE](./LICENSE).
