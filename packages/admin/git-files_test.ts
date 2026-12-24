import * as fs from '@yaks/file/io'
import type { Run } from '@yaks/git/land'
import { assertRejects } from '@std/assert'
import { equal, test } from '@yaks/testing'
import {
  carrying,
  checkMain,
  commitCarried,
  fileHistory,
  filesAt,
  objects,
  releaseMessage,
  saveCarried,
  workingSource,
} from './git-files.ts'
import { fileOf, shaOf } from './push.ts'

let encode = (text: string) => new TextEncoder().encode(text)

test('a catch-up note preserves the relevant Git commit bodies', async () => {
  let message = await releaseMessage(
    (args) => {
      equal(args, [
        '--literal-pathspecs',
        'log',
        '--format=%B%x00',
        '--reverse',
        'previous..head',
        '--',
        'apps/demo',
        'shared/file.txt',
      ])
      return Promise.resolve(
        'Add a calendar\n\nShow all services.\n\0\nFix its mobile layout\n\0',
      )
    },
    'head',
    ['apps/demo', 'shared/file.txt'],
    'previous',
  )
  equal(
    message,
    'Add a calendar\n\nShow all services.\n\nFix its mobile layout',
  )
})

test('Git batch lengths preserve binary bytes and missing paths', () => {
  let reply = encode(
    'a blob 3\0a\0\n\0head:path with\na newline missing\0b tree 0\0\0c blob 0\0\0',
  )
  equal(objects(reply, 4), [encode('a\0\n'), undefined, undefined, encode('')])
})

test('app history reads the platform hash already carried for this file', async () => {
  let sha = '1'.repeat(64)
  let path = 'file with spaces.js'
  let message = carrying({ app: 'sound' }, [
    { path, content: 'merged', from: sha },
    { path: 'other.js', content: 'other', from: '2'.repeat(64) },
  ], 'deploy catch-up')
  let records = message.split('\n').flatMap((line) =>
    line.startsWith('Platform-File: ') ? [line.slice(15)] : []
  )
  let history = fileHistory(
    () =>
      Promise.resolve({
        ok: true,
        code: 0,
        out: ['hash', ...records].join('\0') + '\x01\n',
        err: '',
      }),
    (specs) => Promise.resolve(specs.map(() => encode('merged'))),
    path,
    `apps/sound/${path}`,
    'head',
  )
  equal(await Array.fromAsync(history), [{ sha }, 'merged'])
})

test('app release keeps the Git source path of each served file', async () => {
  let reads: string[][] = []
  let listed = [
    '100644 blob a\tapps/demo/z.bin',
    '100644 blob b\tapps/demo/.hidden',
    '120000 blob c\tapps/demo/a.txt',
    '120000 blob d\tapps/demo/missing.txt',
  ].join('\0') + '\0'
  let data: Record<string, Uint8Array> = {
    a: encode('binary\0'),
    c: encode('../../shared/file.txt'),
    d: encode('gone'),
    'head:shared/file.txt': encode('linked'),
  }
  let { files, source } = await filesAt(
    () => Promise.resolve(listed),
    (specs) => {
      reads.push(specs)
      return Promise.resolve(specs.map((spec) => data[spec]))
    },
    'head',
    'apps/demo',
  )
  equal(files, [
    fileOf('a.txt', encode('linked')),
    fileOf('z.bin', encode('binary\0')),
  ])
  equal(reads, [['a', 'c', 'd'], [
    'head:shared/file.txt',
    'head:apps/demo/gone',
  ]])
  equal(source('a.txt'), 'shared/file.txt')
  equal(source('z.bin'), 'apps/demo/z.bin')
  let prior = await Array.fromAsync(fileHistory(
    (args) =>
      Promise.resolve({
        out: args.at(-1) == 'shared/file.txt' ? 'old\x00\x01' : '',
        ok: true,
        code: 0,
        err: '',
      }),
    (specs) =>
      Promise.resolve(
        specs.map((spec) =>
          spec == 'old:shared/file.txt'
            ? encode('prior linked text')
            : undefined
        ),
      ),
    'a.txt',
    source('a.txt'),
    'head',
  ))
  equal(prior, ['prior linked text'])
})

test('carrying a file that leaves the index clean needs no commit', async () => {
  let committed = false
  await commitCarried(
    '/tree',
    (_cwd, args) => {
      if (args[0] == 'commit') committed = true
      return Promise.resolve('')
    },
    ['shared/file.txt'],
    'Carry platform edit',
  )
  equal(committed, false)
})

test('a manual push saves ignored files on disk and commits Git files alone', async () => {
  let root = await fs.makeTempDir()
  try {
    let dir = root + '/app'
    let commits: string[][] = []
    let run: Run = (args, cwd) => {
      let out = ''
      let code = 0
      switch (args[0]) {
        case 'rev-parse':
          out = args[1] == '--show-toplevel' ? root : 'head'
          break
        case 'check-ignore':
          code = args.at(-1) == './app/draft/index.html' ? 0 : 1
          break
        case '--literal-pathspecs': {
          equal(cwd, root)
          let paths = args.slice(args.indexOf('--') + 1)
          equal(paths, ['app/index.html'])
          if (args[1] == 'diff') out = 'app/index.html\0'
          if (args[1] == 'commit') commits.push(args)
          break
        }
        default:
          throw new Error(`unexpected Git command ${args.join(' ')}`)
      }
      return Promise.resolve({ ok: code == 0, code, out, err: '' })
    }
    await fs.mkdir(dir)
    await fs.writeTextFile(dir + '/index.html', 'local edit')
    let files = [
      { path: 'draft/index.html', content: 'platform draft' },
      { path: 'index.html', content: 'merged edit' },
    ]
    let source = await workingSource(dir, run)
    let saved = await saveCarried(
      dir,
      { app: 'demo' },
      files,
      run,
      'test',
      source,
    )
    equal(saved.map((file) => file.inGit), [false, true])
    equal(await fs.readTextFile(dir + '/draft/index.html'), 'platform draft')
    equal(await fs.readTextFile(dir + '/index.html'), 'merged edit')
    equal(commits.map((args) => args[args.indexOf('-m') + 1]?.split('\n')[0]), [
      'demo: save local edits before carrying platform changes',
      'demo: carry index.html into git',
    ])
    await saveCarried(dir, { app: 'demo' }, [files[0]], run, 'test', source)
    equal(commits.length, 2)
  } finally {
    await fs.remove(root, { recursive: true })
  }
})

test('app history names an earlier version that is not UTF-8 by its hash', async () => {
  let png = new Uint8Array([0x89, 0x50, 0xff])
  let history = fileHistory(
    () => Promise.resolve({ ok: true, code: 0, out: 'old\x00\x01', err: '' }),
    (specs) => Promise.resolve(specs.map(() => png)),
    'icon.png',
    'apps/demo/icon.png',
  )
  equal(await Array.fromAsync(history), [
    { sha: await shaOf(fileOf('icon.png', png)) },
  ])
})

test('a manual push commits carried Git files formatted and returns their bytes', async () => {
  let root = await fs.makeTempDir()
  try {
    let dir = root + '/app'
    let formats: { files: string[]; cwd: string }[] = []
    let run: Run = (args) => {
      let out = args[0] == 'rev-parse' ? root : ''
      let code = args[0] == 'check-ignore' ? 1 : 0
      return Promise.resolve({ ok: code == 0, code, out, err: '' })
    }
    let formatter: Run = async (files, cwd) => {
      formats.push({ files, cwd })
      await fs.writeTextFile(cwd + '/app/seed.json', '[{ "a": 1 }]\n')
      return { ok: true, code: 0, out: '', err: '' }
    }
    await fs.mkdir(dir)
    let source = await workingSource(dir, run)
    let saved = await saveCarried(
      dir,
      { app: 'demo' },
      [{ path: 'seed.json', content: '[{"a":1}]' }],
      run,
      'test',
      source,
      formatter,
    )
    equal(formats, [{ files: ['./app/seed.json'], cwd: root }])
    equal(saved, [{
      path: 'seed.json',
      content: '[{ "a": 1 }]\n',
      inGit: true,
    }])
    equal(await fs.readTextFile(dir + '/seed.json'), '[{ "a": 1 }]\n')
  } finally {
    await fs.remove(root, { recursive: true })
  }
})

test('manual push refuses an older app tree but accepts an unrelated main change or a checkout with main incorporated', async () => {
  let changed = 'apps/demo/index.html'
  let base = 'old'
  let run: Run = (args) =>
    Promise.resolve({
      ok: true,
      code: 0,
      err: '',
      out: {
        remote: 'origin',
        'ls-remote': 'new\trefs/heads/main',
        'merge-base': base,
        '--literal-pathspecs': changed,
      }[args[0]] ?? '',
    })
  let check = checkMain(run, '/repo', ['apps/demo'])
  await assertRejects(check, Error, 'behind origin/main')
  changed = ''
  await check()
  changed = 'apps/demo/index.html'
  base = 'new'
  await check()
})
