import { execFileSync } from 'node:child_process'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { BUILTIN_WORKFLOW_SKILLS } from '@/lib/batch-workflow/builtin-presets'
import {
  buildSkillPackageZipArchive,
  buildZipContentDisposition,
  computeCrc32,
  MAX_SKILL_ARCHIVE_UPLOAD_BYTES,
  MAX_SKILL_PACKAGE_FILE_BYTES,
  MAX_SKILL_PACKAGE_FILES,
  MAX_SKILL_PACKAGE_TOTAL_BYTES,
  parseSkillPackageFileEntries,
  parseSkillPackageZipArchive,
  UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX,
} from '@/lib/batch-workflow/skill-package-archive'
import {
  executeSkillPackageScript,
  isTrustedSkillScript,
} from '@/lib/batch-workflow/skill-script-runner'

interface RawZipSpecEntry {
  nameBytes: Buffer
  localNameBytes?: Buffer
  data: Buffer
  method?: number
  flags?: number
  crc32?: number
  declaredUncompressedSize?: number
  externalAttrs?: number
  extraBytes?: Buffer
}

/**
 * Low-level test helper to craft arbitrary valid or malicious ZIP structures
 * (forged uncompressedSize Zip-Bombs, UNIX symlinks, Zip-Slip paths, Info-ZIP 0x7075, etc.).
 */
function craftRawZip(entries: RawZipSpecEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const method = entry.method ?? 0
    const flags = entry.flags ?? 0x0800
    const extraBytes = entry.extraBytes ?? Buffer.alloc(0)
    const localName = entry.localNameBytes ?? entry.nameBytes
    const compPayload = method === 8 ? deflateRawSync(entry.data) : entry.data
    const crc = entry.crc32 ?? computeCrc32(entry.data)
    const uncompSize = entry.declaredUncompressedSize ?? entry.data.byteLength
    const externalAttrs = entry.externalAttrs ?? ((0o100644 << 16) >>> 0)

    const lfh = Buffer.alloc(30 + localName.byteLength + extraBytes.byteLength)
    lfh.writeUInt32LE(0x04034b50, 0)
    lfh.writeUInt16LE(20, 4)
    lfh.writeUInt16LE(flags, 6)
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt16LE(0, 10)
    lfh.writeUInt16LE(0x5c21, 12)
    lfh.writeUInt32LE(crc >>> 0, 14)
    lfh.writeUInt32LE(compPayload.byteLength, 18)
    lfh.writeUInt32LE(uncompSize >>> 0, 22)
    lfh.writeUInt16LE(localName.byteLength, 26)
    lfh.writeUInt16LE(extraBytes.byteLength, 28)
    localName.copy(lfh, 30)
    extraBytes.copy(lfh, 30 + localName.byteLength)

    localParts.push(lfh, compPayload)

    const cdfh = Buffer.alloc(46 + entry.nameBytes.byteLength + extraBytes.byteLength)
    cdfh.writeUInt32LE(0x02014b50, 0)
    cdfh.writeUInt16LE((3 << 8) | 20, 4)
    cdfh.writeUInt16LE(20, 6)
    cdfh.writeUInt16LE(flags, 8)
    cdfh.writeUInt16LE(method, 10)
    cdfh.writeUInt16LE(0, 12)
    cdfh.writeUInt16LE(0x5c21, 14)
    cdfh.writeUInt32LE(crc >>> 0, 16)
    cdfh.writeUInt32LE(compPayload.byteLength, 20)
    cdfh.writeUInt32LE(uncompSize >>> 0, 24)
    cdfh.writeUInt16LE(entry.nameBytes.byteLength, 28)
    cdfh.writeUInt16LE(extraBytes.byteLength, 30)
    cdfh.writeUInt16LE(0, 32)
    cdfh.writeUInt16LE(0, 34)
    cdfh.writeUInt16LE(0, 36)
    cdfh.writeUInt32LE(externalAttrs >>> 0, 38)
    cdfh.writeUInt32LE(offset, 42)
    entry.nameBytes.copy(cdfh, 46)
    extraBytes.copy(cdfh, 46 + entry.nameBytes.byteLength)

    centralParts.push(cdfh)
    offset += lfh.byteLength + compPayload.byteLength
  }

  const cdBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, cdBuf, eocd])
}

const VALID_SKILL_MD = [
  '---',
  'name: "爆款短剧分镜包"',
  'description: "15秒快切防穿帮分镜配方"',
  'slug: "sb-viral-custom"',
  'stage: "storyboard"',
  'track: "short_drama_commerce"',
  'version: 1',
  '---',
  '',
  '## 核心指令',
  '请先阅读 references/continuity.md，再输出 shots JSON。',
].join('\n')

describe('skill-package-archive: zero-dependency ZIP & folder import/export + security defenses', () => {
  it('round-trips every built-in S1-S4 skill package through both Store(0) and Deflate(8) ZIP archives losslessly', () => {
    for (const builtin of BUILTIN_WORKFLOW_SKILLS) {
      const pkg = builtin.skillPackage!
      for (const compression of ['store', 'deflate'] as const) {
        const zipBuf = buildSkillPackageZipArchive(pkg, { compression })
        expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50)

        const parsed = parseSkillPackageZipArchive(zipBuf, {
          archiveFileName: `${pkg.dirName}.zip`,
        })
        expect(parsed.skillPackage.dirName).toBe(pkg.dirName)
        expect(parsed.skillPackage.files).toEqual(pkg.files)
        expect(parsed.skillPackage.frontmatter.stage).toBe(builtin.stage)
        expect(parsed.skillPackage.frontmatter.slug).toBe(builtin.slug)
        expect(parsed.summary.fileCount).toBe(Object.keys(pkg.files).length)
        expect(parsed.summary.scriptPaths).toContain('scripts/helper.py')
        expect(parsed.summary.referencePaths.length).toBeGreaterThan(0)
        expect(parsed.summary.assetPaths.length).toBeGreaterThan(0)
        // Unmodified built-in scripts pass SHA-256 whitelist with zero untrusted warnings
        expect(
          parsed.summary.warnings.some((w) => w.includes('自定义可执行脚本')),
        ).toBe(false)
      }
    }
  })

  it('supports UTF-8 filenames (EFS bit 11 and Info-ZIP 0x7075 Unicode Path extra field) and flat archive dirName derivation', () => {
    // 1. Flat archive with Chinese .zip filename falls back to frontmatter.slug for dirName
    const flatZip = craftRawZip([
      {
        nameBytes: Buffer.from('SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
        method: 8,
      },
      {
        nameBytes: Buffer.from('references/六段式防穿帮规范.md', 'utf8'),
        data: Buffer.from('# 六段式规范\n保持人物朝向一致。\n', 'utf8'),
        method: 8,
      },
    ])

    const flatParsed = parseSkillPackageZipArchive(flatZip, {
      archiveFileName: '短剧分镜导出包.zip',
    })
    expect(flatParsed.skillPackage.dirName).toBe('sb-viral-custom')
    expect(flatParsed.summary.referencePaths).toEqual(['references/六段式防穿帮规范.md'])

    // 2. Flat archive with ASCII .zip filename uses archive basename
    const asciiNamed = parseSkillPackageZipArchive(flatZip, {
      archiveFileName: 'director-cut-pack.zip',
    })
    expect(asciiNamed.skillPackage.dirName).toBe('director-cut-pack')

    // 3. Info-ZIP 0x7075 Unicode Path Extra Field decoding
    const fallbackAsciiName = Buffer.from('my-skill/references/fallback.md', 'ascii')
    const realUnicodePath = Buffer.from('my-skill/references/镜头语言手册.md', 'utf8')
    const extra0x7075 = Buffer.alloc(4 + 5 + realUnicodePath.byteLength)
    extra0x7075.writeUInt16LE(0x7075, 0)
    extra0x7075.writeUInt16LE(5 + realUnicodePath.byteLength, 2)
    extra0x7075[4] = 1 // version
    extra0x7075.writeUInt32LE(computeCrc32(fallbackAsciiName), 5)
    realUnicodePath.copy(extra0x7075, 9)

    const unicodeExtraZip = craftRawZip([
      {
        nameBytes: Buffer.from('my-skill/SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
      },
      {
        nameBytes: fallbackAsciiName,
        data: Buffer.from('# 镜头语言\n推拉摇移跟。', 'utf8'),
        flags: 0,
        extraBytes: extra0x7075,
      },
    ])
    const parsedExtra = parseSkillPackageZipArchive(unicodeExtraZip)
    expect(parsedExtra.skillPackage.dirName).toBe('my-skill')
    expect(parsedExtra.skillPackage.files['references/镜头语言手册.md']).toContain('推拉摇移跟')
  })

  it('strips shared top-level folder and filters __MACOSX, .DS_Store, ._*, .git, __pycache__, *.pyc, node_modules, .pytest_cache with warnings', () => {
    const parsed = parseSkillPackageFileEntries([
      { relativePath: '__MACOSX/my-clean-skill/._SKILL.md', content: Buffer.from([0x00, 0x05, 0x16]) },
      { relativePath: 'my-clean-skill/.DS_Store', content: Buffer.from([0x00, 0x00, 0x01]) },
      { relativePath: 'my-clean-skill/scripts/._helper.py', content: Buffer.from([0x00, 0x05]) },
      { relativePath: 'my-clean-skill/.git/HEAD', content: 'ref: refs/heads/main\n' },
      { relativePath: 'my-clean-skill/scripts/__pycache__/helper.cpython-312.pyc', content: Buffer.from([0x42, 0x0d, 0x00]) },
      { relativePath: 'my-clean-skill/scripts/legacy.pyc', content: Buffer.from([0x00, 0x01]) },
      { relativePath: 'my-clean-skill/node_modules/pkg/index.js', content: 'module.exports = 1' },
      { relativePath: 'my-clean-skill/.pytest_cache/README.md', content: 'pytest cache' },
      { relativePath: 'my-clean-skill/SKILL.md', content: VALID_SKILL_MD },
      { relativePath: 'my-clean-skill/references/guide.md', content: '# Guide\n详细规则' },
      { relativePath: 'my-clean-skill/assets/schema.json', content: '{"type":"object"}' },
    ])

    expect(parsed.skillPackage.dirName).toBe('my-clean-skill')
    expect(Object.keys(parsed.skillPackage.files)).toEqual([
      'SKILL.md',
      'references/guide.md',
      'assets/schema.json',
    ])
    expect(parsed.summary.fileCount).toBe(3)
    expect(parsed.summary.warnings.some((w) => w.includes('自动过滤忽略 8 个'))).toBe(true)
  })

  it('blocks Zip-Slip path traversal, absolute paths, Windows drive paths, null bytes, header spoofing, and UNIX symlinks', () => {
    const dangerousPaths = [
      '../SKILL.md',
      'my-skill/../../etc/passwd',
      '/etc/passwd',
      '\\Windows\\win.ini',
      'C:\\Users\\admin\\SKILL.md',
      'my-skill\\..\\..\\secret.txt',
      'my-skill/SKILL.md\0.png',
      'my-skill/bad\x07ctrl.md',
    ]

    for (const badPath of dangerousPaths) {
      expect(() =>
        parseSkillPackageFileEntries([
          { relativePath: 'my-skill/SKILL.md', content: VALID_SKILL_MD },
          { relativePath: badPath, content: 'payload' },
        ]),
      ).toThrow(/安全拦截|上级|不合法/)

      const badZip = craftRawZip([
        { nameBytes: Buffer.from('my-skill/SKILL.md', 'utf8'), data: Buffer.from(VALID_SKILL_MD, 'utf8') },
        { nameBytes: Buffer.from(badPath, 'utf8'), data: Buffer.from('payload', 'utf8') },
      ])
      expect(() => parseSkillPackageZipArchive(badZip)).toThrow(/安全拦截|上级|不合法/)
    }

    // Reject UNIX symlink entry (S_IFLNK = 0o120000)
    const symlinkZip = craftRawZip([
      {
        nameBytes: Buffer.from('my-skill/SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
      },
      {
        nameBytes: Buffer.from('my-skill/references/secret-link.md', 'utf8'),
        data: Buffer.from('/etc/passwd', 'utf8'),
        externalAttrs: ((0o120777 << 16) >>> 0),
      },
    ])
    expect(() => parseSkillPackageZipArchive(symlinkZip)).toThrow(/符号链接|symlink/i)

    // Reject Local File Header vs Central Directory filename mismatch
    const mismatchedHeaderZip = craftRawZip([
      {
        nameBytes: Buffer.from('my-skill/SKILL.md', 'utf8'),
        localNameBytes: Buffer.from('my-skill/../../pwn.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
      },
    ])
    expect(() => parseSkillPackageZipArchive(mismatchedHeaderZip)).toThrow(/本地文件头与中央目录文件名不一致/)
  })

  it('defeats Zip-Bombs via streaming chunk limits even when ZIP header lies about uncompressedSize, and enforces archive/file/total/count limits', () => {
    // 1. Oversized > 2MB archive rejected immediately
    const oversizedArchive = Buffer.alloc(MAX_SKILL_ARCHIVE_UPLOAD_BYTES + 16, 0x41)
    expect(() => parseSkillPackageZipArchive(oversizedArchive)).toThrow(/超过 2MB 上限/)

    // 2. Classic Deflate Zip-Bomb with FORGED tiny uncompressedSize=32 in header:
    //    600KB of repeated 'A' compresses to < 1KB in Deflate, exceeding MAX_SKILL_PACKAGE_FILE_BYTES (360KB).
    const bombPayload = Buffer.alloc(MAX_SKILL_PACKAGE_FILE_BYTES + 64 * 1024, 0x41)
    const forgedBombZip = craftRawZip([
      {
        nameBytes: Buffer.from('bomb-skill/SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
        method: 8,
      },
      {
        nameBytes: Buffer.from('bomb-skill/references/bomb.md', 'utf8'),
        data: bombPayload,
        method: 8,
        // Deliberately lie in Central Directory & Local File Header!
        declaredUncompressedSize: 32,
      },
    ])
    expect(forgedBombZip.byteLength).toBeLessThan(8_192)
    expect(() => parseSkillPackageZipArchive(forgedBombZip)).toThrow(/超过单文件上限|Zip-Bomb/)

    // 3. Multi-file cumulative Zip-Bomb exceeding MAX_SKILL_PACKAGE_TOTAL_BYTES (1.5MB)
    //    where each individual file (320KB) is under MAX_SKILL_PACKAGE_FILE_BYTES (360KB),
    //    and the 5th overflowing entry also lies about uncompressedSize=16 in its header!
    const chunk320k = Buffer.alloc(320 * 1024, 0x42)
    const multiBombZip = craftRawZip([
      {
        nameBytes: Buffer.from('multi-bomb/SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
        method: 8,
      },
      ...Array.from({ length: 6 }, (_, idx) => ({
        nameBytes: Buffer.from(`multi-bomb/references/part-${idx + 1}.md`, 'utf8'),
        data: chunk320k,
        method: 8,
        ...(idx >= 4 ? { declaredUncompressedSize: 16 } : {}),
      })),
    ])
    expect(multiBombZip.byteLength).toBeLessThan(16_384)
    expect(6 * chunk320k.byteLength).toBeGreaterThan(MAX_SKILL_PACKAGE_TOTAL_BYTES)
    expect(() => parseSkillPackageZipArchive(multiBombZip)).toThrow(/解压后总字节数超过安全上限|Zip-Bomb/)

    // 3b. Forged declaredUncompressedSize mismatch on an under-budget entry is also caught
    const forgedSizeMismatchZip = craftRawZip([
      {
        nameBytes: Buffer.from('forged/SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
        method: 8,
        declaredUncompressedSize: 16,
      },
    ])
    expect(() => parseSkillPackageZipArchive(forgedSizeMismatchZip)).toThrow(/实际解压字节数.*与头部声明.*不一致/)

    // 4. File count limit (> MAX_SKILL_PACKAGE_FILES = 80)
    const tooManyEntries = [
      { relativePath: 'many/SKILL.md', content: VALID_SKILL_MD },
      ...Array.from({ length: MAX_SKILL_PACKAGE_FILES }, (_, idx) => ({
        relativePath: `many/references/doc-${idx + 1}.md`,
        content: `# Doc ${idx + 1}`,
      })),
    ]
    expect(() => parseSkillPackageFileEntries(tooManyEntries)).toThrow(/文件总数超过上限/)

    // 5. Corrupted CRC32 rejected
    const badCrcZip = craftRawZip([
      {
        nameBytes: Buffer.from('SKILL.md', 'utf8'),
        data: Buffer.from(VALID_SKILL_MD, 'utf8'),
        crc32: 0xdeadbeef,
      },
    ])
    expect(() => parseSkillPackageZipArchive(badCrcZip)).toThrow(/CRC32 校验失败/)
  })

  it('rejects binary files (null bytes) and invalid UTF-8 byte sequences with exact file path & Chinese reason, and requires valid SKILL.md', () => {
    // PNG header contains \0 and non-UTF8 bytes
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
    expect(() =>
      parseSkillPackageFileEntries([
        { relativePath: 'my-skill/SKILL.md', content: VALID_SKILL_MD },
        { relativePath: 'my-skill/assets/cover.png', content: pngHeader },
      ]),
    ).toThrow(/assets\/cover\.png.*空字节|二进制/)

    // Non-UTF-8 GBK/invalid bytes without null byte
    const invalidUtf8 = Buffer.from([0xc3, 0x28, 0xfe, 0xff])
    expect(() =>
      parseSkillPackageFileEntries([
        { relativePath: 'my-skill/SKILL.md', content: VALID_SKILL_MD },
        { relativePath: 'my-skill/references/gbk-doc.txt', content: invalidUtf8 },
      ]),
    ).toThrow(/references\/gbk-doc\.txt.*UTF-8/)

    // Missing SKILL.md
    expect(() =>
      parseSkillPackageFileEntries([
        { relativePath: 'my-skill/references/only-ref.md', content: '# 缺少主文件' },
      ]),
    ).toThrow(/缺少必需的根目录 SKILL\.md/)

    // SKILL.md with YAML frontmatter only and empty instruction body
    expect(() =>
      parseSkillPackageFileEntries([
        {
          relativePath: 'my-skill/SKILL.md',
          content: '---\nname: Empty\nstage: storyboard\n---\n   \n',
        },
      ]),
    ).toThrow(/SKILL\.md 缺少正文指令内容/)
  })

  it('emits explicit warning for untrusted custom scripts/* and never bypasses isTrustedSkillScript sandbox gate', async () => {
    const customPy = 'import json\nprint(json.dumps({"ok": True, "custom": 1}))\n'
    expect(isTrustedSkillScript(customPy)).toBe(false)

    const parsed = parseSkillPackageFileEntries([
      { relativePath: 'custom-script-skill/SKILL.md', content: VALID_SKILL_MD },
      { relativePath: 'custom-script-skill/scripts/custom_validator.py', content: customPy },
    ])

    expect(parsed.summary.scriptPaths).toEqual(['scripts/custom_validator.py'])
    expect(
      parsed.summary.warnings.some((w) => w.includes(UNTRUSTED_CUSTOM_SCRIPT_WARNING_PREFIX)),
    ).toBe(true)

    const execBlocked = await executeSkillPackageScript({
      pkg: parsed.skillPackage,
      scriptPath: 'scripts/custom_validator.py',
      allowUntrustedCustomScripts: false,
    })
    expect(execBlocked.ok).toBe(false)
    expect(execBlocked.engine).toBe('blocked')
  })

  it('encodes RFC 5987 Content-Disposition headers safely', () => {
    const header = buildZipContentDisposition('my-skill', 'fallback-slug', '短剧带货Skill(v2)')
    expect(header).toContain('attachment; filename="my-skill.zip";')
    expect(header).toContain("filename*=UTF-8''")
    expect(header).not.toContain('(')
    expect(header).not.toContain(')')
    expect(decodeURIComponent(header.split("filename*=UTF-8''")[1]!)).toBe('短剧带货Skill(v2).zip')
  })

  it('interoperates cleanly with Python standard library zipfile (both directions)', () => {
    const exportedBuf = buildSkillPackageZipArchive(BUILTIN_WORKFLOW_SKILLS[0]!.skillPackage!)
    const pyVerifyScript = [
      'import io, json, sys, zipfile',
      'raw = sys.stdin.buffer.read()',
      'with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:',
      '    bad = zf.testzip()',
      '    assert bad is None, f"CRC mismatch on {bad}"',
      '    names = zf.namelist()',
      'out_buf = io.BytesIO()',
      'with zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:',
      '    zf.writestr("py-built-skill/SKILL.md", "---\\nname: Python Built\\nstage: storyboard\\n---\\n\\n从 Python zipfile 构建的技能包。")',
      '    zf.writestr("py-built-skill/references/中文参考.md", "# 细则\\n兼容标准第三方打包器。")',
      '    zf.writestr("__MACOSX/py-built-skill/._SKILL.md", b"\\x00\\x05\\x16")',
      'sys.stdout.write(json.dumps({"names": names, "zipHex": out_buf.getvalue().hex()}))',
    ].join('\n')

    const stdout = execFileSync('python3', ['-c', pyVerifyScript], {
      input: exportedBuf,
      encoding: 'utf8',
    })
    const pyOut = JSON.parse(stdout) as { names: string[]; zipHex: string }
    expect(pyOut.names).toContain('sa-commerce-viral-deconstruct/SKILL.md')
    expect(pyOut.names).toContain('sa-commerce-viral-deconstruct/scripts/helper.py')

    const pyCreatedZip = Buffer.from(pyOut.zipHex, 'hex')
    const parsedFromPy = parseSkillPackageZipArchive(pyCreatedZip)
    expect(parsedFromPy.skillPackage.dirName).toBe('py-built-skill')
    expect(parsedFromPy.skillPackage.frontmatter.stage).toBe('storyboard')
    expect(parsedFromPy.skillPackage.files['references/中文参考.md']).toContain('兼容标准第三方打包器')
    expect(parsedFromPy.summary.warnings.some((w) => w.includes('__MACOSX'))).toBe(true)
  })
})
