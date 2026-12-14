// restore 后自动审核挂点的隔离测试（C 档前置，2026-12-14）。
//
// 覆盖：找不到审核引擎时跳过、技能根下的脚本被调用、fail 项只记日志不抛错、
// 显式 auditScript 优先。ctx.subprocess 用 node:child_process 实现（与宿主同形）。
//
// 运行：node test/audit.mjs（npm test 的 pretest 会先 build）

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findAuditScript, runPostRestoreAudit } from '../dist/audit.js'

let passed = 0
const ok = (label) => {
  passed += 1
  console.log(`  [OK]   ${label}`)
}

const PS = process.platform === 'win32' ? 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' : 'pwsh'

function fakeCtx() {
  return {
    subprocess: {
      spawn({ argv, cwd }) {
        const child = spawn(argv[0], argv.slice(1), { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
        const out = []
        const err = []
        child.stdout.on('data', (d) => out.push(d))
        child.stderr.on('data', (d) => err.push(d))
        const done = new Promise((resolve) => {
          child.on('close', (code, sig) => resolve({ exitCode: code, signal: sig }))
        })
        return {
          done,
          collected: {
            stdout: { readFrom: () => ({ text: Buffer.concat(out).toString('utf8') }) },
            stderr: { readFrom: () => ({ text: Buffer.concat(err).toString('utf8') }) },
          },
        }
      },
    },
  }
}

const root = mkdtempSync(join(tmpdir(), 'dsh-cgb-audit-'))
const dshHome = join(root, 'dsh-home')
mkdirSync(dshHome, { recursive: true })
const ctx = fakeCtx()
const base = { ctx, signal: new AbortController().signal, dshHome, powershell: PS }

// 1) 没有审核引擎 → 跳过
assert.equal(await findAuditScript(dshHome), null)
const skipped = await runPostRestoreAudit(base)
assert.match(skipped, /未找到审核引擎/)
ok('无审核引擎时明确跳过')

// 2) 技能根下的脚本被调用（exit 0）
const scriptDir = join(dshHome, 'skills', 'skill-audit', 'scripts')
mkdirSync(scriptDir, { recursive: true })
const okScript = join(scriptDir, 'audit-skills.ps1')
writeFileSync(okScript, 'Write-Output "audit-ok"; exit 0\n', 'utf8')
assert.equal(await findAuditScript(dshHome), okScript)
const passRun = await runPostRestoreAudit(base)
assert.match(passRun, /\[audit\] 通过/, passRun)
ok('技能根下的审核脚本被调用且报告通过')

// 3) fail 项只记日志、不抛错
writeFileSync(okScript, 'Write-Output "audit-failed"; exit 1\n', 'utf8')
const failRun = await runPostRestoreAudit(base)
assert.match(failRun, /存在 fail 项/)
assert.match(failRun, /restore 已完成/)
ok('fail 项不改变 restore 成败')

// 4) 显式 auditScript 优先于默认查找
const explicit = join(root, 'custom-audit.ps1')
writeFileSync(explicit, 'Write-Output "custom-ok"; exit 0\n', 'utf8')
assert.equal(await findAuditScript(dshHome, explicit), explicit)
assert.equal(await findAuditScript(dshHome, join(root, 'missing.ps1')), null)
ok('显式 auditScript 优先、缺失时返回 null')

rmSync(root, { recursive: true, force: true })
console.log(`\n===== 审核挂点测试：通过 ${passed} / 失败 0 =====`)
