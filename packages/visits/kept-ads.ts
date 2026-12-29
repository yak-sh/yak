// Ad reports read from the directory, refreshed on demand without waiting
// for a network. A guarded attempt also limits retries across isolates.
import { type Clock, deadline, system } from '@yaks/fp'
import { type Bundle, derivedEid, type Eid, Stale, token } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { background, caught } from '@yaks/workerd/defects'
import type { AdReport } from './ad-report.ts'

let EVERY = 5 * 60_000
let WAIT = 12_000

type Saved = Pick<AdReport, 'at' | 'failed'> & {
  ads?: AdReport['ads']
  tried: string
}

type Store = {
  query: (q: Built) => Bundle[] | Promise<Bundle[]>
  book?: (rows: Bundle[]) => Promise<void>
}

type Source = Pick<AdReport, 'network' | 'title'> & {
  /** The connection and its current owner and space identify its report. */
  key: string
  read: () => Promise<Pick<AdReport, 'ads'>>
}

let take = async (
  book: (rows: Bundle[]) => Promise<void>,
  eid: Eid,
  saved: Saved | undefined,
  tried: string,
) => {
  try {
    await book([{
      entity: { eid },
      $was: saved
        ? { ad_report: { tried: token(saved.tried) } }
        : { entity: { eid: null } },
      ad_report: { tried },
    }])
    return true
  } catch (e) {
    if (e instanceof Stale) return false
    throw e
  }
}

let refresh = async (
  book: (rows: Bundle[]) => Promise<void>,
  eid: Eid,
  saved: Saved | undefined,
  source: Source,
  time: Clock,
) => {
  let tried = new Date(time.now()).toISOString()
  if (!await take(book, eid, saved, tried)) return
  let result: Bundle['ad_report']
  try {
    let read = await deadline(
      source.read(),
      { clock: time, wait: WAIT },
      null,
      `${source.title} ads`,
    )
    if (!read) throw Error(`${source.title} ads did not answer in time`)
    result = {
      at: new Date(time.now()).toISOString(),
      ads: read.ads,
      failed: null,
    }
  } catch (e) {
    caught(e, { request: `refresh ${source.title} ads` })
    result = { failed: `${source.title}'s numbers could not be refreshed.` }
  }
  await book([{
    entity: { eid },
    $was: { ad_report: { tried: token(tried) } },
    ad_report: result,
  }])
}

/** The last successful ad report for this source. Missing and stale reports
 * trigger one retained refresh; a failed refresh leaves the numbers intact. */
export let keptAds = async (
  store: Store,
  source: Source,
  time: Clock = system,
  hold: (work: Promise<void>) => void = background,
): Promise<AdReport> => {
  let eid = derivedEid(`ad_report|${source.network}|${source.key}`)
  let [row] = await store.query(line`.entity.eid=${eid}&.ad_report`)
  let saved = row?.ad_report as Saved | undefined
  if (store.book && (!saved || time.now() - Date.parse(saved.tried) >= EVERY)) {
    hold(
      refresh(store.book, eid, saved, source, time).catch((e) => {
        if (!(e instanceof Stale)) caught(e, { request: 'keep ad report' })
      }),
    )
  }
  return {
    network: source.network,
    title: source.title,
    ads: saved?.ads ?? [],
    at: saved?.at,
    failed: saved?.failed,
  }
}
