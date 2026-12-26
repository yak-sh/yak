// Workbenches copied out of one account and into another, whose ids differ.
import { memoryBucket } from '@yaks/blob/memory'
import { equal, test } from '@yaks/testing'
import { restoreWorkbench, workbenchEntries } from './backup.ts'
import type { Box, Sandboxes } from './cloudflare.ts'
import { type Head, workbenchPrefix } from './recovery.ts'

let account = (name: string) => {
  let adopted: Record<string, Head> = {}
  let kind = (of: string): Sandboxes => ({
    idFromName: (at) => `${name}-${of}-${at}`,
    get: (id) =>
      ({
        adopt: (head: Head) => {
          adopted[String(id)] = head
          return Promise.resolve()
        },
      }) as unknown as Box,
  })
  return {
    adopted,
    ...memoryBucket(),
    host: { WORKBENCH: kind('bench'), CODER: kind('coder') },
  }
}
let archive = async (
  { bucket }: ReturnType<typeof account>,
  id: string,
  name: string,
  text: string,
) => {
  let key = `${workbenchPrefix(id)}${name}`
  await bucket.put(key + '.tar.gz', text)
  await bucket.put(key + '.json', '{}')
}
let lent = {
  read: () =>
    Promise.resolve([
      { entity: { eid: '1' }, lent: { to: 'ann', within: 'space' } },
      { entity: { eid: '2' }, lent: { to: 'bo', within: 'space' } },
    ]),
}

test("a workbench's current files reach its owner's container in a new account", async () => {
  let from = account('old'), to = account('new')
  await archive(from, 'old-bench-build-space-ann', 'b', 'first')
  await archive(from, 'old-bench-build-space-ann', 'a', 'current')
  // An archive still uploading its receipt is not current yet.
  await from.bucket.put('workbench/old-bench-build-space-ann/c.tar.gz', 'cut')
  await archive(from, 'old-coder-build-space-bo', 'a', 'coder')
  await archive(from, 'old-bench-nobody', 'a', 'stray')

  let owners = [], unowned: unknown
  for await (let entry of workbenchEntries(from.bucket, lent, from.host)) {
    let restored = { metadata: entry.metadata, body: await entry.open() }
    let owner = await restoreWorkbench(restored, to.bucket, to.host)
    if (owner) owners.push(owner)
    else unowned = await new Response(restored.body).json()
  }
  equal(owners, [
    { within: 'space', to: 'ann', coder: false },
    { within: 'space', to: 'bo', coder: true },
  ])
  equal(unowned, ['old-bench-nobody'])
  let files = Object.fromEntries(
    Object.entries(to.adopted).map(([id, { key, size }]) => {
      let bytes = to.held.get(key)!
      equal(bytes.length, size)
      equal(key.startsWith(workbenchPrefix(id)), true)
      return [id, new TextDecoder().decode(bytes)]
    }),
  )
  equal(files, {
    'new-bench-build-space-ann': 'current',
    'new-coder-build-space-bo': 'coder',
  })
})

test('an erased workbench is read through and put nowhere', async () => {
  let from = account('old'), to = account('new')
  await archive(from, 'old-bench-build-space-ann', 'a', 'erased')
  let read = 0
  for await (let entry of workbenchEntries(from.bucket, lent, from.host)) {
    let body = (await entry.open()).pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({ flush: () => void read++ }),
    )
    let owner = await restoreWorkbench(
      { metadata: entry.metadata, body },
      to.bucket,
      to.host,
      ({ within }) => within == 'space',
    )
    equal(owner, undefined)
    if (!entry.metadata) await body.cancel()
  }
  equal([read, to.held.size, Object.keys(to.adopted).length], [1, 0, 0])
})
