# @caesarloo/dsh-config-git-backup

[English](#english) | [中文](#中文)

---

## English

A DeepSeek Harness tool plugin that versions DSH **sources** — config, custom skills and plugin sources — in a local git repository, and restores them onto a fresh or repaired host. The agent calls it as the `dsh_config_git_backup` tool.

### What it does

Registers one tool with two modes:

- **`backup`** — copy live sources (your `~/.dsh` config + skills, plus the local plugin source dir) into the configured git repo, then `git add -A && git commit`;
- **`restore`** — copy the repo content back onto the live sources (reinstall / new machine / multi-host sync). **Destructive**: it overwrites live files, so it is fail-closed — see Safety below.

Since 0.3.0 the sync logic lives **inside the plugin** (built-in `builtin` engine: compare → copy → verify → optional snapshot, using Node built-ins only). The old mode still exists: set `engine: 'script'` to point the plugin at a `sync.ps1` you maintain (contract: `-Mode backup | restore`, plus the optional `-DryRun` / `-Force` switches). Paths are never hard-coded in the source — everything comes from config or environment.

The intended workflow: keep plugin / skill / config **sources** versioned in a git repo (optionally mirrored to a NAS or cloud drive) so any host can reproduce the exact environment. Sensitive data (`.credentials.yaml`, `sessions/`, `storages/`, `.env`) is deliberately **not** synced.

### Safety (since 0.2.0)

`restore` overwrites the live sources, so it is protected in three layers:

1. **Tool-level confirmation gate (fail-closed)** — a `restore` without `confirm: true` writes **nothing**: it first takes a `-DryRun` diff, then fails with the list of items that would be added / overwritten plus the confirmation requirement.
2. **Script-level gate** — `sync.ps1 -Mode restore` refuses to run without `-Force`; `-DryRun` only previews. Directory sync uses `robocopy /E` rather than `/MIR`, so it **never purges** — files unique to the live sources survive.
3. **Pre-overwrite snapshot** — before a `-Force` restore, the live sources are snapshotted to `<DSH_HOME>/vet/restore-snapshots/<timestamp>/` (with a `manifest.txt` recording what will be overwritten / kept); the last 10 snapshots are retained.

`backup` adds a **landed-content check**: after syncing it compares every file by SHA256 and **errors out** if anything did not land, so a silent `robocopy` skip (same size + same mtime) can no longer be reported as success.

### Install

```sh
dsh plugin --profile <profile> add @caesarloo/dsh-config-git-backup
```

On the desktop app the recommended path is the **Plugin page**; the managed `desktop` profile is
owned by the Electron application, so use the app's own CLI (or the Plugin page) to install or
inspect it. From a local checkout, install by directory: `dsh plugin --profile <profile> add <project-directory>`.

Restart DSH afterwards (bundle-layer change, not hot-reloaded). Verify — CLI shape:

```powershell
dsh --profile <profile> --dump-config | Select-String tool-dsh-config-git-backup
```

On the desktop app `--dump-config` is refused for the managed profile; verify from the Plugin page
or with the bundled CLI: `plugin --profile <profile> list --depth 0`.

The bundle's `cordis.patch.yml` imports the package by its **scoped** name
(`@caesarloo/dsh-config-git-backup`), which must equal `package.json`'s `name` and the profile
dependency key. Install it under the scoped name shown above. A bare npm alias
(`"dsh-config-git-backup": "npm:@caesarloo/…"`, the pre-0.2.9 workaround) no longer matches the
insert name — if you upgraded from such a profile, re-add the dependency under the scoped key and
restart DSH.

### Dependencies (since 0.2.1)

The plugin declares **no runtime `dependencies`**. The host (DSH itself) provides `@deepseek-ai/dsh-tools` (`defineTool`) and `@deepseek-ai/dsh-subprocess` (`ctx.subprocess`); both are declared only as `optional: true` peerDependencies.

- **Why**: `dsh-tools` registers its tool runtime with `Symbol('@deepseek-ai/dsh-tools.scheduler')`, and a `Symbol` is **locally unique** (not `Symbol.for`). If the package manager installs a second real copy inside the profile, plugins and the host resolve **two module instances / two symbols** → tool registration no longer matches and every tool call in that turn fails. Declaring them as non-optional peers would reintroduce that second copy, hence `optional: true`.
- The `devDependencies` copies exist only in a development clone for `tsc` type-checking and the smoke test; they are not part of the published artifact.
- If a profile was polluted by an older version, upgrade the plugin and move the leftover real directories away; pinning the host instance through `overrides` in `pnpm-workspace.yaml` prevents a repeat.

### DSH version compatibility

- `engines.dsh` is declared as `>=0.2.0-rc.2 <0.4.0`, covering the 0.2 and 0.3 host lines (re-verified against DSH **0.2.1-rc.5** on 2026-10-30; the upper bound was widened on 2026-12-14 so a final DSH 0.3.0 is not refused). DSH 0.2.1+ prefers this field over `peerDependencies` (which is then ignored), and the plugin manager refuses installs that do not satisfy it with `incompatible-version`.
- `dsh.manifestVersion` is `1`, the declared package-metadata format.
- The upper bound is intentional: a future DSH 0.4 is rejected until this plugin is re-verified and republished. An out-of-range run is granted with the plugin manager's **exact-version exemption**, stored in `profiles/<profile>/compatibility.json`; if that grant should survive a restore or a machine move, add `compatibility.json` to your `sync.ps1` item list (it is profile metadata, not a secret).

### Configuration

Provide via the profile patch layer (`cordis.patch.yml`) or environment variables. With neither set, the tool runs **fail-closed** (every call errors).

| Config key | Env var | Meaning |
|---|---|---|
| `repoDir` | `DSH_CONFIG_GIT_BACKUP_REPO_DIR` | Target git repository directory |
| `syncScript` | `DSH_CONFIG_GIT_BACKUP_SYNC_SCRIPT` | Full path of your `sync.ps1` (defaults to `sync.ps1` inside `repoDir`) |
| `powershell` | — | PowerShell executable (Windows PowerShell on win32, `pwsh` elsewhere) |
| `engine` | — | `builtin` (default, sync logic inside the plugin) or `script` (legacy: call `sync.ps1`) |
| `dshHome` | `DSH_HOME` | Live sources root (defaults to `~/.dsh`) |
| `profile` | `DSH_PROFILE` | Active profile name used by the built-in manifest (defaults to `web`) |
| `manifestPath` | `DSH_CONFIG_GIT_BACKUP_MANIFEST` | Optional JSON item list; omit for the built-in list |
| `commitScript` | `DSH_CONFIG_GIT_BACKUP_COMMIT_SCRIPT` | Optional `commit-repo.ps1` (gated commit channel); without it the plugin runs `git add/commit` |
| `snapshotDir` | — | Restore snapshot root (defaults to `<DSH_HOME>/vet/restore-snapshots`) |
| `allowSkillsBypass` | — | Pass `-AllowSkillsBypass` to `commitScript` (default `true`: a backup is a whole-repo commit) |
| `postRestoreAudit` | — | Run the skill audit after a restore (default `true`) |
| `auditScript` | — | Explicit audit script path (default: skills root, then the plugin copy) |

Example patch:

```yaml
- id: tool-dsh-config-git-backup
  config:
    repoDir: '<backup repo path>'
    engine: builtin            # default; 'script' falls back to sync.ps1 inside repoDir
    manifestPath: '<optional manifest.json>'    # omit to use the built-in item list
    commitScript: '<optional commit-repo.ps1>'  # optional: gated commit channel
```

### Usage

```
dsh_config_git_backup({ mode: 'backup', message: 'update skill my-skill' })         # sync + git commit
dsh_config_git_backup({ mode: 'backup', dryRun: true })                            # preview what would be written
dsh_config_git_backup({ mode: 'restore', dryRun: true })                           # preview what would be overwritten
dsh_config_git_backup({ mode: 'restore', confirm: true })                          # confirm: snapshot, then overwrite
```

`dryRun` and `confirm` cannot both be `true`. `message` is normalized: control characters flattened, whitespace collapsed to single spaces, truncated to 200 characters; the default is `backup: <timestamp>`.

### Notes & limits

- **`sync.ps1` contract** — implement `-Mode backup` / `-Mode restore` copying between the live sources and the repo, excluding `node_modules/` and anything else you do not want versioned. To get the 0.2.0 protections from a custom script, also accept `-DryRun` (preview, no writes) and `-Force` (acknowledge a destructive restore; snapshot first). The plugin performs the git commit for `backup`, and for `restore` refuses without `confirm` and reports the snapshot path.
- **Built-in engine (0.3.0+)** — `backup` / `restore` are implemented inside the plugin with Node built-ins (compare → copy → verify → optional snapshot); no `sync.ps1` is required. Set `engine: 'script'` to keep the legacy path. Exclusions are `node_modules/`, `__pycache__/`, `.git/` and `*.bak-*`; **nothing is purged** — a file missing on one side is never deleted from the other. Copying is followed by a SHA256 re-compare, so "copied but not landed" fails loudly.
- **Manifest** — the sync item list is data, not code: point `manifestPath` at a JSON file (for example one shipped by a machine-local extension skill) to override the built-in list. Loading is fail-closed: absolute paths, `..`, `~`, `cordis.patch.yml` and credential-looking names are rejected before anything is copied.
- **Post-restore audit (0.4.0+)** — after a restore the plugin runs the skill-audit engine (skills root first, then each profile's copy) and reports the result. It **never fails the restore**; fix the reported items and back up again.
- **Bootstrap (new machine)** — the plugin is not installed yet during first boot, so `install.ps1` uses a plain copy script from the backup repo (for example `bootstrap-copy.ps1`) for the initial restore; the plugin's built-in engine takes over afterwards.
- **Never sync host-private secrets.** The reference `sync.ps1` keeps `profiles/<profile>/cordis.patch.yml` out of its item list (it holds machine-specific absolute paths and machine-local credentials); only a sanitized `cordis.patch.yml.example` is versioned. A repo-side `.gitignore` additionally excludes `.credentials.yaml`, `sessions/`, `storages/`, `.env`, `node_modules/`, `dist/`.
- **Exemption file (DSH 0.2.1+)** — exact-version grants are stored in `profiles/<profile>/compatibility.json`. It is profile metadata without credentials; include it in the sync item list if you rely on such grants, otherwise a restore/reinstall silently loses them.
- **Platform** — the reference `sync.ps1` uses `robocopy` + Windows PowerShell (and reports UTF-8 output; its SHA256 check uses .NET rather than `Get-FileHash`). On non-Windows you supply your own sync script; the plugin itself is cross-platform (`ctx.subprocess`, `node:path`).
- **Not a session/memory backup tool** — it versions *sources* (config / skills / plugins), not runtime state.
- Runs through `ctx.subprocess` (host layer, outside sandbox restrictions).
- **Tests** — `npm test` drives the built tool's default **builtin** engine against a throwaway sandbox (fake Cordis ctx, real subprocess and git) and asserts the confirm gate, dry-run, snapshot, message normalization and fail-closed behavior; the suite never reads or overwrites the real `~/.dsh` and has no dependency on an external `sync.ps1`. The companion `test/sync-protection-tests.ps1` only applies to the legacy script engine: point it at your own `sync.ps1` with `-SourceSync`.

### License

MIT

---

## 中文

一个 DeepSeek Harness 工具插件：把 DSH 的**源文件**（配置、自定义技能、插件源码）版本化到一个本地 git 仓库，并能把它们还原到新机器或修复后的机器上。Agent 通过 `dsh_config_git_backup` 工具调用它。

### 功能

注册一个工具，两种模式：

- **`backup`** —— 把活跃源（`~/.dsh` 的配置与技能，以及本地插件源码目录）复制进配置的 git 仓库，然后 `git add -A && git commit`；
- **`restore`** —— 把仓库内容复制回活跃源（重装 / 新机器 / 多机同步）。**破坏性**：会覆盖活跃源文件，因此是 fail-closed（见「安全约定」）。

0.3.0 起同步逻辑**在插件内**（`builtin` 引擎：比较 → 复制 → 校验 → 可选快照，只用 Node 内建模块）。旧模式仍保留：填 `engine: 'script'` 让插件去调你自己维护的 `sync.ps1`（契约：`-Mode backup | restore`，外加可选的 `-DryRun` / `-Force`）。源码中不硬编码任何路径——一切都来自配置或环境变量。

适用场景：把插件 / 技能 / 配置的**源文件**放进 git 仓库版本化（可选再镜像到 NAS 或云盘），这样任何一台机器都能复现同样的环境。敏感数据（`.credentials.yaml`、`sessions/`、`storages/`、`.env`）**刻意不同步**。

### 安全约定（0.2.0 起）

`restore` 会用仓库版本覆盖活跃源，未提交的本地改动会丢，因此有三层保护：

1. **工具层确认门（fail-closed）** —— `restore` 不带 `confirm: true` 时**不写入任何东西**：它先以 `-DryRun` 取一份差异，然后把「会被新增 / 覆盖的清单」连同确认要求一起报错返回。
2. **脚本层闸门** —— `sync.ps1 -Mode restore` 没有 `-Force` 直接拒绝执行，`-DryRun` 只预览。目录同步用 `robocopy /E` 而非 `/MIR`，**不做 purge 删除**——活跃源独有的文件不会被删。
3. **覆盖前快照** —— `-Force` 执行还原前，先把活跃源快照到 `<DSH_HOME>/vet/restore-snapshots/<时间戳>/`（含 `manifest.txt`，记录将覆盖 / 保留的清单），只保留最近 10 份。

`backup` 另加**落库校验**：同步完成后逐文件比对 SHA256，仍有未落库项即**报错退出**，不再把「同步实际没生效」（如 robocopy 因同尺寸同时间戳静默跳过）记成成功。

### 安装

```sh
dsh plugin --profile <profile> add @caesarloo/dsh-config-git-backup
```

桌面端推荐走**插件页**安装；受管的 `desktop` profile 由 Electron 应用独占管理，请用应用自带 CLI
（或插件页）安装与查看。本地检出目录安装：`dsh plugin --profile <profile> add <项目目录>`。

装完**重启 DSH**（bundle 层变更，不随热重载生效）。验证——CLI 形态：

```powershell
dsh --profile <profile> --dump-config | Select-String tool-dsh-config-git-backup
```

桌面端对受管 profile 会拒绝 `--dump-config`；请从插件页确认，或用桌面端自带 CLI：
`plugin --profile <profile> list --depth 0`。

bundle 的 `cordis.patch.yml` 按**包实名**（`@caesarloo/dsh-config-git-backup`）导入本包，
该名字必须同时等于 `package.json` 的 `name` 与 profile 的依赖键。请按上文的 scoped 名安装。
裸名 npm 别名（`"dsh-config-git-backup": "npm:@caesarloo/…"`，0.2.9 之前的变通写法）已不再匹配
insert name——若你的 profile 是这样装的，升级前请把依赖键改回 scoped 名再重启 DSH。

### 依赖约定（0.2.1 起）

插件**不声明任何 runtime `dependencies`**。它用到的 `@deepseek-ai/dsh-tools`（`defineTool`）与 `@deepseek-ai/dsh-subprocess`（`ctx.subprocess`）**由宿主（DSH 主包）提供**，二者只以 `optional: true` 的 peerDependencies 声明。

- **原因**：`dsh-tools` 用 `Symbol('@deepseek-ai/dsh-tools.scheduler')` 注册工具运行时，而 `Symbol` 是**局部唯一**的（不是 `Symbol.for`）。若包管理器在 profile 里再装一份真实副本，插件与主包会解析到**两个模块实例、两个 Symbol** → 工具注册与读取不匹配，该轮所有工具调用全线失败。把这两个包写成非 optional 的 peer 会重新引入那份副本，所以必须是 `optional: true`。
- `devDependencies` 里的同版本包只存在于开发克隆，用于 `tsc` 类型检查与冒烟测试，不随发布产物分发。
- 若某个 profile 曾被旧版污染，升级本插件后还要把残留的真实目录移走；在 `pnpm-workspace.yaml` 里用 `overrides` 把宿主实例钉住可防复发。

### DSH 版本兼容

- `engines.dsh` 声明为 `>=0.2.0-rc.2 <0.4.0`：覆盖 0.2 与 0.3 两条宿主线（2026-10-30 已在 DSH **0.2.1-rc.5** 复验；2026-12-14 放宽上界，避免 0.3.0 正式版被拒）。DSH 0.2.1 起宿主**优先按该字段判定**（声明后忽略 `peerDependencies`），插件管理器安装前也按它校验，不满足时报 `incompatible-version`。
- `dsh.manifestVersion` 为 `1`，声明的包元数据格式。
- 上界是刻意的：DSH 0.4 会被**有意拒绝**，直到本插件重新复验并发新版。确需在范围外宿主上先跑，用插件管理器的**精确版本豁免**（记录在 `profiles/<profile>/compatibility.json`）；若希望该授权在 restore 或换机后保留，请把 `compatibility.json` 加入 `sync.ps1` 的同步项（它是 profile 元数据，不含凭据）。

### 配置

通过 profile 的 patch 层（`cordis.patch.yml`）或环境变量提供；两者都缺省时工具 **fail-closed**（每次调用都报错）。

| 配置键 | 环境变量 | 含义 |
|---|---|---|
| `repoDir` | `DSH_CONFIG_GIT_BACKUP_REPO_DIR` | 目标 git 仓库目录 |
| `syncScript` | `DSH_CONFIG_GIT_BACKUP_SYNC_SCRIPT` | 你的 `sync.ps1` 完整路径（缺省为 `repoDir` 下的 `sync.ps1`） |
| `powershell` | — | PowerShell 可执行文件（win32 缺省 Windows PowerShell，其它平台 `pwsh`） |
| `engine` | — | `builtin`（缺省，同步逻辑在插件内）或 `script`（旧通道：调 `sync.ps1`） |
| `dshHome` | `DSH_HOME` | 活跃源根目录（缺省 `~/.dsh`） |
| `profile` | `DSH_PROFILE` | 内置清单使用的活动 profile 名（缺省 `web`） |
| `manifestPath` | `DSH_CONFIG_GIT_BACKUP_MANIFEST` | 可选的外置清单 JSON；不给则用内置清单 |
| `commitScript` | `DSH_CONFIG_GIT_BACKUP_COMMIT_SCRIPT` | 可选的 `commit-repo.ps1`（带闸门的提交通道）；不给则直接 `git add/commit` |
| `snapshotDir` | — | restore 快照根目录（缺省 `<DSH_HOME>/vet/restore-snapshots`） |
| `allowSkillsBypass` | — | 调 `commitScript` 时传 `-AllowSkillsBypass`（缺省 `true`：备份属整仓提交语义） |
| `postRestoreAudit` | — | restore 后自动跑技能审核（缺省 `true`） |
| `auditScript` | — | 显式指定审核脚本路径（缺省：技能根 → 插件包副本） |

配置示例：

```yaml
- id: tool-dsh-config-git-backup
  config:
    repoDir: '<备份仓库路径>'
    engine: builtin            # 缺省；填 'script' 才回落到 repoDir 里的 sync.ps1
    manifestPath: '<可选，manifest.json>'    # 不给则用内置清单
    commitScript: '<可选，commit-repo.ps1>'  # 可选：带闸门的提交通道
```

### 用法示例

```
dsh_config_git_backup({ mode: 'backup', message: '更新技能 my-skill' })          # 同步 + git commit
dsh_config_git_backup({ mode: 'backup', dryRun: true })                        # 预览将写入仓库的差异
dsh_config_git_backup({ mode: 'restore', dryRun: true })                       # 预览将被覆盖的活跃源项
dsh_config_git_backup({ mode: 'restore', confirm: true })                      # 确认还原（先快照，再覆盖）
```

`dryRun` 与 `confirm` 不能同时为 `true`。`message` 会被规范化：控制字符压平、空白折叠成单空格、截断到 200 字符，缺省为 `备份: <时间戳>`。

### 说明与限制

- **`sync.ps1` 契约** —— 实现 `-Mode backup` / `-Mode restore`，在活跃源与仓库之间复制，排除 `node_modules/` 以及任何你不想版本化的内容。要用上 0.2.0 的保护，自定义脚本还需接受 `-DryRun`（只预览、不写入）与 `-Force`（确认破坏性还原，先做快照）。`backup` 的 git 提交由插件完成；`restore` 缺 `confirm` 时插件直接拒绝，并报告快照路径。
- **内置引擎（0.3.0 起）** —— `backup` / `restore` 由插件用 Node 内建模块实现（比较 → 复制 → 校验 → 可选快照），不再依赖 `sync.ps1`；填 `engine: 'script'` 可回到旧通道。排除项是 `node_modules/`、`__pycache__/`、`.git/` 与 `*.bak-*`；**不做 purge** —— 某一侧缺文件绝不会把另一侧删掉。复制后会重新做一次 SHA256 比较，「复制了但没落库」会直接报错。
- **清单** —— 同步项清单是**数据**不是代码：用 `manifestPath` 指向一个 JSON（例如机器本地扩展技能随附的那份）即可覆盖内置清单。加载是 fail-closed：绝对路径、`..`、`~`、`cordis.patch.yml` 与凭据特征文件名在复制任何东西之前就被拒绝。
- **restore 后审核（0.4.0 起）** —— restore 完成后插件会跑技能审核引擎（技能根优先，其次各 profile 的副本）并报告结果；**审核结果不影响 restore 成败**，按提示修复后重新备份即可。
- **引导期（新机）** —— 首次开机时插件还没装，所以 `install.ps1` 用一个只做复制的仓库脚本（例如 `bootstrap-copy.ps1`）完成初次还原；之后由插件的内置引擎接管。
- **绝不同步含主机私密信息的文件。** 参考实现的 `sync.ps1` 刻意把 `profiles/<profile>/cordis.patch.yml` 排除在同步项之外（它含机器专属绝对路径与本机凭据），仓库里只放脱敏模板 `cordis.patch.yml.example`。仓库侧 `.gitignore` 另排除 `.credentials.yaml`、`sessions/`、`storages/`、`.env`、`node_modules/`、`dist/`。
- **豁免文件（DSH 0.2.1 起）** —— 精确版本授权记录在 `profiles/<profile>/compatibility.json`。它是 profile 元数据、不含凭据；如果你依赖这类授权，请把它加入同步项清单，否则 restore / 重装会静默丢失授权。
- **平台** —— 参考实现的 `sync.ps1` 使用 `robocopy` + Windows PowerShell（并输出 UTF-8，其 SHA256 校验用 .NET 而非 `Get-FileHash`）。在非 Windows 上请自备同步脚本；插件本身跨平台（`ctx.subprocess`、`node:path`）。
- **不是会话 / 记忆备份工具** —— 它版本化的是**源文件**（配置 / 技能 / 插件），不是运行时状态。
- 通过 `ctx.subprocess`（host 层）执行，不受沙箱限制。
- **测试** —— `npm test` 用一次性沙箱驱动构建产物的默认**内置引擎**（假 Cordis ctx、真实 subprocess 与 git），断言确认门、dry-run、快照、消息规范化与 fail-closed 行为；测试套件绝不读写真实的 `~/.dsh`，也不依赖外部 `sync.ps1`。配套的 `test/sync-protection-tests.ps1` 只适用于旧版脚本引擎：需要用自己的 `sync.ps1` 时以 `-SourceSync` 指定路径。

### License

MIT
