// Who else is changing the same files, asked of checkouts on disk. A removal
// takes a checkout's `.git`, or the Git directory it names, while the directory
// stays: Git then finds no repository there, and that checkout is leaving.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { kernelDoc } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { gitDoc } from './comp.ts'
import { editing } from './editing.ts'
import type { Run } from './land.ts'

// What a session holding a task in a checkout needs to be read.
let words = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  toolsDoc,
  machineDoc,
  gitDoc,
  {
    $defs: {
      task: { component: true, kind: true, prefix: 'T' },
      session: { component: true, kind: true, prefix: 'S' },
      claim: {
        component: true,
        type: 'object',
        properties: { session: { type: 'string', ref: 'session' } },
      },
      home: {
        component: true,
        type: 'object',
        properties: { workspace: { type: 'string', ref: 'workspace' } },
      },
    },
  },
])

// Git, run for real, as the land tool passes it to `editing`.
let real: Run = async (args, cwd) => {
  let out = await new Deno.Command('git', {
    args,
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
  return {
    ok: out.success,
    code: out.code,
    out: text(out.stdout),
    err: text(out.stderr),
  }
}

let config = [
  '-c',
  'commit.gpgsign=false',
  '-c',
  'user.name=t',
  '-c',
  'user.email=t@example.com',
]

// A repository with one linked checkout, both real, in a new directory.
let made = async () => {
  let dir = await Deno.realPath(await Deno.makeTempDir({ prefix: 'editing-' }))
  let repo = `${dir}/repo`
  let tree = `${dir}/tree`
  let git = async (cwd: string, args: string[]) => {
    let out = await real([...config, ...args], cwd)
    if (!out.ok) throw new Error(`git ${args.join(' ')}: ${out.err}`)
  }
  await Deno.mkdir(repo)
  await git(repo, ['init', '-q'])
  await git(repo, ['commit', '-q', '--allow-empty', '-m', 'base'])
  await git(repo, ['worktree', 'add', '-q', '--detach', tree])
  return {
    dir,
    tree: await Deno.realPath(tree),
    common: await Deno.realPath(`${repo}/.git`),
  }
}

// One session holding an open task, in the checkout at `root`.
let holding = async (root: string, common: string) => {
  let g = graph({ vocab: words, storage: ram(words) })
  let [repo, tree, session] = Array.from({ length: 3 }, () => mint())
  await g.apply([
    { entity: { eid: repo }, repository: { common } },
    {
      entity: { eid: tree },
      worktree: { repository: repo },
      workspace: { root },
    },
    { entity: { eid: session }, session: {}, home: { workspace: tree } },
    {
      entity: { eid: mint() },
      task: {},
      doc: { title: 'Work here' },
      claim: { session },
    },
  ], { trusted: true })
  return { g, repo }
}

// Asks, for a.ts, who else has unlanded edits to it, and what was reported.
let ask = async (at: { tree: string; common: string }, git: Run) => {
  let { g, repo } = await holding(at.tree, at.common)
  let faults: unknown[] = []
  let found = await editing(
    g,
    git,
    { path: '/mine', common: at.common, repository: repo },
    ['a.ts'],
    (error) => {
      faults.push(error)
      return Promise.resolve()
    },
  )
  return { found, faults }
}

test('a checkout whose .git is gone is leaving, not a fault', async () => {
  let at = await made()
  try {
    await Deno.remove(`${at.tree}/.git`)
    let { found, faults } = await ask(at, real)
    assertEquals(found, [])
    assertEquals(faults, [])
  } finally {
    await Deno.remove(at.dir, { recursive: true })
  }
})

test('a checkout whose Git directory is gone is leaving, not a fault', async () => {
  let at = await made()
  try {
    await Deno.remove(`${at.common}/worktrees/tree`, { recursive: true })
    let { found, faults } = await ask(at, real)
    assertEquals(found, [])
    assertEquals(faults, [])
  } finally {
    await Deno.remove(at.dir, { recursive: true })
  }
})

test('a checkout Git still reads is a fault when its diff fails', async () => {
  let at = await made()
  try {
    // Only the diff is refused: Git still reads the checkout.
    let refused: Run = (args, cwd) =>
      args.includes('diff')
        ? Promise.resolve({
          ok: false,
          code: 128,
          out: '',
          err: 'fatal: refused\n',
        })
        : real(args, cwd)
    let { found, faults } = await ask(at, refused)
    assertEquals(found, [])
    assertEquals(faults.length, 1)
    assert(String(faults[0]).includes('fatal: refused'))
  } finally {
    await Deno.remove(at.dir, { recursive: true })
  }
})
