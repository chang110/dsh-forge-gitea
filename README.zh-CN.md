# dsh-forge-gitea

DeepSeek Harness（DSH）的 Gitea forge provider 插件。它通过 Gitea REST API v1 把 Gitea 上的 Pull Request 接入 DSH 的 forge 注册表，让变更请求面板可以直接读取、审查并操作 Gitea PR，不依赖 `gh` 或 `glab` 命令行工具。

- 包名：`dsh-forge-gitea`
- forge id：`gitea`（`label: Gitea`，`changeRequestNoun: pull-request`）
- 运行时依赖：`@deepseek-ai/schemastery`（配置 schema）；纯 ESM，Node.js >= 20
- 对照的 API：Gitea REST API v1（开发时对照 gitea.com `29.0.0+dev` 的 swagger）

## 功能

| 区域 | 支持的能力 |
| --- | --- |
| 变更请求状态 | 完整快照：标题、作者、分支、head/base SHA、增删行数、draft、mergeability、mergeReady、mergeMethods、autoMerge、branchUpdates、评审人与评审结论、checks 与 rollup、未解决线程数、closing issues、时间戳 |
| 操作 | `merge`（按仓库允许的方法映射为 merge / squash / rebase / fast-forward-only / rebase-merge）、`close` / `reopen`、启用/取消自动合并（`merge_when_checks_succeed`）、更新分支（merge / rebase）、请求评审人 |
| 代码 | unified diff、原始文件内容、文件链接、merge base、提交历史、compare diff |
| 审查 | 读取评审线程、回复评论、resolve / unresolve 线程、创建 pending review、添加/提交/丢弃 pending review、直接提交 approve / request-changes / comment 评审 |
| 讨论 | 描述（含 labels）、活动时间线（评论、评审、提交、状态变更等）、发表评论 |
| 列表 | `review-requested` / `authored` / `involved` 三个过滤器下的列表与计数，支持排序、状态、仓库、作者过滤 |
| 其他 | `repositoryFromRemote`（http/https/ssh/git/scp 远程与子路径部署）、`changeRequestFromUrl`、`changeRequestUrl`、`findByHead`、`readiness` |

## 安装

当前未发布到 npm，请从 GitHub 仓库或本地目录安装。以下以 DSH Desktop 的 `desktop` profile 为例（profile 目录：`C:\Users\<你>\.dsh\profiles\desktop`）：

1. 在 profile 的 `package.json` 的 `dependencies` 里加入本插件，例如：

   ```json
   "dsh-forge-gitea": "github:chang110/dsh-forge-gitea"
   ```

   本地开发时可用 `"dsh-forge-gitea": "link:F:/project/dsh-forge-gitea"` 或 `"file:..."`。

2. 在 profile 的 `package.json` 的 `dsh.profile.bundles` 数组里加入 `"dsh-forge-gitea"`。

3. 在 profile 的 `cordis.patch.yml` 末尾加入本插件的配置块（本插件的 bundle patch 已经 `insert` 了 `id: forge-gitea`、`name: dsh-forge-gitea` 这一行，这里只需要提供 `config`）：

   ```yaml
   - id: forge-gitea
     name: dsh-forge-gitea
     config:
       hosts:
         - gitea.example
   ```

4. 在 profile 目录安装依赖（如果由 DSH 插件管理器安装则按其提示操作），然后重启 DSH。

> Gitea 主机有自己的设置页：在 DSH 的**插件**页面找到 `dsh-forge-gitea` 条目，即可编辑 `hosts` 与 `baseUrls`。DSH 的「GitHub 变更请求」设置页里的主机行是官方代码里只内建 GitHub/GitLab 的，不包含 Gitea。

## 令牌与权限

在 Gitea 的「设置 → 应用 → 生成新令牌」创建访问令牌。只读浏览公开仓库时可以使用较低权限；使用写操作（合并、评审、评论等）和访问私有仓库时，至少需要 `repo`（读写）与 `issue`（读写，用于 PR 评论），读取 `/user` 通常需要 `user` 读取权限。

令牌按以下优先级解析（每个 host 独立）：

1. 配置项 `tokens[host]`（明文，优先级最高，不推荐写进提交到版本库的文件）
2. 环境变量 `GITEA_TOKEN_<HOST>`：host 转大写，非字母数字字符替换为 `_`。例如 `gitea.example` → `GITEA_TOKEN_GITEA_EXAMPLE`，`localhost:3000` → `GITEA_TOKEN_LOCALHOST_3000`
3. DSH 的 credentials 服务：用 `tokenEnv` 指定引用名（默认 `GITEA_TOKEN`），由宿主解析
4. 环境变量 `tokenEnv`（默认 `GITEA_TOKEN`）

PowerShell 示例：

```powershell
$env:GITEA_TOKEN_GITEA_EXAMPLE = 'your-token'
```

## 插件设置页

在 DSH 的**插件**页面打开 `dsh-forge-gitea` 的配置视图（slot `dsh-forge-gitea#forge-gitea`），可编辑两个热更新配置：

- **主机**：添加或移除 Gitea 主机名（可带端口）；会校验格式、转为小写并要求不重复。
- **API 基地址**：每个主机可选填 HTTP(S) 基地址，用于反向代理或本机映射；留空时使用 `https://<host>`。

修改先作为草稿暂存并即时校验，点击**保存**后才会写入；**放弃**恢复已保存的值。保存后 provider 会立即更新，无需重启 DSH。当部署将设置设为只读时，本页也会只读显示。令牌不在此页面填写（见「令牌与权限」），其余配置项仍在 profile 的 `cordis.patch.yml` 中配置。

## 配置项

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `hosts` | `["gitea.com"]` | 该 provider 服务的 host 列表，必须至少一项。host 小写、可带端口。**每个 host 只能被一个 forge provider 占用**，不能填已被 `forge-github` 或 `forge-gitlab` 使用的 host |
| `baseUrls` | `{}` | host → Web 根地址，用于 HTTP API 基址、文件/PR 链接与相对 target_url 解析。支持反向代理子路径，如 `"https://gitea.example/gitea"`；不允许 query/fragment |
| `tokens` | `{}` | host → 访问令牌明文 |
| `tokenEnv` | `GITEA_TOKEN` | credentials 引用名，同时也是回退环境变量名，需为合法变量名 |
| `timeoutMs` | `20000` | 单次 HTTP 请求超时 |
| `snapshotBatchSize` | `8` | `status.fetch` 每批并发抓取的 ref 数 |
| `maxConcurrentRequests` | `4` | 批量抓取时并发请求数 |
| `maxCommits` | `250` | 提交历史最多返回的提交数 |
| `maxReviewThreads` | `1000` | 读取评审线程的上限 |
| `maxTimelineItems` | `200` | 时间线/活动返回的最新条目上限 |
| `maxChecks` | `100` | 提交状态检查上限 |
| `maxViewerItems` | `50` | 列表每页上限，最大 50 |
| `maxOutputBytes` | `16777216` | 单次响应正文的大小上限（16 MiB） |

## 已知限制

- **无法切换 draft / ready**：Gitea REST API 没有把 draft PR 标记为 ready（或反向转换）的端点，`markReady` 与 `changeState("ready" | "draft")` 会返回 `failed` 并提示去 Gitea 网页操作。关闭/重新打开可以正常使用。
- **评审线程是“每条审查评论一个线程”**：Gitea 的 review comment 没有 thread id 字段，本插件以 comment id 作为线程 id；不支持多行评论（startLine ≠ endLine 返回 `unsupported`）、编辑/删除审查评论、在 pending review 中回复，也不提供 `viewed` 文件已读状态。
- **团队评审人**：Gitea 请求评审人时团队要用 slug，而 DSH 提供的团队标识是 `org/team` 登录名，本插件不解析对应关系，因此团队请求返回 `failed`；只支持按用户登录名请求。
- **自动合并**依赖 Gitea 的 `merge_when_checks_succeed`；旧版 Gitea 若不支持该能力，操作会明确失败而不会假装成功。取消自动合使用 `DELETE /pulls/{index}/merge`。
- **未实现的可选项**：`rerunChecks`、`briefs`、`history.compare` 之外的额外历史能力、`viewed`、多行评论等。缺失的能力在 DSH 中会按 unsupported 处理或隐藏对应入口。
- **版本兼容性**：面向较新的 Gitea（含 `auto_merge`、审查评论 reply、resolve/unresolve 等较新端点的版本）。更老的实例上调用这些端点会得到失败结果；Forgejo 未做专门测试。

## 开发与测试

```powershell
node --test --test-isolation=none
```

测试全部在进程内运行（`--test-isolation=none`），不需要网络或真实 Gitea 实例；仓库内的 `test/helpers/stub.js` 模拟了 Gitea REST API。

目录结构：

```
lib/
  index.js       插件入口（name/inject/apply），读取 credentials 并注册 provider
  provider.js    GiteaProvider 主要实现：status/actions/code/review/discussion/viewer 等
  review.js      评审读取、写入与提交
  client.js      Gitea HTTP 客户端：重试无关、超时、大小上限、错误码映射
  mapping.js     Gitea → forge 数据映射（reviewers、checks、labels、timeline 等）
  urls.js        remote/URL 解析与规范化
  config.js      配置默认值与校验
  schema.js      DSH Config schema（hosts/baseUrls 为 volatile）
  support.js     公共辅助（错误转换、并发池、路径编码等）
  credentials-ref.js  credentials 引用名校验
cordis.patch.yml  bundle 的 insert 声明
test/             基于 node:test 的单元与集成测试
```

## 许可

MIT，见 [LICENSE](./LICENSE)。
