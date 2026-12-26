import { equal, test, throws } from '@yaks/testing'
import { github } from './github.ts'

let at = { repository: 'example/witness', branch: 'main' }
let root = { name: 'object', version: 'version', digest: 'a'.repeat(64) }
let receipt = (seq: number, id = `erasure-${seq}`) => ({ seq, id, root })
let ledger = 'yak/platform'

// A Git branch with immutable snapshots and an atomic expected-head update.
let fixture = () => {
  let oid = (n: number) => n.toString(16).padStart(40, '0')
  let tip = 0
  let commits = new Map([[oid(0), new Map<string, string>()]])
  let contenders: string[] = []
  let refused = () =>
    Response.json({ data: {}, errors: [{ type: 'FORBIDDEN' }] })
  let drop = false, deny = false, missing = false
  let fetch: typeof globalThis.fetch = async (url, init) => {
    let { variables } = await new Request(url, init).json()
    equal(String(url), 'https://api.github.com/graphql')
    equal(init?.method, 'POST')
    equal(init?.redirect, 'manual')
    let key = new Headers(init?.headers).get('authorization')
    let { input, at, ref } = variables
    let reply = (data: unknown) => Response.json({ data })
    if (input) {
      let { expectedHeadOid: head } = input
      contenders.push(head)
      if (deny || key !== 'Bearer write' || head !== oid(tip)) return refused()
      let files = new Map(commits.get(head))
      for (let { path, contents } of input.fileChanges.additions) {
        files.set(
          path,
          new TextDecoder().decode(
            Uint8Array.from(atob(contents), (c) => c.charCodeAt(0)),
          ),
        )
      }
      commits.set(oid(++tip), files)
      if (drop) throw new Error('response lost')
      return reply({ createCommitOnBranch: { commit: { oid: oid(tip) } } })
    }
    if (ref) {
      equal(ref, 'refs/heads/main')
      return reply({
        repository: { ref: missing ? null : { target: { oid: oid(tip) } } },
      })
    }
    let [head, path] = at.split(':')
    let text = commits.get(head)?.get(path)
    return reply({
      repository: {
        object: text === undefined ? null : {
          __typename: 'Blob',
          isTruncated: false,
          text,
        },
      },
    })
  }
  let client = (key: string) => github(at, { key: () => key, fetch })
  return {
    writer: client('write'),
    reader: client('read'),
    contenders,
    drop: () => drop = true,
    deny: () => deny = true,
    removeBranch: () => missing = true,
  }
}

test('append a receipt, accept the same sequence and id without replacing its root, and refuse a gap or another id', async () => {
  let { writer: { exclusions: w }, reader: { exclusions: r }, contenders } =
    fixture()
  equal(await r.through(ledger), 0)
  await throws(() => w.record(ledger, receipt(2)), 'not the next sequence')
  await w.record(ledger, receipt(1))
  await w.record(ledger, { ...receipt(1), root: { ...root, version: 'retry' } })
  await throws(
    () => w.record(ledger, receipt(1, 'other')),
    'not the next sequence',
  )
  equal(await r.through(ledger), 1)
  equal(await r.get(ledger, 1), receipt(1))
  equal(await r.get(ledger, 2), undefined)
  equal(contenders.length, 1)
})

test('only one writer on the same head appends the next receipt', async () => {
  let { writer: { exclusions: w }, reader: { exclusions: r }, contenders } =
    fixture()
  let a = receipt(1), b = receipt(1, 'other')
  let results = await Promise.allSettled([
    w.record(ledger, a),
    w.record(ledger, b),
  ])
  equal(contenders, [contenders[0], contenders[0]])
  equal(results.filter(({ status }) => status === 'fulfilled').length, 1)
  equal(await r.get(ledger, 1), results[0].status === 'fulfilled' ? a : b)
  equal(await r.through(ledger), 1)
})

test('a commit with a lost reply reads back what landed; a refusal without a commit stays a failure', async () => {
  let {
    writer: { exclusions: w },
    reader: { exclusions: r },
    drop,
    deny,
    contenders,
  } = fixture()
  drop()
  await w.record(ledger, receipt(1))
  deny()
  await throws(() => w.record(ledger, receipt(2)), 'GitHub refused')
  equal(await r.through(ledger), 1)
  equal(await r.get(ledger, 1), receipt(1))
  equal(contenders.length, 2)
})

test('each completed run has its own immutable root, readable with a read-only key', async () => {
  let { writer, reader } = fixture()
  let one = '2026-12-25', two = '2026-12-26'
  let later = { ...root, version: 'next' }
  equal(await reader.anchor(one).read(), undefined)
  await writer.anchor(one).record(root)
  await writer.anchor(one).record(root)
  await throws(
    () => writer.anchor(one).record(later),
    'already holds another root',
  )
  await writer.anchor(two).record(later)
  equal(await reader.anchor(one).read(), root)
  equal(await reader.anchor(two).read(), later)
})

test('a missing branch does not read as an empty witness', async () => {
  let { reader, removeBranch } = fixture()
  removeBranch()
  await throws(() => reader.exclusions.through(ledger), 'did not name a commit')
})
