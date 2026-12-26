// Giving a number back: carrier work stays in the graph through timeouts and
// restarts, and a wake tries it again until the carrier confirms.
import { type Bundle, token } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { Unsent } from '@yaks/host/senders'
import { line as q } from '@yaks/query'
import { caught } from '@yaks/workerd/defects'
import { idOf, type Keeping } from './number-host.ts'
import { released } from './number-tools.ts'
import { SHUT, syncVoice } from './number-voice.ts'
import { CallStopError, type Ways } from './numbers.ts'

type Release = {
  line: string
  at: string
  permanent: boolean
  stopped_in?: string
  stopped_out?: string
  reported?: string
}

let eidOf = (line: string) => derivedEid(`phone-release|${line}`)
let nowOf = (host: Keeping): Date => new Date(host.clock?.now() ?? Date.now())

export let releaseWork = (
  line: string,
  permanent: boolean,
  now: Date,
): Bundle => ({
  entity: { eid: eidOf(line) },
  phone_release: {
    line,
    at: now.toISOString(),
    permanent,
    reported: null,
    ...permanent ? {} : { stopped_in: null, stopped_out: null },
  },
  wake: {
    at: new Date(now.getTime() + 60_000).toISOString(),
    every: '1m',
    note: 'Finish releasing a phone number',
  },
})

let read = async (host: Keeping, eid: string) => {
  let [row] = await host.query(q`.entity.eid=${eid}&?phone_release`)
  return row?.phone_release as Release | undefined
}

export let returning = async (host: Keeping, line: string): Promise<boolean> =>
  !!(await read(host, eidOf(line)))?.permanent

let bothStopped = (work: Release) => work.stopped_in && work.stopped_out

let describeCalls = (work?: Release) => {
  if (!work || bothStopped(work)) {
    return 'Incoming and outgoing calls have stopped.'
  }
  let incoming = work.stopped_in
    ? 'Incoming calls have stopped.'
    : 'Incoming calls should stop shortly.'
  let outgoing = work.stopped_out
    ? 'Outgoing calls have stopped.'
    : 'Outgoing calls should stop shortly.'
  return `${incoming} ${outgoing} We will retry automatically.`
}

export let releaseStatus = async (
  host: Keeping,
  line: string,
): Promise<{ calls: string; returning: boolean }> => {
  let work = await read(host, eidOf(line))
  return { calls: describeCalls(work), returning: !!work?.permanent }
}

let retire = async (host: Keeping, work: Release) => {
  let id = idOf(work.line)
  let line = await host.line(id)
  if (work.permanent) {
    if (line) await released(host, line)
    await host.purge([id])
    await host.finishLine?.(id)
    return
  }
  if (!line?.trashed) return
  try {
    await syncVoice(host, line, SHUT)
  } finally {
    let standing = await host.directory.heldLine(line.number)
    if (standing?.line.eid == id && !standing.line.trashed) {
      await syncVoice(
        host,
        standing.line,
        await host.ways(line.space, nowOf(host)),
      )
    }
  }
}

let current = (work: Release) => ({
  phone_release: { permanent: token(work.permanent), at: token(work.at) },
})

let patch = async (
  host: Keeping,
  eid: string,
  work: Release,
  change: Partial<Bundle>,
) => {
  try {
    await host.stamp({
      entities: [{ entity: { eid }, $was: current(work), ...change }],
    })
  } catch (error) {
    if (!(error instanceof Stale)) throw error
  }
}

let failures = (error: unknown): unknown[] =>
  error instanceof AggregateError ? error.errors.flatMap(failures) : [error]

// A permanent return can take over a trash retry before calls have stopped.
// Keep restricting them if the carrier still holds the DID after cancellation.
let stillStopping = async (host: Keeping, work: Release): Promise<{
  stopped?: Ways
  errors?: unknown[]
}> => {
  if (!work.permanent || bothStopped(work)) return {}
  let line = await host.line(idOf(work.line))
  if (!line || line.returned) return {}
  return await syncVoice(host, line, SHUT).then(
    () => ({ stopped: { in: true, out: true } }),
    (error) => ({
      stopped: error instanceof CallStopError ? error.stopped : undefined,
      errors: failures(error),
    }),
  )
}

let retrying = async (
  host: Keeping,
  eid: string,
  work: Release,
  error: unknown,
  now: Date,
) => {
  if (error instanceof Stale) return
  let { stopped, errors = [] } = error instanceof CallStopError
    ? { stopped: error.stopped }
    : await stillStopping(host, work)
  let reasons = [...failures(error), ...errors]
  let slow = reasons.every((e) => e instanceof Unsent)
  let due = now.getTime() - Date.parse(work.at) >= 3_600_000
  let report = !work.reported && (due || !slow)
  let at = nowOf(host).toISOString()
  let progress = {
    ...stopped?.in && !work.stopped_in ? { stopped_in: at } : {},
    ...stopped?.out && !work.stopped_out ? { stopped_out: at } : {},
    ...report ? { reported: at } : {},
  }
  if (report) {
    caught(
      slow
        ? new Error(
          'The phone company has not finished releasing the number for an hour',
          { cause: error },
        )
        : errors.length
        ? new AggregateError(
          reasons,
          'The phone company could not release the number',
        )
        : error,
      { request: 'finish phone release' },
    )
  }
  if (Object.keys(progress).length) {
    await patch(host, eid, work, { phone_release: progress })
  }
}

export let finishRelease = async (
  host: Keeping,
  eid: string,
  now: Date = nowOf(host),
): Promise<boolean> => {
  let work = await read(host, eid)
  if (!work) return true
  try {
    await retire(host, work)
  } catch (error) {
    await retrying(host, eid, work, error, now)
    return false
  }
  await patch(host, eid, work, { tombstone: {} })
  return true
}

export let stopCalls = (host: Keeping, line: string): Promise<boolean> =>
  finishRelease(host, eidOf(line))

/** Keep a permanent return for the wake, carrying over any work to stop calls. */
export let returnWork = async (
  host: Keeping,
  line: string,
): Promise<Bundle[]> => {
  let work = await read(host, eidOf(line))
  return work?.permanent ? [] : [releaseWork(line, true, nowOf(host))]
}

export let returnNumber = async (
  host: Keeping,
  line: string,
): Promise<boolean> => {
  let entities = await returnWork(host, line)
  if (entities.length) await host.stamp({ entities })
  if (await stopCalls(host, line)) return true
  let standing = await host.line(line)
  return !standing || !!standing.returned
}
