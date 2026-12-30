/** A person's profile picture: only the square crop goes into account storage. @module */
import { bodyOf, broken, holding, type Objects, sizeOf } from '@yaks/blob'
import { mint } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import type { Directory } from '@yaks/platform/directory-client'
import { line } from '@yaks/query'
import { EID } from '@yaks/tools/arguments'
import { CROP, picturesOf } from '@yaks/platform/profile-picture'
const LIMIT = 512 * 1024
const PNG = 'image/png'
const PRIVATE = { 'cache-control': 'private, no-store' }

type Store = Pick<Objects, 'open' | 'put' | 'delete'>
type People = Pick<Directory, 'read' | 'stamp'>
let key = (person: string, version: string) =>
  `${picturesOf(person)}${version}.png`

/** The current revision, if the person has a picture. */
export let pictureVersion = async (
  dir: People,
  person: string,
): Promise<string | undefined> => {
  // The dashboard already reads this row for the name and account settings.
  // Use the same line so the picture can reuse that first directory answer.
  let [row] = await dir.read(line`.entity.eid=${person}`)
  if (!row?.person || row.trashed) return
  return (row.profile_picture as { version?: string } | undefined)?.version
}

/** Read a photo at its current unguessable address, never at an old address. */
export let showPicture = async (
  req: Request,
  dir: People,
  files: Store,
  address: string,
): Promise<Response> => {
  let [person, version, extra] = address.split('/')
  let absent = () => new Response(null, { status: 404, headers: PRIVATE })
  if (
    extra !== undefined || !EID.test(person) || !EID.test(version ?? '') ||
    await pictureVersion(dir, person) != version
  ) return absent()
  let photo = await files.open(key(person, version))
  return photo
    ? new Response(req.method == 'HEAD' ? null : await photo.read(), {
      headers: {
        ...PRIVATE,
        'content-type': PNG,
        'content-length': String(photo.size),
        'x-content-type-options': 'nosniff',
      },
    })
    : absent()
}

let cropOf = async (req: Request) => {
  if (req.headers.get('content-type') != PNG) return
  let bytes = await holding(bodyOf(req), LIMIT)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    return
  }
  let size = sizeOf(bytes)
  if (size?.w == CROP && size.h == CROP && !await broken(bytes, PNG)) {
    return bytes
  }
}

/** Replace or remove the caller's picture. A failed write leaves the previous crop in place. */
export let changePicture = async (
  req: Request,
  dir: People,
  files: Store,
  person: string | null,
  origin: string,
): Promise<Response> => {
  if (!['PUT', 'DELETE'].includes(req.method)) {
    return new Response(null, { status: 405, headers: PRIVATE })
  }
  if (!person || req.headers.get('origin') != origin) {
    return new Response(null, { status: 403, headers: PRIVATE })
  }
  let bytes = req.method == 'PUT' ? await cropOf(req) : undefined
  if (req.method == 'PUT' && !bytes) {
    return new Response(null, { status: 400, headers: PRIVATE })
  }
  let old = await pictureVersion(dir, person)
  if (!bytes && !old) {
    return new Response(null, { status: 204, headers: PRIVATE })
  }
  let version = bytes && mint()
  if (version && bytes) await files.put(key(person, version), bytes)
  // Do not delete the new object if acknowledgement is lost: the write may have committed.
  await dir.stamp({
    entities: [{
      entity: { eid: person },
      $was: { profile_picture: { version: old ? token(old) : null } },
      profile_picture: version ? { version } : null,
    }],
  }, { 'x-yak-person': person, 'x-yak-role': 'owner' })
  if (old) await files.delete(key(person, old))
  return new Response(null, { status: 204, headers: PRIVATE })
}
