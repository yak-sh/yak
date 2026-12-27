import { graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { github } from './github.ts'
import { follow, service, witnessEid } from './service.ts'
import { docs } from './vocab.ts'

let witness = {
  repository: 'example/witness',
  branch: 'main',
  ledger: 'yak/platform',
}
let oid = (n: number) => n.toString(16).padStart(40, '0')
let vocab = loadVocab([kernelDoc, ...docs], [kernelKeywords])

// GitHub's answers over a branch: each commit names its parent and the
// erasure tail at it.
let setup = () => {
  let commits = new Map<string, { parent?: string; through?: number }>()
  let tip: string | undefined
  let down = false
  let holds = (from: string | undefined, at: string): boolean =>
    from !== undefined &&
    (from == at || holds(commits.get(from)?.parent, at))
  let fetch: typeof globalThis.fetch = async (url, init) => {
    if (down) return new Response('', { status: 502 })
    let { query, variables: { at } } = await new Request(url, init).json()
    let object = null
    if (query.includes('Blob')) {
      let through = commits.get(at.split(':')[0])?.through
      if (through !== undefined) {
        object = {
          __typename: 'Blob',
          isTruncated: false,
          text: String(through),
        }
      }
    } else if (commits.has(at)) object = { __typename: 'Commit' }
    let status = tip == at
      ? 'IDENTICAL'
      : holds(tip, at)
      ? 'BEHIND'
      : holds(at, tip!)
      ? 'AHEAD'
      : 'DIVERGED'
    return Response.json({
      data: {
        repository: {
          object,
          ref: tip ? { target: { oid: tip }, compare: { status } } : null,
        },
      },
    })
  }
  let g = graph({ storage: ram(vocab), vocab })
  let { standing } = github(witness, { key: () => 'read', fetch })
  return {
    g,
    fetch,
    commits,
    move: (to?: string) => tip = to,
    fail: () => down = true,
    look: () => follow(g, witness, standing),
    record: async () => {
      let [row] = await g.get([witnessEid(witness)], ['backup_witness'])
      let { head, through } = row?.backup_witness as Record<string, unknown> ??
        {}
      return [head, through]
    },
  }
}
let line = () => {
  let f = setup()
  f.commits.set(oid(1), {})
  f.commits.set(oid(2), { parent: oid(1), through: 1 })
  f.commits.set(oid(3), { parent: oid(2), through: 2 })
  f.move(oid(1))
  return f
}

test('a head is recorded, and again as the branch moves on', async () => {
  let f = line()
  equal(await f.look(), undefined)
  equal(await f.record(), [oid(1), 0])
  equal(await f.look(), undefined)
  f.move(oid(3))
  equal(await f.look(), undefined)
  equal(await f.record(), [oid(3), 2])
})

test('a rewound branch is told and leaves the record', async () => {
  let f = line()
  f.move(oid(3))
  await f.look()
  f.move(oid(2))
  equal(await f.look(), `its history no longer contains ${oid(3)}`)
  equal(await f.record(), [oid(3), 2])
})

test('a rewritten branch is told, also once GitHub dropped the old commit', async () => {
  let f = line()
  f.move(oid(3))
  await f.look()
  f.commits.set(oid(9), { parent: oid(2), through: 2 })
  f.move(oid(9))
  equal(await f.look(), `its history no longer contains ${oid(3)}`)
  f.commits.delete(oid(3))
  equal(await f.look(), `its history no longer contains ${oid(3)}`)
  equal(await f.record(), [oid(3), 2])
})

test('a lower erasure number in a new commit is told', async () => {
  let f = line()
  f.move(oid(3))
  await f.look()
  f.commits.set(oid(4), { parent: oid(3), through: 1 })
  f.move(oid(4))
  equal(await f.look(), 'its last erasure went from 2 to 1')
  equal(await f.record(), [oid(3), 2])
})

test('a deleted branch is told, and a failed read is not a rewind', async () => {
  let f = line()
  await f.look()
  f.move(undefined)
  equal(await f.look(), 'its branch is gone')
  f.fail()
  await throws(f.look, 'HTTP 502')
  equal(await f.record(), [oid(1), 0])
})

test('the service reports a rewind to its host', async () => {
  let f = line()
  f.move(oid(3))
  await f.look()
  f.move(oid(2))
  let stop = new AbortController()
  let said: unknown[] = []
  await service(
    {
      graph: f.g,
      report: (error, context) => {
        said.push([(error as Error).message, context?.fault])
        stop.abort()
      },
    },
    { witness, key: 'read', fetch: f.fetch },
    stop.signal,
  )
  equal(said, [[
    `The backup witness was rewound or altered: its history no longer contains ${
      oid(3)
    }`,
    'backup-witness:rewound',
  ]])
})
