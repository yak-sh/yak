import { equal, test } from '@yaks/testing'
import {
  type Apple,
  type Part,
  sending,
  signingFor,
  testing,
} from './testflight.ts'

// App Store Connect holding `rows` by collection: a POST is kept and answered.
let store = (rows: Record<string, unknown[]>) => {
  let wrote: string[] = []
  let apple = ((method: string, path: string, data?: { type: string }) => {
    let name = path.split('?')[0].split('/').at(-1)!
    if (method == 'GET') return Promise.resolve(rows[name] ?? [])
    wrote.push(`${method} ${path}`)
    if (method == 'PATCH') return Promise.resolve(data)
    let { name: label } = (data as unknown as { attributes: { name?: string } })
      .attributes
    // As Apple refuses an identifier's name.
    if (name == 'bundleIds' && !/^[A-Za-z0-9 ]+$/.test(label ?? '')) {
      return Promise.reject(Error(`not a valid name: ${label}`))
    }
    let made = {
      id: `new-${name}`,
      ...data,
      attributes: {
        ...(data as unknown as { attributes: object }).attributes,
        ...name == 'certificates' ? { certificateContent: 'cert' } : {},
        ...name == 'profiles'
          ? {
            profileContent: 'profile',
            profileState: 'ACTIVE',
            expirationDate: '2999-01-01',
          }
          : {},
        ...name == 'certificates' ? { expirationDate: '2999-01-01' } : {},
        ...name == 'buildUploadFiles' ? { uploadOperations: PARTS } : {},
      },
    }
    ;(rows[name] ??= []).push(made)
    return Promise.resolve(made)
  }) as unknown as Apple
  return { apple, wrote }
}
let PARTS: Part[] = [
  { method: 'PUT', url: 'https://up.example/1', offset: 0, length: 6 },
  { method: 'PUT', url: 'https://up.example/2', offset: 6, length: 4 },
]
let asked = {
  bundle: 'app.yaks',
  name: 'yaks.app',
  key: (c: string) => c == 'cert',
  csr: () => Promise.resolve('csr'),
}

test('signing files are made once, then reused', async () => {
  let s = store({
    // Another app's identifier, and a certificate for a key kept elsewhere.
    bundleIds: [{ id: 'b0', attributes: { identifier: 'app.yaks.checks' } }],
    certificates: [{
      id: 'c0',
      attributes: {
        certificateType: 'DISTRIBUTION',
        expirationDate: '2999-01-01',
        certificateContent: 'theirs',
      },
    }],
  })
  let first = await signingFor(s.apple, asked)
  equal(first, { certificate: 'cert', profile: 'profile' })
  equal(s.wrote, [
    'POST /bundleIds',
    'POST /bundleIdCapabilities',
    'POST /certificates',
    'POST /profiles',
  ])
  equal(await signingFor(s.apple, asked), first)
  equal(s.wrote.length, 4)
})

test('a build for phones registers each once, and a new phone gets a new profile', async () => {
  let s = store({})
  let phone = (identifier: string) => ({ identifier, createdAt: '2026-12-31' })
  await signingFor(s.apple, asked)
  s.wrote.length = 0
  let phones = [phone('AAAA-1')]
  await signingFor(s.apple, { ...asked, phones })
  equal(s.wrote, ['POST /devices', 'POST /profiles'])
  await signingFor(s.apple, { ...asked, phones })
  equal(s.wrote.length, 2)
  await signingFor(s.apple, { ...asked, phones: [...phones, phone('BBBB-2')] })
  equal(s.wrote.slice(2), ['POST /devices', 'POST /profiles'])
})

test('the account holder is put in one internal testing group, once', async () => {
  let s = store({
    users: [
      { id: 'u1', attributes: { username: 'a@x.example', roles: ['ADMIN'] } },
      {
        id: 'u2',
        attributes: { username: 'B@x.example', roles: ['ACCOUNT_HOLDER'] },
      },
    ],
  })
  await testing(s.apple, 'a')
  equal(s.wrote, ['POST /betaGroups', 'POST /betaTesters'])
  await testing(s.apple, 'a')
  equal(s.wrote.length, 2)
})

let build = { app: 'a', version: '0.1.0', number: '2', size: 10 }

test('a build goes up in the parts Apple names, then is committed', async () => {
  let s = store({})
  let put: number[] = []
  equal(
    await sending(s.apple, {
      ...build,
      put: (p) => (put.push(p.offset), Promise.resolve()),
    }),
    'new-buildUploads',
  )
  equal(put, [0, 6])
  equal(s.wrote.at(-1), 'PATCH /buildUploadFiles/new-buildUploadFiles')
})

test('a build Apple took is not sent again, and one that failed is', async () => {
  let held = (state: string) =>
    store({
      buildUploads: [{
        id: 'u',
        attributes: {
          cfBundleVersion: '2',
          cfBundleShortVersionString: '0.1.0',
          state: { state },
        },
      }],
    })
  let put = () => Promise.resolve()
  let took = held('COMPLETE')
  equal(await sending(took.apple, { ...build, put }), undefined)
  equal(took.wrote, [])
  equal(
    await sending(held('FAILED').apple, { ...build, put }),
    'new-buildUploads',
  )
})
