import { contentType } from '@yaks/blob/identify'
import { type Bucket, patient } from '@yaks/blob/object'
import {
  hasPosterFrame,
  type PosterStore,
  type QueuePoster,
  uploadKey,
} from './blob-posters.ts'

export const VIDEO_POSTERS = '/api/video-posters'
const sampleSize = 4100
const compiled = '__packages/'
const afterCompiled = '__packages0'

type Entry = {
  key: string
  size: number
  mime?: string
  pending?: boolean
  error?: string
}
export type PosterPage = {
  next: string | null
  scanned: number
  videos: Entry[]
}

// Media takes seconds to frame each video, so a request only queues the
// page's videos without a frame and the poster workflow makes them.
export let backfill = async (
  bucket: Pick<Bucket, 'list' | 'get'>,
  store: PosterStore,
  queue: QueuePoster,
  cursor: string | undefined,
  failed: (entry: Entry, error: unknown) => void,
  pageSize = 96,
): Promise<PosterPage> => {
  let page = await patient(() =>
    bucket.list({
      prefix: '',
      limit: Math.max(1, Math.min(96, Math.trunc(pageSize) || 96)),
      ...cursor == afterCompiled ? { startAfter: afterCompiled } : { cursor },
    })
  )
  // Compiled public modules occupy a contiguous range of keys.
  let nextPage = page.objects.at(-1)?.key.startsWith(compiled)
    ? afterCompiled
    : page.cursor
  let videos: Entry[] = []
  let entries = page.objects.filter(({ key }) => uploadKey.test(key))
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
        if (!await hasPosterFrame(store, key)) {
          await queue({ key, mime })
          entry.pending = true
        }
        videos.push(entry)
      } catch (error) {
        failed(entry, error)
        entry.error = String(error)
        videos.push(entry)
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, scan))
  return {
    next: page.truncated ? nextPage ?? null : null,
    scanned: entries.length,
    videos,
  }
}
