// restore 之后的自动技能审核（2026-12-14，C 档前置）。
//
// 为什么要有：`sync.ps1` 的 restore 收尾会调一次技能审核引擎（技能根下的
// `skill-audit/scripts/audit-skills.ps1`，找不到再回落插件包内副本）。restore 等于
// 把全部技能改了一遍，这次体检是「还原后立刻知道有没有坏」的唯一挂点。内置引擎
// 要接管 restore，就必须把这块补上，否则退役 sync.ps1 会静默丢掉它。
//
// 口径沿用 sync.ps1：**审核结果不改变 restore 的成败**——restore 已完成，fail 项
// 是后续修复项，不是把一次成功的还原记成失败。

import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'

const RAW_OUTPUT_MAX_BYTES = 2 * 1024 * 1024
const STDERR_MAX_BYTES = 256 * 1024
const GRACE_MS = 3000
const TIMEOUT_MS = 300000

export interface PostRestoreAuditOptions {
  ctx: Context
  signal: AbortSignal
  dshHome: string
  powershell: string
  /** 显式指定审核脚本；缺省按技能根 → 各 profile 插件包两处查找。 */
  auditScript?: string
}

interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** 查找审核引擎：技能根优先，其次各 profile 的插件包内副本（与 sync.ps1 同序）。 */
export async function findAuditScript(dshHome: string, explicit?: string): Promise<string | null> {
  if (explicit) return (await isFile(explicit)) ? explicit : null

  const inSkills = join(dshHome, 'skills', 'skill-audit', 'scripts', 'audit-skills.ps1')
  if (await isFile(inSkills)) return inSkills

  const profilesDir = join(dshHome, 'profiles')
  let profiles: string[] = []
  try {
    profiles = (await readdir(profilesDir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return null
  }
  for (const profile of profiles) {
    const inPlugin = join(
      profilesDir,
      profile,
      'node_modules',
      '@caesarloo',
      'dsh-skill-audit',
      'skill',
      'scripts',
      'audit-skills.ps1',
    )
    if (await isFile(inPlugin)) return inPlugin
  }
  return null
}

function spawnRun(
  options: PostRestoreAuditOptions,
  argv: string[],
): Promise<RunResult> {
  const { ctx, signal } = options
  let handle
  try {
    handle = ctx.subprocess.spawn({
      argv,
      cwd: options.dshHome,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: RAW_OUTPUT_MAX_BYTES },
        stderr: { maxBytes: STDERR_MAX_BYTES },
      },
      graceMs: GRACE_MS,
      signal,
    })
  } catch (error) {
    return Promise.reject(new Error(`审核脚本启动失败: ${String(error)}`))
  }
  return handle.done.then((outcome) => {
    if (outcome.signal !== null || outcome.exitCode === null) {
      throw new Error(`审核脚本被信号终止: ${outcome.signal ?? '(unknown)'}`)
    }
    return {
      exitCode: outcome.exitCode,
      stdout: handle.collected.stdout?.readFrom(0).text ?? '',
      stderr: handle.collected.stderr?.readFrom(0).text ?? '',
    }
  })
}

function tail(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  return `…(截断)…\n${trimmed.slice(-max)}`
}

/**
 * restore 后跑一次审核，返回可直接写进工具输出的日志行。
 * 任何失败都只记日志、不抛错（与 sync.ps1 的挂点一致）。
 */
export async function runPostRestoreAudit(options: PostRestoreAuditOptions): Promise<string> {
  let script: string | null
  try {
    script = await findAuditScript(options.dshHome, options.auditScript)
  } catch (error) {
    return `[audit] 查找审核引擎失败（不影响 restore）：${String(error)}`
  }
  if (!script) {
    return '[audit] 未找到审核引擎（技能根与插件包都没有）→ 跳过 restore 后的技能审核'
  }

  const argv = [options.powershell, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]
  try {
    const result = await spawnRun({ ...options, signal: options.signal }, argv)
    const detail = [tail(result.stdout, 4000), tail(result.stderr, 1000)]
      .filter((part) => part.length > 0)
      .join('\n')
    if (result.exitCode !== 0) {
      return `[audit] 存在 fail 项（exit ${result.exitCode}）；restore 已完成，请按输出修复后重新 backup。\n${detail}`
    }
    return `[audit] 通过（exit 0）\n${detail}`
  } catch (error) {
    return `[audit] 审核调用失败（不影响 restore）：${String(error)}`
  }
}
