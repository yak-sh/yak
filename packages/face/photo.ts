import type { Opened } from '@yaks/blob'
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import type { Detection } from './geometry.ts'
import { type Photo, PHOTO_LIMIT, type Photos } from './protocol.ts'

/** The app host lends its scoped blob store, reader and paid inference. */
export type FaceStore = {
  photos: Photos
  read: ReadOpts
  photo: (eid: string) => Promise<Photo | null>
  open: (eid: string) => Promise<Opened | null>
  thumbnail?: (eid: string) => Promise<
    {
      data: Uint8Array
      width: number
      height: number
      channels: number
    } | null
  >
  /** A signed image source when direct resizing cannot take the original. */
  prepare?: (
    eid: string,
    size: number,
    mime?: string,
  ) => Promise<URL | undefined>
  keep: (address: string, bytes: Uint8Array) => Promise<void>
  /** An authenticated human, distinct from an app's own workflow actor. */
  person?: string
  app?: string
  recognition?: () => Promise<
    {
      get: (eid: string) => Float32Array | null
      /** which of these faces have a vector, for work done away from the
       * index */
      has: (eids: string[]) => Promise<Set<string>>
      search: <T>(run: () => T) => T
      keep: (vectors: Map<string, Float32Array>) => Promise<Set<string>>
      drop: (eid: string) => void
    } | undefined
  >
}

export type Access = (
  call: Bundle,
  graph: Graph,
) => Promise<FaceStore>

export type Face = Detection & { photo: string }
export let source = async (
  graph: Graph,
  at: FaceStore,
  eid: string,
): Promise<Photo> => {
  let [row] = await graph.get([eid], ['artifact', 'blob'], at.read)
  if (!row?.blob && !row?.artifact) {
    throw new CallError(
      'photo',
      'Choose a photo already uploaded to this app or upload it again',
    )
  }
  let photo = await at.photo(eid)
  if (!photo) {
    throw new CallError(
      'photo',
      'Upload the photo again to restore its missing bytes',
    )
  }
  let mime = (row.artifact as Comp | undefined)?.media_type
  let source = await at.prepare?.(
    eid,
    photo.size,
    typeof mime == 'string' ? mime : undefined,
  )
  if (source) return { ...photo, source }
  if (photo.size < 1 || photo.size > PHOTO_LIMIT) {
    throw new CallError('photo', 'Upload a smaller JPEG or WebP and try again')
  }
  return photo
}

/** The refusal of recognition in a space that has not enabled it. */
export let off = (): CallError =>
  new CallError(
    'disabled',
    'Face recognition is off for this space',
    'space_set(face_recognition: true) asks a space owner to approve turning ' +
      'it on, with its terms.',
  )
