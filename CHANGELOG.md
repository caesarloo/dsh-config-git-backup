# Changelog

All notable changes to this package are documented in this file.
本文件记录本包的重要变更。

## [0.4.2] - 2026-12-14

**Fix builtin restore dry-run and make tests self-contained / 修内置引擎 restore 的 dry-run 与测试自包含**

- 修复：内置引擎的 `restore` 在 `dryRun: true` 时仍走「未确认就拒绝」分支，无法预览（与 README／工具描述里的「dryRun 支持 backup 与 restore」不一致）；改为 dry-run 先预览、不要求 `confirm`。
- 测试：`test/smoke.mjs` 改为驱动默认内置引擎，不再依赖 dsh 备份仓里已删除的 `sync.ps1`；断言覆盖确认门、dry-run、快照、提交信息规范化与 fail-closed。
- 版本号 0.4.1 → 0.4.2（修 bug + 测试，patch）。
- Fixed: built-in engine `restore` with `dryRun: true` fell into the "confirm required" branch and could not preview
  (contradicting the README / tool description that dryRun works for restore too); dry-run now previews without `confirm`.
- Tests: `test/smoke.mjs` now drives the default builtin engine and no longer depends on the `sync.ps1` removed from the dsh
  backup repo; assertions still cover the confirm gate, dry-run, snapshot, message normalization and fail-closed behavior.
- 0.4.1 → 0.4.2 (bug fix + tests, patch).

## [0.4.1] - 2026-12-14

**Widen the `engines.dsh` upper bound for the 0.3.0 line / 放宽 `engines.dsh` 上界，覆盖 0.3.0 线**

- 背景：`engines.dsh` 原为 `>=0.2.0-rc.2 <0.3.0`，上界不含 0.3.0 线。在 DSH `0.3.0-rc.1` 上目前
  靠预发布号的宽松判定被放行，但 `0.3.0` **正式版**没有预发布后缀，`<0.3.0` 对它必然不成立——
  一旦正式版发布，本插件会被宿主拒载（本包是备份通道，拒载等于自动入库失效）。
- 修法：上界放宽为 `<0.4.0`，下限不变（`>=0.2.0-rc.2`），同时覆盖 0.2 与 0.3 两条线。
  不改任何业务代码，不改 `peerDependencies`（宿主优先看 `engines.dsh`，peer 不再参与判定）。
- 版本号 0.4.0 → 0.4.1（声明修正，patch）。
- Background: the upper bound excluded the 0.3.0 line. It was still accepted on `0.3.0-rc.1` only
  because prerelease comparison is lenient; a final `0.3.0` fails `<0.3.0` outright, which would get
  the bundle refused and silently break the backup channel. The bound is now `<0.4.0`.
- 0.4.0 → 0.4.1 (declaration fix, patch).

## [0.4.0] - 2026-12-14

**restore 后自动技能审核 / Post-restore skill audit**

- 新增 `src/audit.ts`：restore 完成后按 `sync.ps1` 的原顺序查找审核引擎
  （技能根 `skills/skill-audit/scripts/audit-skills.ps1` → 各 profile 插件包内副本），
  找到即调用；**结果不影响 restore 成败**——fail 项只记日志并提示修复后重新 backup。
- 新增配置：`postRestoreAudit`（默认 `true`）、`auditScript`（显式覆盖脚本路径）。
- 这是 C 档（退役 `sync.ps1`）的前置能力：原先只有 `sync.ps1` 的 restore 收尾会跑这次体检。
- 新增 `test/audit.mjs`（4 项断言：跳过、调用通过、fail 不抛错、显式路径优先），并入 `npm test`。

- Added `src/audit.ts`: after a restore, run the skill-audit engine using the same lookup order as
  `sync.ps1` (skills root first, then each profile's plugin copy). The audit **never changes the
  restore outcome** — fail items are logged and the user is told to fix them before the next backup.
- New config keys: `postRestoreAudit` (default `true`), `auditScript` (explicit override).
- Prerequisite for retiring `sync.ps1` (C step): previously only the `sync.ps1` restore hook ran this audit.
- Added `test/audit.mjs` (4 assertions) to `npm test`.

## [0.3.0] - 2026-12-14

**Built-in sync engine: the plugin no longer needs `sync.ps1` / 内置同步引擎：不再依赖 `sync.ps1`**

- 新增 `src/engine.ts`：比较 / 复制 / SHA256 校验 / 覆盖前快照，全部用 Node 内建模块。
  排除 `node_modules/`、`__pycache__/`、`.git/`、`*.bak-*`；**不做 purge**（某一侧缺文件不删另一侧）。
- 新增 `src/manifest.ts`：同步项清单外置为 JSON（`manifestPath`），未给则用内置默认清单；
  加载 fail-closed——绝对路径、`..`、`~`、`cordis.patch.yml`、凭据文件名一律拒绝。
- 工具默认走 `engine: 'builtin'`；`engine: 'script'` 保留旧 `sync.ps1` 通道（配合 `syncScript`）。
- 新增配置：`dshHome` / `profile` / `manifestPath` / `commitScript` / `snapshotDir` / `allowSkillsBypass`。
  `commitScript` 指向本机 `commit-repo.ps1` 时，备份提交仍走闸门 F（版本号）/ G（行尾），
  并按整仓备份语义加 `-AllowSkillsBypass` 跳过闸门 E 的点名。
- 新增 `test/engine.mjs`（16 项断言：清单校验、复制与排除、differs、不 purge、快照与轮转），并入 `npm test`。
- 引导期：新机首次开机时插件未装，用仓库里的 `bootstrap-copy.ps1`（只复制）完成初次还原。
- **升级注意**：默认引擎已切换为 builtin；若依赖自定义 `sync.ps1` 的特殊行为，请在配置里显式加 `engine: script`。

- Added `src/engine.ts`: compare / copy / SHA256 verify / pre-restore snapshot, Node built-ins only.
  Excludes `node_modules/`, `__pycache__/`, `.git/`, `*.bak-*`; **no purge** (a file missing on one side is never deleted from the other).
- Added `src/manifest.ts`: the sync item list is external JSON (`manifestPath`), falling back to the built-in default;
  loading is fail-closed (absolute paths, `..`, `~`, `cordis.patch.yml`, credential-looking names are rejected).
- The tool now defaults to `engine: 'builtin'`; `engine: 'script'` keeps the legacy `sync.ps1` path.
- New config keys: `dshHome` / `profile` / `manifestPath` / `commitScript` / `snapshotDir` / `allowSkillsBypass`.
- Added `test/engine.mjs` (16 assertions) to `npm test`.
- **Upgrade note**: the default engine is now builtin; add `engine: script` if you depend on a custom `sync.ps1`.

## [0.2.9] - 2026-10-30

**Bundle entry now imports the scoped package name and a manifest gate is added /
bundle 入口改用包实名，并新增发布清单门禁**

- `cordis.patch.yml` 的 insert `name` 由裸名 `dsh-config-git-backup` 改为包实名
  `@caesarloo/dsh-config-git-backup`。宿主按该 specifier `import()` 解析插件：裸名在 npm 上并不存在，
  因此按 README 的 scoped 安装命令装到新机时 entry 解析失败、宿主只写一行日志后**静默跳过该插件**；
  本机此前是靠 profile 的 npm 别名依赖（`"dsh-config-git-backup": "npm:@caesarloo/…"`）才恰好对上。
- **升级注意**：使用该别名依赖的 profile，升级到 0.2.9 后必须把依赖键改为 scoped 名
  （`dsh plugin add @caesarloo/dsh-config-git-backup`，或把 package.json 的依赖键改成
  `"@caesarloo/dsh-config-git-backup": "0.2.9"` 后 `pnpm install`），再重启 DSH；否则 insert 名
  解析不到、插件同样静默不加载。
- 新增发布门禁 `scripts/check-manifest.mjs`（移植自 vision 插件）：校验入口存在、patch 被 `files`
  包含、`insert.name` 必须等于包名、`engines.dsh` 非空；已并入 `npm test`。
- 新增 `pretest: npm run build`：`npm test` 现在测的是刚构建的 `dist/`。
- 已在 DSH **0.2.1-rc.5** 桌面端复验（2026-10-30）：`defineTool`、`ctx.tools.register`、
  `ctx.subprocess.spawn` 与 handle 链路均未变化；0.2.1-rc.3 → rc.5 之间插件契约面逐字节零变化。

- The insert `name` in `cordis.patch.yml` now uses the scoped package name
  (`@caesarloo/dsh-config-git-backup`) instead of the bare `dsh-config-git-backup`. The host
  `import()`s that specifier; the bare name is not an npm package, so a fresh install via the
  README's scoped command failed to resolve and the host skipped the entry with a single log line.
  This machine only worked because the profile used an npm alias dependency
  (`"dsh-config-git-backup": "npm:@caesarloo/…"`).
- **Upgrade note**: profiles installed through that alias must re-add the dependency under the
  scoped key (or change the dependency key to `"@caesarloo/dsh-config-git-backup": "0.2.9"` and run
  `pnpm install`) before restarting DSH, otherwise the insert name no longer resolves.
- Added the `scripts/check-manifest.mjs` release gate (ported from the vision plugin): entry points
  exist, the patch ships inside `files`, `insert.name` equals the package name, and `engines.dsh` is
  present. It is wired into `npm test`.
- Added `pretest: npm run build`, so `npm test` exercises the freshly built `dist/`.
- Re-verified on the DSH **0.2.1-rc.5** desktop host (2026-10-30): `defineTool`,
  `ctx.tools.register`, `ctx.subprocess.spawn` and the handle chain are unchanged; the plugin-facing
  contract surface is byte-identical between 0.2.1-rc.3 and rc.5.

## [0.2.8] - 2026-10-24

**DSH 0.2.1-rc.3 re-verification, install docs corrected, 0.2.1 exemption file documented /
DSH 0.2.1-rc.3 复验、安装文档纠错、补充 0.2.1 豁免文件说明**

- Re-verified on the DSH 0.2.1-rc.3 desktop host: **no code changes were required**.
  `defineTool`, `ctx.tools.register`, `ctx.subprocess.spawn`, `handle.done` and
  `handle.collected.*.readFrom(0).text` are unchanged; `dsh_config_git_backup` in `backup` +
  `dryRun` mode completed normally.
- README install/verify commands no longer hardcode the retired CLI `web` profile: they show the
  profile-agnostic form, the desktop shape (Plugin page / bundled CLI) and the restart requirement.
- README documents the DSH 0.2.1 **exact-version exemption** file
  (`profiles/<profile>/compatibility.json`): if a restore or machine move should keep such a grant,
  add it to the `sync.ps1` item list — otherwise the out-of-range bundle is skipped again.
- README's machine-local `cordis.patch.yml` example still used the retired `web` path; it is now
  `profiles/<profile>/cordis.patch.yml`.
- `publishConfig.access: public` and a `prepublishOnly` gate (`build && test`) are declared, so a
  manual `npm publish` cannot ship an unbuilt or untested artifact.
- 已在 DSH 0.2.1-rc.3 桌面端复验：**无需改动代码**。`defineTool`、`ctx.tools.register`、
  `ctx.subprocess.spawn`、`handle.done`、`handle.collected.*.readFrom(0).text` 均未变化；
  `dsh_config_git_backup` 的 `backup` + `dryRun` 模式正常完成。
- README 安装/验证命令不再写死已退役的 CLI `web` profile：改为与 profile 无关的写法，并补充桌面端
  形态（插件页 / 桌面端自带 CLI）与「bundle 层改动需重启」。
- README 补充 DSH 0.2.1 的**精确版本豁免**文件 `profiles/<profile>/compatibility.json`：若希望在
  restore 或换机后保留该授权，应把它加入 `sync.ps1` 的同步项；否则超出范围的 bundle 会再次被跳过。
- README 中「机器专属 `cordis.patch.yml`」示例仍写着已退役的 `web` 路径，已改为
  `profiles/<profile>/cordis.patch.yml`。
- 声明 `publishConfig.access: public` 与 `prepublishOnly` 闸门（`build && test`），手工
  `npm publish` 不会发出未构建或未测过的产物。

## [0.2.7] - 2026-10-17

**DSH 0.2.1 compatibility declaration / DSH 0.2.1 兼容声明**

- Declare `engines.dsh` (`>=0.2.0-rc.2 <0.3.0`) and `dsh.manifestVersion: 1`. Since DSH 0.2.1 the
  host decides plugin compatibility by `engines.dsh` **first** and ignores `peerDependencies` when
  it is declared; the plugin manager reads the same fields before installing and refuses an
  unsatisfied package with `incompatible-version`. `manifestVersion: 1` declares the
  package-metadata format.
- No source changes were required for DSH 0.2.1-rc.2 (verified on the 0.2.1-rc.2 desktop host):
  `defineTool`, `ctx.tools.register`, `ctx.subprocess.spawn`, `handle.done` and
  `handle.collected.*.readFrom(0).text` are unchanged, and `dsh_config_git_backup` in
  `backup` + `dryRun` mode completed normally.
- 声明 `engines.dsh`（`>=0.2.0-rc.2 <0.3.0`）与 `dsh.manifestVersion: 1`。DSH 0.2.1 起宿主**优先按
  `engines.dsh` 判定**插件兼容性，声明了该字段就忽略 `peerDependencies`；插件管理器在安装前也读
  这两个字段，不满足时报 `incompatible-version`；`manifestVersion: 1` 声明包元数据格式。
- 0.2.1-rc.2 下**无需改动代码**（已在桌面端 0.2.1-rc.2 实测）：`defineTool`、`ctx.tools.register`、
  `ctx.subprocess.spawn`、`handle.done`、`handle.collected.*.readFrom(0).text` 均未变化，
  `dsh_config_git_backup` 的 `backup` + `dryRun` 模式正常完成。

## [0.2.6] - 2026-09-30

**DSH 0.2.0 compatibility / DSH 0.2.0 兼容**

- Peer range moved to the 0.2.0 host line: `@deepseek-ai/dsh-tools` and `@deepseek-ai/dsh-subprocess`
  are now declared as `^0.2.0-rc.2` (previously `^0.1.5-rc.2`).
- devDependencies aligned with the same line, and `@deepseek-ai/cordis` pinned to `~4.0.4`
  (the range the 0.2.0 host itself requires).
- 适配 DSH 0.2.0：宿主自 0.2.0 起会拒绝装配 peer 不兼容的插件（启动时报 `skipping profile bundle`）。
  本次把 `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/dsh-subprocess` 的 peer 范围收敛到 `^0.2.0-rc.2`，
  devDependencies 同步到 0.2.0 线，`@deepseek-ai/cordis` 对齐 `~4.0.4`。
- No source changes were required: `defineTool`, `ctx.tools.register`, `ctx.subprocess.spawn`,
  `handle.done` and `handle.collected.*.readFrom(0).text` are unchanged in the 0.2.0 host.
- 代码无需改动：`defineTool`、`ctx.tools.register`、`ctx.subprocess.spawn`、`handle.done`、
  `handle.collected.*.readFrom(0).text` 等宿主契约在 0.2.0 中均未变化。
