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
// A cursor of ours resumes after a key; any other is the bucket's own.
const after = (key: string) => '>' + key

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
export type Clock = { now: () => number; budget: number }

// Media takes seconds to frame each video, so a request only queues the
// page's videos without a frame and the poster workflow makes them. Bucket
// reads can still be slow, so a request stops taking keys once its budget is
// spent, well inside the gateway's deadline, and its next resumes after the
// last key it took.
export let backfill = async (
  bucket: Pick<Bucket, 'list' | 'get'>,
  store: PosterStore,
  queue: QueuePoster,
  failed: (entry: Entry, error: unknown) => void,
  { cursor, limit = 96 }: { cursor?: string; limit?: number } = {},
  clock: Clock = { now: Date.now, budget: 20_000 },
): Promise<PosterPage> => {
  let page = await patient(() =>
    bucket.list({
      prefix: '',
      limit: Math.max(1, Math.min(96, Math.trunc(limit) || 96)),
      ...cursor?.startsWith('>') ? { startAfter: cursor.slice(1) } : { cursor },
    })
  )
  let until = clock.now() + clock.budget
  let videos: Entry[] = []
  let entries = page.objects.filter(({ key }) => uploadKey.test(key))
  let next = 0
  let scan = async () => {
    while (next < entries.length && (next == 0 || clock.now() < until)) {
      let { key, size } = entries[next++]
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
  let last = page.objects.at(-1)?.key
  return {
    next: next < entries.length
      ? after(entries[next - 1].key)
      : !page.truncated
      ? null
      // Compiled public modules occupy a contiguous range of keys.
      : last?.startsWith(compiled)
      ? after('__packages0')
      : page.cursor ?? null,
    scanned: next,
    videos,
  }
}
