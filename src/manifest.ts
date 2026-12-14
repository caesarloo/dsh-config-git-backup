// 备份清单（manifest）—— 决定「哪些 live 文件进仓库、哪些仓库文件回写 live」。
//
// 设计取舍（2026-12-14，B 档）：
//   - 引擎进插件，**清单外置**：机器/组织专属的同步面（例如某台机关掉了 web 形态、
//     或临时排除某个目录）不应写进公开 npm 包，放本地扩展技能的 JSON 数据文件，
//     由 config.manifestPath / DSH_CONFIG_GIT_BACKUP_MANIFEST 指定。
//   - 未指定清单时使用本文件内置的默认清单：只依赖活动 profile 名，换一台机器照样成立。
//   - 清单是**主流程输入**而非只读判据：写错会把不该同步的东西同步进 git（2026-09-13
//     口令进历史那次事故的形态），所以加载时 fail-closed 校验——绝对路径、`..`、`~`、
//     盘符、`cordis.patch.yml`、凭据文件名特征一律拒绝。
//
// 约定：live / repo 都是**相对路径**；live 相对 DSH_HOME，repo 相对备份仓根。
// 占位符 `${profile}` 在加载时替换为活动 profile 名。

import { readFile } from 'node:fs/promises'
import { isAbsolute, normalize } from 'node:path'

export interface ManifestEntry {
  /** live 侧相对路径（相对 DSH_HOME）。 */
  live: string
  /** 仓库侧相对路径（相对备份仓根）。 */
  repo: string
  /** file = 单文件；dir = 目录（整体同步，不 purge）。 */
  kind: 'file' | 'dir'
  /** 可选条目：live 侧不存在时跳过（不报「源不存在」噪音）。 */
  optional?: boolean
  /** 只上行：restore 不回写（表达「只该进仓库」的条目）。 */
  backupOnly?: boolean
}

export interface BackupManifest {
  version: 1
  entries: ManifestEntry[]
  /** 目录名黑名单（任意层级的同名目录整棵跳过）。 */
  excludeDirs: string[]
  /** 文件名 glob（仅支持 `*` 前缀/后缀形态，够排除 *.bak-*）。 */
  excludeFilePatterns: string[]
  /** 仓库自有资产：只提交、不参与 live 同步（inventory/audit 等）。 */
  repoOwnedAssets: string[]
}

/** 内置默认清单：与 sync.ps1 的 $items 同步面等价（2026-12-14 时点）。 */
export function defaultManifest(profile: string): BackupManifest {
  const p = `profiles/${profile}`
  return {
    version: 1,
    entries: [
      { live: 'AGENTS.md', repo: 'AGENTS.md', kind: 'file' },
      { live: `${p}/package.json`, repo: `${p}/package.json`, kind: 'file' },
      { live: `${p}/pnpm-lock.yaml`, repo: `${p}/pnpm-lock.yaml`, kind: 'file' },
      { live: `${p}/pnpm-workspace.yaml`, repo: `${p}/pnpm-workspace.yaml`, kind: 'file' },
      { live: `${p}/compatibility.json`, repo: `${p}/compatibility.json`, kind: 'file', optional: true },
      { live: 'skills', repo: 'skills', kind: 'dir' },
    ],
    excludeDirs: ['node_modules', '__pycache__', '.git'],
    excludeFilePatterns: ['*.bak-*'],
    repoOwnedAssets: ['inventory.json', 'audit.json', 'archived-skills.json'],
  }
}

const CREDENTIAL_NAME =
  /(\.credentials|\.env($|\.)|secret|token|password|passwd|id_rsa|id_ed25519|\.pem$|\.pfx$|\.key$)/i

/** 单条路径校验；返回错误描述，合法返回 null。 */
function checkPath(label: string, value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return `${label} 必须是非空字符串`
  const raw = value.trim()
  if (/[`$]/.test(raw)) return `${label} 不允许含 shell 变量符: ${raw}`
  if (isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw) || /^\\\\/.test(raw)) return `${label} 必须是相对路径（不允许盘符/UNC）: ${raw}`
  if (raw.startsWith('~')) return `${label} 不允许以 ~ 开头: ${raw}`
  const norm = normalize(raw).replace(/\\/g, '/')
  if (norm.split('/').includes('..')) return `${label} 不允许含 ..: ${raw}`
  if (norm.startsWith('/')) return `${label} 不允许以 / 开头: ${raw}`
  if (/(^|\/)cordis\.patch\.yml$/i.test(norm)) return `${label} 不得同步 cordis.patch.yml（含本机绝对路径与凭据）: ${raw}`
  if (CREDENTIAL_NAME.test(norm)) return `${label} 命中凭据文件名特征（禁止进同步面）: ${raw}`
  return null
}

function asStringArray(value: unknown, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`备份清单 ${label} 必须是字符串数组`)
  return value.map((v) => {
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`备份清单 ${label} 含非法项`)
    if (/[\\/]|\.\./.test(v)) throw new Error(`备份清单 ${label} 只接受目录名/文件名，不接受路径: ${v}`)
    return v.trim()
  })
}

/** 校验并归一化清单；任何不合规都抛出（fail-closed，绝不「尽力同步」）。 */
export function validateManifest(input: unknown, profile: string): BackupManifest {
  if (input === null || typeof input !== 'object') throw new Error('备份清单必须是 JSON 对象')
  const raw = input as Record<string, unknown>
  if (raw.version !== 1) throw new Error(`备份清单 version 必须为 1，收到 ${String(raw.version)}`)
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) throw new Error('备份清单 entries 必须是非空数组')

  const entries: ManifestEntry[] = []
  const seen = new Set<string>()
  for (const [index, item] of raw.entries.entries()) {
    if (item === null || typeof item !== 'object') throw new Error(`备份清单 entries[${index}] 非法`)
    const e = item as Record<string, unknown>
    const kind = e.kind === 'dir' ? 'dir' : e.kind === 'file' ? 'file' : null
    if (!kind) throw new Error(`备份清单 entries[${index}].kind 必须是 "file" 或 "dir"`)
    const live = typeof e.live === 'string' ? e.live.replace(/\$\{profile\}/g, profile) : e.live
    const repo = typeof e.repo === 'string' ? e.repo.replace(/\$\{profile\}/g, profile) : e.repo
    const liveErr = checkPath(`entries[${index}].live`, live)
    if (liveErr) throw new Error(`备份清单 ${liveErr}`)
    const repoErr = checkPath(`entries[${index}].repo`, repo)
    if (repoErr) throw new Error(`备份清单 ${repoErr}`)
    const key = `${kind}:${String(live)}->${String(repo)}`
    if (seen.has(key)) throw new Error(`备份清单存在重复条目: ${key}`)
    seen.add(key)
    entries.push({
      live: String(live),
      repo: String(repo),
      kind,
      optional: e.optional === true,
      backupOnly: e.backupOnly === true,
    })
  }

  return {
    version: 1,
    entries,
    excludeDirs: asStringArray(raw.excludeDirs, 'excludeDirs'),
    excludeFilePatterns: asStringArray(raw.excludeFilePatterns, 'excludeFilePatterns'),
    repoOwnedAssets: asStringArray(raw.repoOwnedAssets, 'repoOwnedAssets'),
  }
}

/**
 * 读取清单：path 为空/不存在 → 内置默认清单；文件存在则解析并校验。
 * 显式给了路径却读不到/解析失败 → 抛错（不静默回落到默认清单，避免"以为在用外置清单"）。
 */
export async function loadManifest(
  path: string | undefined,
  profile: string,
): Promise<{ manifest: BackupManifest; source: string }> {
  if (!path) return { manifest: defaultManifest(profile), source: 'builtin-default' }
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new Error(`备份清单文件不存在: ${path}`)
    throw new Error(`备份清单读取失败: ${path} (${String(error)})`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`备份清单不是合法 JSON: ${path} (${String(error)})`)
  }
  return { manifest: validateManifest(parsed, profile), source: path }
}
