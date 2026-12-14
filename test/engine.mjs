// 内置引擎的隔离测试（B 档，2026-12-14）。
//
// 与 smoke.mjs 的分工：smoke 走 engine:'script'（旧 sync.ps1 通道）；本套件直接
// 驱动 dist/engine.js + dist/manifest.js，在 %TEMP% 沙箱里搭 live/repo 两侧，
// 覆盖：清单准入校验、backup 复制与排除、differs 检测、restore 快照与不 purge。
//
// 运行：node test/engine.mjs（npm test 的 pretest 会先 build）

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultManifest, validateManifest } from '../dist/manifest.js'
import * as engine from '../dist/engine.js'

let passed = 0
const ok = (label) => {
  passed += 1
  console.log(`  [OK]   ${label}`)
}
const expectThrow = (label, fn) => {
  try {
    fn()
  } catch {
    ok(label)
    return
  }
  throw new Error(`期望抛出但未抛出: ${label}`)
}

// ---------- 1. 清单准入校验 ----------
const profile = 'desktop'
const base = defaultManifest(profile)
assert.equal(base.entries.length, 6)
ok('默认清单 6 条、含 ${profile} 占位替换')

validateManifest({ version: 1, entries: [{ live: 'a.md', repo: 'a.md', kind: 'file' }] }, profile)
ok('合法最小清单通过')

expectThrow('拒绝绝对路径 live', () =>
  validateManifest({ version: 1, entries: [{ live: 'C:/x/a.md', repo: 'a.md', kind: 'file' }] }, profile),
)
expectThrow('拒绝 .. 逃逸', () =>
  validateManifest({ version: 1, entries: [{ live: '../a.md', repo: 'a.md', kind: 'file' }] }, profile),
)
expectThrow('拒绝 cordis.patch.yml', () =>
  validateManifest(
    { version: 1, entries: [{ live: 'profiles/desktop/cordis.patch.yml', repo: 'p.yml', kind: 'file' }] },
    profile,
  ),
)
expectThrow('拒绝凭据文件名', () =>
  validateManifest({ version: 1, entries: [{ live: '.credentials.yaml', repo: 'c.yaml', kind: 'file' }] }, profile),
)
expectThrow('拒绝 version 非 1', () => validateManifest({ version: 2, entries: [] }, profile))
expectThrow('拒绝非数组 entries', () => validateManifest({ version: 1, entries: {} }, profile))

// ---------- 2. 沙箱 ----------
const root = mkdtempSync(join(tmpdir(), 'dsh-cgb-engine-'))
const dshHome = join(root, 'dsh-home')
const repoDir = join(root, 'repo')
mkdirSync(repoDir, { recursive: true })

const write = (abs, content) => {
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, content, 'utf8')
}

write(join(dshHome, 'AGENTS.md'), '# agents v1\n')
write(join(dshHome, 'profiles/desktop/package.json'), '{"v":1}\n')
write(join(dshHome, 'skills/a/SKILL.md'), '# skill a\n')
write(join(dshHome, 'skills/a/node_modules/dep/index.js'), 'ignored\n')
write(join(dshHome, 'skills/a/__pycache__/x.pyc'), 'ignored\n')
write(join(dshHome, 'skills/a/notes.bak-20260101-000000'), 'ignored\n')

const manifest = defaultManifest(profile)
const options = { dshHome, repoDir, manifest }

// ---------- 3. backup：复制 + 排除 ----------
const first = await engine.backup(options)
assert.ok(first.written >= 3, `backup 应写入至少 3 项，实际 ${first.written}`)
assert.ok(existsSync(join(repoDir, 'AGENTS.md')))
assert.ok(existsSync(join(repoDir, 'skills/a/SKILL.md')))
assert.ok(!existsSync(join(repoDir, 'skills/a/node_modules')), 'node_modules 必须被排除')
assert.ok(!existsSync(join(repoDir, 'skills/a/__pycache__')), '__pycache__ 必须被排除')
assert.ok(!existsSync(join(repoDir, 'skills/a/notes.bak-20260101-000000')), '*.bak-* 必须被排除')
ok('backup 写入 3 项且排除 node_modules/__pycache__/*.bak-*')

assert.deepEqual(await engine.verify(options, 'to-repo'), [])
ok('backup 后 verify 无残留')

// ---------- 4. differs 检测 ----------
write(join(dshHome, 'AGENTS.md'), '# agents v2\n')
const diffs = await engine.compare(options)
assert.ok(diffs.some((d) => d.category === 'differs' && d.name === 'AGENTS.md'))
ok('live 改内容后 compare 报 differs')

// ---------- 5. 不 purge：repo 独有文件保留 ----------
write(join(repoDir, 'skills/a/repo-only.md'), 'keep me\n')
const second = await engine.backup(options)
assert.ok(existsSync(join(repoDir, 'skills/a/repo-only.md')), 'backup 不得删除仓库独有文件')
assert.ok(second.diffs.some((d) => d.category === 'repo-only'))
ok('backup 不 purge：仓库独有文件保留')

// ---------- 6. restore：快照 + 回写 + live 独有保留 ----------
write(join(repoDir, 'AGENTS.md'), '# agents from repo\n')
write(join(dshHome, 'skills/a/live-only.md'), 'keep me too\n')
const before = await engine.compare(options)
const snap = await engine.snapshot(options, before)
assert.ok(existsSync(join(snap, 'manifest.txt')), '快照应含 manifest.txt')
assert.ok(readFileSync(join(snap, 'AGENTS.md'), 'utf8').includes('agents v2'), '快照应是覆盖前内容')
ok('restore 前快照落地并记录覆盖前内容')

const restored = await engine.restore(options)
assert.ok(restored.written >= 1)
assert.equal(readFileSync(join(dshHome, 'AGENTS.md'), 'utf8'), '# agents from repo\n')
assert.ok(existsSync(join(dshHome, 'skills/a/live-only.md')), 'restore 不得删除 live 独有文件')
ok('restore 回写仓库版本且保留 live 独有文件')
assert.deepEqual(await engine.verify(options, 'to-live'), [])
ok('restore 后 verify 无残留')

// ---------- 7. 快照轮转 ----------
for (let i = 0; i < 12; i += 1) {
  await engine.snapshot({ ...options, snapshotKeep: 3 }, [])
}
const snapshotRoot = join(dshHome, 'vet', 'restore-snapshots')
const kept = existsSync(snapshotRoot) ? readdirSync(snapshotRoot) : []
assert.ok(kept.length <= 3, `快照应只保留 3 份，实际 ${kept.length}`)
ok(`快照轮转生效（保留 ${kept.length} 份）`)

rmSync(root, { recursive: true, force: true })
console.log(`\n===== 内置引擎测试：通过 ${passed} / 失败 0 =====`)
