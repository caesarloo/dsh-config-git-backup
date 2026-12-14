// 同步引擎（备份 / 还原的复制、排除、校验、快照）。
//
// 2026-12-14（B 档）从仓库根 sync.ps1 的语义搬到插件内：
//   - 复制：逐文件 copyFile（替代 robocopy /E），**不做 purge 删除**——某一侧临时
//     缺文件不会把另一侧清空（sync.ps1 的历史安全设计，沿用）。
//   - 排除：目录名黑名单（node_modules / __pycache__ / .git）与文件名 glob（*.bak-*）。
//   - 校验：复制后重新比较一次，源侧内容仍在目标侧缺失即报错（不静默成功）。
//   - 快照：restore 前把 live 复制到 <DSH_HOME>/vet/restore-snapshots/<时间戳>/，
//     只保留最近 10 份，并写 manifest.txt 记录本次将被覆盖/新增的项。
//   - 提交/推送不在本文件：由调用方决定走本机 commit-repo.ps1（带闸门）还是直接 git。

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { BackupManifest, ManifestEntry } from './manifest.js'

export interface DiffEntry {
  category: 'live-only' | 'repo-only' | 'differs'
  /** 仓库相对路径（posix 分隔符），如 `skills/foo/SKILL.md`。 */
  name: string
}

export interface EngineOptions {
  dshHome: string
  repoDir: string
  manifest: BackupManifest
  /** restore 快照根目录；缺省 <dshHome>/vet/restore-snapshots。 */
  snapshotDir?: string
  snapshotKeep?: number
}

export interface SyncResult {
  diffs: DiffEntry[]
  written: number
  snapshot?: string
}

interface WalkOptions {
  excludeDirs: Set<string>
  excludeFile: RegExp[]
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function walkOptions(manifest: BackupManifest): WalkOptions {
  return {
    excludeDirs: new Set(manifest.excludeDirs),
    excludeFile: manifest.excludeFilePatterns.map(globToRegExp),
  }
}

/** 列目录下全部文件（相对路径 → 绝对路径），跳过排除目录/文件。 */
async function walk(root: string, opts: WalkOptions): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  async function rec(dir: string): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (opts.excludeDirs.has(entry.name)) continue
        await rec(abs)
      } else if (entry.isFile()) {
        if (opts.excludeFile.some((re) => re.test(entry.name))) continue
        out.set(relative(root, abs).replace(/\\/g, '/'), abs)
      }
    }
  }
  await rec(root)
  return out
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function sha256(path: string): Promise<string> {
  const buf = await readFile(path)
  return createHash('sha256').update(buf).digest('hex')
}

async function sameFile(a: string, b: string): Promise<boolean> {
  return (await sha256(a)) === (await sha256(b))
}

async function copyOne(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
}

/** 比较单个条目。name 以仓库相对路径返回（file 条目即 entry.repo）。 */
async function compareEntry(entry: ManifestEntry, options: EngineOptions, opts: WalkOptions): Promise<DiffEntry[]> {
  const out: DiffEntry[] = []
  const liveAbs = join(options.dshHome, entry.live)
  const repoAbs = join(options.repoDir, entry.repo)

  if (entry.kind === 'file') {
    const liveOk = await isFile(liveAbs)
    const repoOk = await isFile(repoAbs)
    if (liveOk && repoOk) {
      if (!(await sameFile(liveAbs, repoAbs))) out.push({ category: 'differs', name: entry.repo })
    } else if (liveOk) {
      out.push({ category: 'live-only', name: entry.repo })
    } else if (repoOk) {
      out.push({ category: 'repo-only', name: entry.repo })
    }
    return out
  }

  const liveMap = await walk(liveAbs, opts)
  const repoMap = await walk(repoAbs, opts)
  for (const [rel, liveFile] of liveMap) {
    const name = `${entry.repo}/${rel}`
    const repoFile = repoMap.get(rel)
    if (repoFile === undefined) out.push({ category: 'live-only', name })
    else if (!(await sameFile(liveFile, repoFile))) out.push({ category: 'differs', name })
  }
  for (const rel of repoMap.keys()) {
    if (!liveMap.has(rel)) out.push({ category: 'repo-only', name: `${entry.repo}/${rel}` })
  }
  return out
}

/** 全量比较（只读，不落盘）。 */
export async function compare(options: EngineOptions): Promise<DiffEntry[]> {
  const opts = walkOptions(options.manifest)
  const all: DiffEntry[] = []
  for (const entry of options.manifest.entries) {
    all.push(...(await compareEntry(entry, options, opts)))
  }
  return all
}

/** 由 diff 的仓库相对路径反查它属于哪个条目，用于把「要写哪些文件」映射回两侧绝对路径。 */
function resolveTarget(entry: ManifestEntry, name: string, options: EngineOptions, direction: 'to-repo' | 'to-live'): [string, string] | null {
  let rel: string | null = null
  if (entry.kind === 'file') {
    if (name !== entry.repo) return null
    rel = ''
  } else {
    if (!name.startsWith(`${entry.repo}/`)) return null
    rel = name.slice(entry.repo.length + 1)
  }
  const liveAbs = rel === '' ? join(options.dshHome, entry.live) : join(options.dshHome, entry.live, rel)
  const repoAbs = rel === '' ? join(options.repoDir, entry.repo) : join(options.repoDir, entry.repo, rel)
  return direction === 'to-repo' ? [liveAbs, repoAbs] : [repoAbs, liveAbs]
}

async function copyDiff(
  options: EngineOptions,
  direction: 'to-repo' | 'to-live',
  only: Set<string>,
): Promise<number> {
  let copied = 0
  for (const entry of options.manifest.entries) {
    if (direction === 'to-live' && entry.backupOnly) continue
    for (const name of only) {
      const pair = resolveTarget(entry, name, options, direction)
      if (!pair) continue
      await copyOne(pair[0], pair[1])
      copied += 1
    }
  }
  return copied
}

/** backup：live → 仓库；不删除仓库里 live 已不存在的文件。 */
export async function backup(options: EngineOptions): Promise<SyncResult> {
  const diffs = await compare(options)
  const only = new Set(diffs.filter((d) => d.category !== 'repo-only').map((d) => d.name))
  const written = await copyDiff(options, 'to-repo', only)
  return { diffs, written }
}

/** restore：仓库 → live；不删除 live 独有文件。 */
export async function restore(options: EngineOptions): Promise<SyncResult> {
  const diffs = await compare(options)
  const only = new Set(diffs.filter((d) => d.category !== 'live-only').map((d) => d.name))
  const written = await copyDiff(options, 'to-live', only)
  return { diffs, written }
}

/** 复制后校验：源侧内容必须都已在目标侧一致；返回残留项。 */
export async function verify(options: EngineOptions, direction: 'to-repo' | 'to-live'): Promise<DiffEntry[]> {
  const diffs = await compare(options)
  return diffs.filter((d) => (direction === 'to-repo' ? d.category !== 'repo-only' : d.category !== 'live-only'))
}

/** 覆盖前快照（仅 restore）：返回快照目录；只保留最近 snapshotKeep 份。 */
export async function snapshot(options: EngineOptions, diffs: DiffEntry[]): Promise<string> {
  const keep = options.snapshotKeep ?? 10
  const stamp = formatStamp(new Date())
  const root = join(options.snapshotDir ?? join(options.dshHome, 'vet', 'restore-snapshots'), stamp)
  await mkdir(root, { recursive: true })

  const opts = walkOptions(options.manifest)
  for (const entry of options.manifest.entries) {
    if (entry.backupOnly) continue
    if (entry.kind === 'file') {
      if (await isFile(join(options.dshHome, entry.live))) {
        await copyOne(join(options.dshHome, entry.live), join(root, entry.repo))
      }
    } else {
      const files = await walk(join(options.dshHome, entry.live), opts)
      for (const [rel, abs] of files) {
        await copyOne(abs, join(root, entry.repo, rel))
      }
    }
  }

  const toWrite = diffs.filter((d) => d.category !== 'live-only')
  const keptLive = diffs.filter((d) => d.category === 'live-only')
  const lines = [
    'dsh config-git-backup restore snapshot',
    `time: ${new Date().toISOString()}`,
    `repo: ${options.repoDir}`,
    `dshHome: ${options.dshHome}`,
    '',
    `将被仓库版本覆盖/新增 (${toWrite.length}):`,
    ...toWrite.map((d) => `  ${d.category}  ${d.name}`),
    '',
    `live 独有、还原后保留不删 (${keptLive.length}):`,
    ...keptLive.map((d) => `  ${d.name}`),
  ]
  await writeFile(join(root, 'manifest.txt'), lines.join('\n'), 'utf8')
  await pruneSnapshots(options.snapshotDir ?? join(options.dshHome, 'vet', 'restore-snapshots'), keep)
  return root
}

async function pruneSnapshots(dir: string, keep: number): Promise<void> {
  let names
  try {
    names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse()
  } catch {
    return
  }
  for (const name of names.slice(keep)) {
    await rm(join(dir, name), { recursive: true, force: true })
  }
}

function formatStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}
