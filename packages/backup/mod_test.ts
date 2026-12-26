import { backup, type Destination, restore, type Root } from './mod.ts'
import { equal, throws } from '@yaks/testing'
import { generateIdentity, identityToRecipient } from 'age-encryption'

let identity = await generateIdentity()
let recipient = await identityToRecipient(identity)
let files = new Map<string, Uint8Array>()
let destination: Destination = {
  put: (name, body) => {
    let version = crypto.randomUUID()
    files.set(`${name}:${version}`, body)
    return Promise.resolve(version)
  },
  get: (name, version) => {
    let body = files.get(`${name}:${version}`)
    if (!body) return Promise.reject(new Error('missing version'))
    return Promise.resolve(body)
  },
}
let pinned: Root | undefined
let anchor = {
  record: (root: Root) => {
    pinned = root
    return Promise.resolve()
  },
  read: () => Promise.resolve(pinned),
}
let source = {
  id: 'source-a',
  compatibility: 'v1',
  entries: (async function* () {
    yield { name: 'db/main', body: new Blob(['hello world']).stream() }
    yield { name: 'empty', body: new Blob([]).stream() }
  })(),
}
let root = await backup(source, destination, anchor, [recipient], {
  expiresAt: '2030-01-01T00:00:00.000Z',
})
let got: string[] = []
for await (
  let entry of restore(root, 'source-a', destination, anchor, identity)
) got.push(`${entry.name}:${new TextDecoder().decode(entry.body)}`)
equal(got, ['db/main:hello world', 'empty:'])
await throws(async () => {
  for await (
    let entry of restore(root, 'source-b', destination, anchor, identity)
  ) equal(entry.name, 'never')
})
