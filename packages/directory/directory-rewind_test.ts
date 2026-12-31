import { memoryBucket } from '@yaks/blob/memory'
import {
  REGIONAL_LEASE_MS,
  type RegionalCopySnapshot,
  RegionalServingCopy,
} from '@yaks/durable-object/regional-serving-copy'
import { handoff } from '@yaks/durable-object/rewind'
import { ServingCopy } from '@yaks/durable-object/serving-copy'
import {
  RegionalAuthority,
  type RegionalJournal,
} from '@yaks/serving/regional-route'
import { clock, equal, ok, test, throws } from '@yaks/testing'
import {
  CARRIED_WAIT,
  directoryRewind,
  LATE_WAIT,
  type RestoreMark,
} from './directory-rewind.ts'

type File = {
  revision: number
  leases?: RegionalJournal
  mark: RestoreMark | null
}

let ID = '00000000-0000-4000-8000-000000000001'

// A directory's file, the copies that heard from it, and the bucket. `start`
// is an instance over the file as it stands; a restore puts the file back to
// a bookmark and its instance never runs again.
let platform = () => {
  let time = clock(1_000_000)
  let { bucket, held } = memoryBucket()
  let kept = handoff(bucket, 'yak/platform')
  let file: File = { revision: 3, mark: null }
  let files = new Map([['point', structuredClone(file)]])
  let copy = new ServingCopy({
    persistence: { read: () => undefined, write: () => {} },
  })
  let snapshot: RegionalCopySnapshot | undefined
  let regional = new RegionalServingCopy({
    persistence: { read: () => snapshot, write: () => {} },
    clock: time,
  })
  let authority = () =>
    new RegionalAuthority({
      read: () => file.leases,
      write: (leases) => void (file.leases = leases),
      committed: () => file.revision,
      door: () => ({
        regionalRead: () => Promise.resolve(null),
        regionalPublish: (...args) =>
          Promise.resolve(regional.publish(...args)),
        regionalInvalidate: (epoch) =>
          Promise.resolve(regional.invalidate(epoch)),
      }),
      clock: time,
    })
  let failures: string[] = []
  let works: Promise<void>[] = []
  let moves = { fail: false }
  let start = (from: Pick<typeof bucket, 'get'> = bucket) =>
    directoryRewind({
      bucket: { ...bucket, ...from },
      name: 'yak/platform',
      clock: time,
      confirming: (work) => work(),
      mark: () => file.mark,
      keep: (mark) => Promise.resolve(void (file.mark = mark)),
      epoch: () => file.leases?.epoch ?? 0,
      fence: async (write) => {
        await authority().fence()
        return await write(copy.begin(file.revision, 'withheld'))
      },
      stand: ({ revision, epoch }, mark) => {
        file.revision = Math.max(revision, file.revision)
        if (!mark) return
        file.leases = {
          epoch: Math.max(epoch ?? 0, file.leases?.epoch ?? 0),
          until: {},
        }
        file.mark = mark
      },
      current: () => {
        // Every bookmark is a new name.
        let name = files.has('before') ? `before-${files.size}` : 'before'
        files.set(name, structuredClone(file))
        return Promise.resolve(name)
      },
      move: (bookmark) => {
        if (moves.fail) throw new Error('reset')
        file = structuredClone(files.get(bookmark)!)
        return Promise.resolve(new Response())
      },
      behind: (work) => void works.push(work),
      failed: (_, request) => void failures.push(request),
    })
  // A write, as the directory commits one.
  let write = () => {
    file.revision = copy.begin(file.revision, false)
    copy.finish(file.revision)
    return file.revision
  }
  return {
    time,
    bucket,
    held,
    kept,
    copy,
    regional,
    authority,
    failures,
    behind: () => Promise.all(works),
    moves,
    start,
    write,
    file: () => file,
  }
}

let ask = { id: ID, bookmark: 'point', by: 'ada' }

test('a restored directory stands above every revision it gave out', async () => {
  let p = platform()
  p.write()
  let ahead = p.write()
  await p.start().restore(ask)
  ok(p.file().revision < ahead)
  let next = p.start()
  await next.settle()
  let { revision } = p.file()
  ok(revision > ahead)
  equal(p.copy.settle(p.copy.revision, revision), true)
  ok(p.copy.current(revision))
  ok(p.write() > revision)
  // The way back is outside the file that moved.
  equal((await next.all()).map(({ from, to, by }) => ({ from, to, by })), [
    { from: 'before', to: 'point', by: 'ada' },
  ])
  equal((await next.done(ID))?.from, 'before')
})

test('a regional copy drops its lease at a restore and fills from the restored directory', async () => {
  let p = platform()
  let page = (body: string) =>
    p.authority().publish('weur', p.file().revision, 'page', body)
  p.write()
  equal(await page('first'), true)
  await p.authority().fence()
  p.write()
  equal(await page('after the point'), true)
  await p.start().restore(ask)
  await throws(() => p.regional.read('page'))
  await p.start().settle()
  equal(await page('restored'), true)
  equal(p.regional.read('page').body, 'restored')
  ok(p.regional.read('page').until <= p.time.now() + REGIONAL_LEASE_MS)
})

test('a restore cut off before the file moved leaves the directory as it was', async () => {
  let p = platform()
  let stood = p.write()
  p.moves.fail = true
  await throws(() => p.start().restore(ask), /reset/)
  let next = p.start()
  await next.settle()
  equal(p.file().revision, stood)
  equal(await next.done(ID), null)
})

test('a start the bucket does not answer takes a revision above every one given', async () => {
  let p = platform()
  p.write()
  let ahead = p.write()
  await p.start().restore(ask)
  let settling = p.start({ get: () => new Promise<never>(() => {}) }).settle()
  await p.time.advance(CARRIED_WAIT)
  await settling
  let { revision } = p.file()
  ok(revision > ahead)
  equal(p.failures, [])
  await p.time.advance(LATE_WAIT)
  await p.behind()
  equal(p.failures, ['read directory restore'])
  // The start after it finds the restore, and never goes back.
  await p.start().settle()
  equal([p.file().revision, p.file().mark?.id], [revision, ID])
})

test('a late answer is reported only when the start needed it', async () => {
  let late = async (
    answer: (p: ReturnType<typeof platform>) => Promise<void> | void,
  ) => {
    let p = platform()
    let stood = p.write()
    let go = Promise.withResolvers<void>()
    let settling = p.start({
      get: async (...args) => {
        await go.promise
        await answer(p)
        return await p.bucket.get(...args)
      },
    }).settle()
    await p.time.advance(CARRIED_WAIT)
    await settling
    ok(p.file().revision > stood)
    go.resolve()
    await p.behind()
    return p.failures
  }
  equal(await late(() => {}), [])
  equal(await late((p) => p.kept.close(ID)), ['read directory restore'])
  equal(
    await late(() => {
      throw new Error('denied')
    }),
    ['read directory restore'],
  )
})

test('the way back restores the rows a restore lost, above both', async () => {
  let p = platform()
  p.write()
  await p.start().restore(ask)
  let next = p.start()
  await next.settle()
  let after = p.write()
  let back = '00000000-0000-4000-8000-000000000002'
  await next.restore({ id: back, bookmark: 'before', by: 'ada' })
  equal(p.file().mark, { id: ID })
  await p.start().settle()
  ok(p.file().revision > after)
  equal(p.file().mark?.id, back)
})

test('a restore cut off while it was kept never holds a later start', async () => {
  let p = platform()
  let ahead = p.write()
  p.held.set(
    '.store-rewinds/yak/platform',
    new TextEncoder().encode(JSON.stringify({ id: ID, pages: 0 })),
  )
  await p.start().settle()
  ok(p.file().revision > ahead)
})

test('an ordinary start changes nothing', async () => {
  let p = platform()
  let stood = structuredClone(p.file())
  await p.start().settle()
  equal(p.file(), stood)
})

test('a directory not yet reconciled answers nobody until it is', async () => {
  let p = platform()
  let stood = p.write()
  await p.kept.close(ID)
  let start = p.start()
  await throws(() => start.settle(), /not yet reconciled/)
  await throws(() => start.settle(), /not yet reconciled/)
  equal(p.file().revision, stood)
  await p.kept.save(ID, (async function* () {})())
  await start.settle()
  ok(p.file().revision > stood)
})
