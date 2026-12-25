import type { Handler, Handlers } from '@yaks/effects'
import { type Clock, system, turns } from '@yaks/fp'
import { type Graph, signed } from '@yaks/graph'
import { Busy, CallError } from '@yaks/tools/errors'
import { embedFace, unusableFace } from './embed.ts'
import {
  imported,
  indexing,
  indexPage,
  indexPhoto,
  indexRequest,
} from './index.ts'
import type { Access } from './photo.ts'
import { scanPhoto } from './scan.ts'
import { linkCopies } from './copies.ts'

const PAGE = 32

/** Record final outcomes on the job. Unexpected failures also reach the pool. */
let reported = (run: Handler): Handler => async (event, tx, write, attempt) => {
  if (!event.comp) return
  let { entity } = event
  let [job] = await tx.get([entity.eid], ['completed', 'failed'])
  if (job?.completed || job?.failed) return
  try {
    await run(event, tx, write, attempt)
  } catch (error) {
    if (error instanceof CallError) {
      await write([{ entity, failed: { reason: error.message } }])
      return
    }
    if (attempt?.last()) {
      await write([{
        entity,
        failed: {
          reason: 'Face inference failed. Submit the job again to retry.',
        },
      }])
    }
    throw error
  }
}

/** Whose turn it is at the inference service, and when it is next free. */
export type Pace = {
  take: ReturnType<typeof turns>
  ready: number
}

/** A pace of its own, for a host that makes these handlers once a run to keep
 * between runs. */
export let pacing = (clock: Clock = system): Pace => ({
  // These jobs can run in distinct alarm events. Each waits on its own
  // timer. A photo's bounded inference rounds can together take over 60 s.
  take: turns(clock, 1000, 8 * 60_000),
  ready: 0,
})

/** Run face inference from the store's durable effects queue. */
export let effects = (
  { graph }: { graph: Graph },
  { access, clock = system, pace = pacing(clock) }: {
    access?: Access
    clock?: Clock
    pace?: Pace
  } = {},
): Handlers => {
  if (!access) return {}
  let paced = (run: Handler): Handler =>
    reported(async (event, tx, write, attempt) => {
      let turn = pace.take()
      try {
        await turn.ready
        let wait = pace.ready - clock.now()
        if (attempt?.defer && wait > 0) {
          await attempt.defer(wait)
          return
        }
        await run(event, tx, write, attempt)
      } catch (error) {
        if (!(error instanceof Busy) || !attempt?.defer) throw error
        pace.ready = clock.now() + error.after
        await attempt.defer(error.after)
      } finally {
        turn.end()
      }
    })
  return {
    face_scan_work: paced(async ({ entity, comp, actor }, _tx, write) => {
      let at = await access({ entity, $actor: actor }, graph)
      let rows = await scanPhoto(graph, at, String(comp!.photo))
      await write(signed([...rows, { entity, completed: {} }], actor ?? null))
    }),
    face_embed_work: paced(async ({ entity, comp, actor }, _tx, write) => {
      let row = await embedFace(
        graph,
        () => access({ entity, $actor: actor }, graph),
        String(comp!.face),
        comp!.authorized,
      )
      let job = { entity, completed: {} }
      await write(signed(
        row ? [row, job] : [{ ...job, content: { body: unusableFace } }],
        actor ?? null,
      ))
    }),
    face_index_work: paced(async ({ entity, comp, actor }, _tx, write) => {
      let at = await access({ entity, $actor: actor }, graph)
      let photo = String(comp!.photo)
      let done = await imported(graph, at, photo, comp!.authorized)
      let index = !done || comp!.copies === true
        ? await indexing(at)
        : undefined
      let rows = done ? [] : await indexPhoto(graph, at, photo, index!)
      let copies = comp!.copies === true
        ? await index!.search(() => linkCopies(graph, at, photo, index!.has))
        : []
      await write(
        signed([...rows, ...copies, { entity, completed: {} }], actor ?? null),
      )
    }),
    face_index_expand: reported(async (event, _tx, write, attempt) => {
      if (!attempt?.defer) {
        throw new Error('Face indexing requires an effects queue')
      }
      let { entity, comp, actor } = event
      let at = await access({ entity, $actor: actor }, graph)
      await indexing(at)
      let after = comp!.after as string | undefined
      let copies = comp!.copies === true
      let photos = await indexPage(graph, at, PAGE, after, copies)
      let more = photos.length == PAGE
      await write(signed([
        ...photos.map(({ entity: photo }) =>
          indexRequest(entity.eid, photo.eid, {
            batch: entity.eid,
            ...copies ? { copies } : {},
          })
        ),
        more
          ? { entity, face_index_batch: { after: photos.at(-1)!.entity.eid } }
          : { entity, completed: {} },
      ], actor ?? null))
      if (more) await attempt.defer(1)
    }),
  }
}
