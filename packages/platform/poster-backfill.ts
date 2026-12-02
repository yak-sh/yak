import { contentType } from '@yaks/blob/identify'
import { type Bucket, patient } from '@yaks/blob/object'
import {
  type Media,
  posterFrame,
  posterKey,
  type PosterStore,
  PosterTooLarge,
} from './blob-posters.ts'

export const VIDEO_POSTERS = '/api/video-posters'
const sampleSize = 4100
const blobKey = /^(.+\/blobs\/)[0-9a-f]{64}$/

type Entry = { key: string; size: number; mime?: string; error?: string }
export type PosterPage = {
  next: string | null
  scanned: number
  videos: Entry[]
}

export let backfill = async (
  bucket: Pick<Bucket, 'list' | 'get'>,
  store: PosterStore,
  media: Media,
  cursor: string | undefined,
  failed: (entry: Entry, error: unknown) => void,
): Promise<PosterPage> => {
  let page = await patient(() => bucket.list({ prefix: '', cursor, limit: 96 }))
  let videos: Entry[] = []
  let entries = page.objects.filter(({ key }) => blobKey.test(key))
  let next = 0
  let scan = async () => {
    for (let item; (item = entries[next++]);) {
      let { key, size } = item
      let entry: Entry = { key, size }
      try {
        let sample = await patient(() =>
          bucket.get(key, { range: { offset: 0, length: sampleSize } })
        )
        if (!sample) continue
        let mime = await contentType(
          new Uint8Array(await sample.arrayBuffer()),
          '',
          size <= sampleSize,
        )
        if (!mime.startsWith('video/')) continue
        entry.mime = mime
        let prefix = key.slice(0, -64)
        let poster = posterKey(prefix, key.slice(-64))
        await posterFrame(store, poster, media, () => store.open(key))
        videos.push(entry)
      } catch (error) {
        if (!(error instanceof PosterTooLarge)) failed(entry, error)
        entry.error = String(error)
        videos.push(entry)
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, scan))
  return {
    next: page.truncated ? page.cursor ?? null : null,
    scanned: entries.length,
    videos,
  }
}
