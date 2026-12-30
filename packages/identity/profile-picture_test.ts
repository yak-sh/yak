import { bucketObjects } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { png } from '@yaks/blob/png'
import { mint } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import { CROP, pictureAt, picturesOf } from '@yaks/platform/profile-picture'
import { equal, ok, test } from '@yaks/testing'
import { changePicture, showPicture } from './profile-picture.ts'
import { crop } from './profile-picture-browser.ts'

let origin = 'https://yaks.app'
let door = `${origin}/manage/account/profile?picture`
let photo = await png(CROP, CROP, new Uint8Array(CROP * CROP * 4).fill(255))
let put = (body: BodyInit = photo, from = origin) =>
  new Request(door, {
    method: 'PUT',
    headers: { origin: from, 'content-type': 'image/png' },
    body,
  })
let remove = () => new Request(door, { method: 'DELETE', headers: { origin } })
let setup = () => {
  let person = mint()
  let files = bucketObjects(memoryBucket().bucket)
  let version: string | undefined
  let dir: Pick<Directory, 'read' | 'stamp'> = {
    read: () =>
      Promise.resolve(
        version
          ? [{
            entity: { eid: person },
            person: {},
            profile_picture: { version },
          }]
          : [],
      ),
    stamp: ({ entities }) => {
      equal(entities[0].entity.eid, person)
      version = (entities[0].profile_picture as { version: string } | null)
        ?.version
      return Promise.resolve(entities)
    },
  }
  return {
    change: (req: Request, caller: string | null = person) =>
      changePicture(req, dir, files, caller, origin),
    address: () => `${person}/${version}`,
    url: () => pictureAt(person, version),
    get: (address: string, method = 'GET') =>
      showPicture(new Request(door, { method }), dir, files, address),
    files: () => files.list(picturesOf(person)),
  }
}

let lifecycle = setup()
test('A crop is stored as a PNG; replacing it and removing it revoke the old addresses and delete the bytes', async () => {
  equal((await lifecycle.change(put())).status, 204)
  let first = lifecycle.address()
  let got = await lifecycle.get(first)
  equal(got.status, 200)
  equal(got.headers.get('content-type'), 'image/png')
  equal(got.headers.get('cache-control'), 'private, no-store')
  await got.body?.cancel()
  equal((await lifecycle.get(first, 'HEAD')).body, null)
  equal((await lifecycle.change(put())).status, 204)
  equal((await lifecycle.get(first)).status, 404)
  equal((await lifecycle.files()).length, 1)
  let second = lifecycle.address()
  ok(lifecycle.url())
  equal((await lifecycle.change(remove())).status, 204)
  equal((await lifecycle.get(second)).status, 404)
  equal(await lifecycle.files(), [])
})

let refusals = setup()
test('An invalid crop, signed-out browser, or other origin cannot change the picture', async () => {
  equal((await refusals.change(put('not a PNG'))).status, 400)
  equal(
    (await refusals.change(put(new Uint8Array(512 * 1024 + 1)))).status,
    400,
  )
  equal(
    (await refusals.change(put(photo, 'https://other.yaks.app'))).status,
    403,
  )
  equal((await refusals.change(put(), null)).status, 403)
  equal(await refusals.files(), [])
})

test('Crop position moves the square across a wide or tall image and zoom keeps it in bounds', () => {
  equal(crop(1200, 800, 0, .5, .5), [200, 0, 800, 800])
  equal(crop(800, 1200, 0, 0, 1), [0, 400, 800, 800])
  equal(crop(1200, 800, 1, 1, 1), [1000, 600, 200, 200])
})
