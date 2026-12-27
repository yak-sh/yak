import { generateIdentity, identityToRecipient } from 'age-encryption'
import { equal, test, throws } from '@yaks/testing'
import { backup, type Root } from './mod.ts'
import { verifyNight } from './verify-command.ts'

let origin = 'https://s3.us-west-004.backblazeb2.com'
let at = Date.parse('2026-12-24T00:00:00Z')
let dates = ['2026-12-26', '2026-12-25', '2026-12-24']

test('verify reads only independently anchored versions and skips missing and damaged nights', async () => {
  let identity = await generateIdentity(),
    recipient = await identityToRecipient(identity)
  let held = new Map<string, Uint8Array>(), roots = new Map<string, Root>()
  for (let night of dates.slice(1).reverse()) {
    await backup(
      {
        id: 'yaks.app',
        compatibility: 'yaks.app-1',
        entries: (async function* () {
          yield { name: 'one', open: () => new Blob([night]).stream() }
        })(),
      },
      {
        put: (name, bytes) => Promise.resolve((held.set(name, bytes), name)),
      },
      { record: (root) => Promise.resolve(void roots.set(night, root)) },
      [recipient],
      {
        clock: { now: () => Date.parse(night) },
        expiresAt: '2027-01-01T00:00:00Z',
        cut: { at, through: 0, ledger: 'yak/platform' },
      },
    )
  }
  let bad = roots.get(dates[1])!
  held.get(bad.name)![0] ^= 1
  let labels: string[] = []
  let result = await verifyNight(
    origin,
    'fixture',
    'backups/',
    'example/witness',
    'main',
    dates,
    {
      now: () => Date.parse(dates[0]),
      hidden: (label) =>
        Promise.resolve(
          [
            identity,
            'read-key',
            'read-secret',
            'witness-token',
          ][labels.push(label) - 1],
        ),
      fetch: async (input, init) => {
        let r = new Request(input, init), url = new URL(r.url)
        if (url.hostname === 'api.github.com') {
          equal(r.headers.get('authorization'), 'Bearer witness-token')
          let { variables } = await r.json()
          if (variables.ref) {
            return Response.json({
              data: {
                repository: { ref: { target: { oid: 'a'.repeat(40) } } },
              },
            })
          }
          let night = /roots\/run-(.*)\.json$/.exec(variables.at)?.[1]
          let root = night && roots.get(night)
          return Response.json({
            data: {
              repository: {
                object: root
                  ? {
                    __typename: 'Blob',
                    text: JSON.stringify(root),
                    isTruncated: false,
                  }
                  : null,
              },
            },
          })
        }
        equal(url.origin, origin)
        equal(r.method, 'GET')
        let name = url.pathname.split('/').at(-1)!
        let version = url.searchParams.get('versionId')!
        equal(version, name)
        let bytes = held.get(name)
        return new Response(bytes && new Uint8Array(bytes), {
          status: bytes ? 200 : 404,
          headers: { 'x-amz-version-id': version },
        })
      },
    },
  )
  equal([result.inventory.createdAt.slice(0, 10), result.skipped], [
    dates[2],
    2,
  ])
  equal(labels.length, 4)
})

test('verification refuses an unrelated endpoint before asking for credentials', async () => {
  await throws(
    () =>
      verifyNight(
        'https://example.test',
        'fixture',
        'backups/',
        'example/witness',
        'main',
        dates,
        {
          hidden: () => {
            throw new Error('must not prompt')
          },
        },
      ),
    'provide the Backblaze origin',
  )
})
