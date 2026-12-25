// Source paths follow a private runtime; data and other checkouts do not. A
// runtime slot follows its checkout: here git and `ps` answer in memory, and
// the checkout and the cache are on a disk held in memory.
import * as disk from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { equal, test } from '@yaks/testing'
// What a build imports as it goes, loaded with the file and not inside a case.
import './dependencies.ts'
import { type Run, runtimePath, runtimeStack, snapshot } from './runtime.ts'

test('a runtime remaps source paths without moving neighboring checkouts or data', () => {
  let path = (spec: string) =>
    runtimePath(spec, 'file:///src', 'file:///private')
  equal(
    path('file:///src/packages/tool/tools.ts'),
    'file:///private/packages/tool/tools.ts',
  )
  equal(path('file:///src-other/tool.ts'), 'file:///src-other/tool.ts')
  equal(path('file:///data/yak.db'), 'file:///data/yak.db')
  equal(path('@yaks/task'), '@yaks/task')
  equal(path('/src/node_modules/a/b.node'), '/private/node_modules/a/b.node')
  equal(path('/data/yak.db'), '/data/yak.db')
  // A path already in a private tree inside the checkout stays where it is.
  let inside = 'file:///src/.cache/0/a.ts'
  equal(runtimePath(inside, 'file:///src', 'file:///src/.cache/0'), inside)
  equal(
    runtimeStack(
      'Error\n at file:///private/pkg/a.ts:3:1\n at file:///other/a.ts:2:1',
      'file:///src',
      'file:///private',
    ),
    'Error\n at file:///src/pkg/a.ts:3:1\n at file:///other/a.ts:2:1',
  )
  equal(
    runtimePath('file:///src/tool.ts', undefined, undefined),
    'file:///src/tool.ts',
  )
})

test('worker inspector launch binds only a local numeric port', async () => {
  let { inspector } = await import('./runtime.ts')
  equal(inspector('19285'), 19285)
  equal(inspector('0'), 0)
  for (let value of ['-1', '65536', '0.0.0.0:9229', '9229 --allow-all']) {
    let error = false
    try {
      inspector(value)
    } catch {
      error = true
    }
    equal(error, true)
  }
})

type Files = Record<string, string>

// A checkout and its cache, with git's answers from the commits, tracked edits
// and untracked paths the case states. A patch is the edits as JSON.
let checkout = () => {
  let root = memory()
  let cache = memory()
  let commits: Files[] = []
  let repo = {
    edits: {} as Files,
    untracked: [] as string[],
    /** command lines `ps` lists */
    processes: [] as string[],
    /** the slot's files read-tree wrote or removed, since last cleared */
    wrote: [] as string[],
    commit: (files: Files) => commits.push(files),
  }
  let text = (bytes: string) => new TextEncoder().encode(bytes)
  let put = async (dir: string, name: string, body?: string) => {
    repo.wrote.push(name)
    if (body === undefined) await disk.remove(`${dir}/${name}`)
    else await disk.writeTextFile(`${dir}/${name}`, body)
  }
  let run: Run = async (command, args, { input, cwd } = {}) => {
    if (command == 'ps') return text(repo.processes.join('\n'))
    if (args[0] == 'status') {
      return text([
        `# branch.oid ${commits.length - 1}`,
        ...Object.keys(repo.edits).map((name) => `1 .M ${name}`),
        ...repo.untracked.map((name) => `? ${name}`),
      ].join('\0'))
    }
    if (args[0] == 'diff') return text(JSON.stringify(repo.edits))
    if (args[0] == 'apply') {
      let edits: Files = JSON.parse(new TextDecoder().decode(input))
      for (let [name, body] of Object.entries(edits)) {
        await disk.writeTextFile(`${cwd}/${name}`, body)
      }
      return text('')
    }
    // `--work-tree <dir> read-tree` with `-m -u <from> <to>` or `--reset -u <to>`
    let [, dir, , how, , first, second] = args
    let from = how == '-m' ? commits[Number(first)] : {}
    let to = commits[Number(second ?? first)]
    for (let name of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (from[name] !== to[name]) await put(dir, name, to[name])
    }
    return text('')
  }
  // Launch once: the slot's path, and the files it holds apart from its marks.
  let launch = async () => {
    let { root: dir, release } = await snapshot(root, undefined, {
      run,
      cache,
    })
    release()
    let found: Files = {}
    for await (let { name, isFile } of disk.readDir(dir)) {
      if (isFile && !name.startsWith('.')) {
        found[name] = await disk.readTextFile(`${dir}/${name}`)
      }
    }
    return { dir, found }
  }
  return { root, cache, repo, launch }
}

// Each case starts with one commit already launched.
let launched = async () => {
  let at = checkout()
  at.repo.commit({ 'a.ts': 'a1', 'b.ts': 'b1', 'kept.ts': 'k' })
  let first = await at.launch()
  at.repo.wrote = []
  return { ...at, first }
}
let [warm, landing, editing, straying, holding, running] = [
  await launched(),
  await launched(),
  await launched(),
  await launched(),
  await launched(),
  await launched(),
]

test('a launch of the same sources shares the slot as it stands', async () => {
  let { repo, launch } = warm
  repo.edits = { 'a.ts': 'edited' }
  let { dir } = await launch()
  // Rewriting an edited slot starts it over, and this would go with it.
  await disk.mkdir(`${dir}/node_modules`)
  equal((await launch()).dir, dir)
  equal((await disk.stat(`${dir}/node_modules`)).isDirectory, true)
})

test('a landing rewrites only what landed in an idle slot', async () => {
  let { repo, launch, first } = landing
  // What an install left in the slot stays.
  await disk.mkdir(`${first.dir}/node_modules`)
  // What something else left beside the slots is none of them.
  await disk.writeTextFile(`${landing.cache}/res.ts`, '')
  repo.commit({ 'a.ts': 'a2', 'c.ts': 'c1', 'kept.ts': 'k' })
  equal(await launch(), {
    dir: first.dir,
    found: { 'a.ts': 'a2', 'c.ts': 'c1', 'kept.ts': 'k' },
  })
  equal(repo.wrote.sort(), ['a.ts', 'b.ts', 'c.ts'])
  equal((await disk.stat(`${first.dir}/node_modules`)).isDirectory, true)
  equal(await disk.readTextFile(`${landing.cache}/res.ts`), '')
})

test('edits and untracked files ride on the commit and leave with them', async () => {
  let { root, repo, launch, first } = editing
  await disk.writeTextFile(`${root}/new.ts`, 'n')
  repo.edits = { 'a.ts': 'edited' }
  repo.untracked = ['new.ts']
  equal((await launch()).found, {
    'a.ts': 'edited',
    'b.ts': 'b1',
    'kept.ts': 'k',
    'new.ts': 'n',
  })
  repo.edits = {}
  repo.untracked = []
  equal(await launch(), first)
})

test('untracked files alone change nothing, and a stray path stops no launch', async () => {
  let { root, repo, launch, first } = straying
  await disk.writeTextFile(`${root}/new.ts`, 'n')
  // A checkout nested in this one is one path to git, and a link to nothing.
  await disk.mkdir(`${root}/nested`)
  await disk.symlink(`${root}/nowhere`, `${root}/dangling`)
  repo.untracked = ['new.ts', 'nested/', 'dangling']
  equal(await launch(), first)
  repo.edits = { 'a.ts': 'edited' }
  equal(Object.keys((await launch()).found).sort(), [
    'a.ts',
    'b.ts',
    'kept.ts',
    'new.ts',
  ])
})

test('a slot a live launch holds is never rewritten', async () => {
  let { repo, launch, first } = holding
  // A launch holds its slot's `.live` lock as long as it runs from it.
  using live = await disk.open(`${first.dir}/.live`, {
    create: true,
    write: true,
  })
  await live.lock(false)
  repo.commit({ 'a.ts': 'a2' })
  equal((await launch()).dir == first.dir, false)
  equal(await disk.readTextFile(`${first.dir}/a.ts`), 'a1')
  live.close()
  repo.commit({ 'a.ts': 'a3' })
  equal((await launch()).dir, first.dir)
})

test('a slot a process names on its command line is never rewritten', async () => {
  let { repo, launch, first } = running
  repo.processes = [`node ${first.dir}/packages/cli/yak.ts work`]
  repo.commit({ 'a.ts': 'a2' })
  equal((await launch()).dir == first.dir, false)
  equal(await disk.readTextFile(`${first.dir}/a.ts`), 'a1')
})
