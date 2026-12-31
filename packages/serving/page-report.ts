// What breaks in the platform's own pages: the reporter (@yaks/tracker/page),
// named first in every page's head (sheets.ts `links`), posts here, at the
// apex's `/api/report`, and each break enters the tracker as a platform
// defect tagged with the page it happened on and the browser that sent it
// (`agent`, its user agent, as the box's door tags it). An app's page runs the
// same reporter and @yaks/tracker/report reads both, but reports to its own door (apps.ts),
// where the break is the app's and its owner's to fix.
//
// Every defect notifies, so only what our own scripts threw is filed. Each
// script a platform page runs is served from the apex, its inline ones in the
// page itself, so a break is ours when its stack has a frame there and a page
// there sent it. An extension's frames are on its own scheme, a
// muted "Script error." is a script from another origin by the browser's own
// rule, and a post no page of ours made is a stranger's: each is answered as
// if filed and dropped. The iOS shell (native/report.ts) is ours whole and
// reports here from no page: its report names it (`type` shell, `tags` its
// variant), is tagged as it says, and names the commit it was published from. A repeat of a break is one more occurrence of its bug
// in the tracker, which groups it (@yaks/tracker `faultKey`) and notifies once.
import { type Break, door, flood, pageAttempt } from '@yaks/tracker/report'
import { caught, defect, trailed } from '@yaks/workerd/defects'
import { fromOurs, type Host, onApex } from '@yaks/platform/host'
import { reportInteractions } from '@yaks/tracker/interaction-report'
import { INTERACTION_PATH } from '@yaks/timing/interaction'
import { classed, isPerson } from '@yaks/visits/visitor'
import { reportAudience } from '@yaks/tracker/report-audience'
import { bearing } from '@yaks/platform/routes'
import { CHECK } from '@yaks/browser/checking'
import { arrival, checked } from '@yaks/visits/platform-arrival'
import type { Bindings as Reporting } from '@yaks/workerd/defects'
import * as names from './interaction.ts'

/** What the report doors read of the host's bindings. */
export type PageReportEnv =
  & Host
  & Pick<Reporting, 'ERRORS' | 'ENVIRONMENT' | 'CF_VERSION_METADATA'>

/** Whom a report reached, as its host knows them. */
export type PageReportHost<E extends PageReportEnv> = {
  /** the person a request's session names, or null */
  person: (req: Request, env: E) => Promise<string | null>
  /** whether a person is a test account, whose visits are not counted */
  tested: (env: E, person: string) => Promise<boolean>
}

/** The doors a platform page's breaks and interactions are posted to. */
export type PageReports<E extends PageReportEnv> = {
  answer: (req: Request, env: E) => Promise<Response>
  interactions: (req: Request, env: E, app?: string) => Promise<Response>
}

let senders = { classed, own: bearing, check: CHECK }

/** Where a platform page posts what broke in it. */
export let PATH = '/api/report'

// Breaks a minute, all platform pages together.
let over = flood(60)

let ADDRESS = /\bhttps?:\/\/[^\s()<>"']+/g

/// spaceOf('https://yaks.app/manage/tovar/connections#gmail-mailbox') -> 'tovar'
/// spaceOf('/login') -> undefined
/** The space a platform page manages, as its address names it. */
export let spaceOf = (page: string): string | undefined =>
  URL.parse(page, 'https://yaks.app')?.pathname.match(/^\/manage\/([^/]+)/)
    ?.[1]

/** Whether our own scripts threw what a page reports: a frame of its stack on
 * the apex. */
export let ours = (
  { message, stack }: { message: string; stack: string },
  env: Host = {},
): boolean =>
  message != 'Script error.' &&
  (stack.match(ADDRESS) ?? []).some((at) => onApex(at, env))

/** The iOS shell's report (native/report.ts): what it says of itself. */
let shell = ({ request, tags }: Break) =>
  request.startsWith('shell ') && tags?.variant ? tags : null

let pageTimings = {
  page_operation: /^(?:GET|HEAD) (?:open|refresh|line|counts)$/,
  page_headers_ms: /^\d{1,9}$/,
  page_wait_ms: /^\d{1,9}$/,
  page_body_ms: /^\d{1,9}$/,
  page_ray: /^[0-9a-f]{16}(?:-[A-Z]{3})?$/,
  page_server_timing:
    /^[\w-]+;dur=\d+(?:\.\d+)?(?:, [\w-]+;dur=\d+(?:\.\d+)?)*$/,
}

let timingOf = ({ mechanism, tags }: Break) => {
  if (mechanism != 'wrapper' || !tags) return
  let attempt = pageAttempt(tags.page_request, tags.page_retry)
  if (!attempt) return
  return {
    ...attempt,
    ...Object.fromEntries(
      Object.entries(pageTimings).flatMap(([key, shape]) =>
        tags[key] && shape.test(tags[key]) ? [[key, tags[key]]] : []
      ),
    ),
  }
}

/** File what a platform page, or the iOS shell, says broke, by the rules
 * every page's report door keeps (@yaks/tracker/report `door`), a no one of
 * our doors meant being no break (`meant`). What no page of ours
 * sent, or our scripts did not throw, is not ours (`ours`). A failure a door
 * of ours already filed, and named in its answer, gets the page's trail. */
let answering = <E extends PageReportEnv>(
  { person: personOf }: PageReportHost<E>,
): PageReports<E>['answer'] =>
(req, env) => {
  let page = fromOurs(req, env)
  let viewer: Promise<string | null> | undefined
  return door({
    ...reportAudience(req, 'platform', senders),
    file: async (broke) => {
      let said = shell(broke)
      if (!(said || page && ours(broke, env)) || over('platform')) return
      let { request, message, stack, cause, mechanism, breadcrumbs, agent } =
        broke
      let { commit, ...tags } = said ?? {}
      let at = request.slice(request.indexOf(' ') + 1)
      // Whom it reached, and the space whose page it was, so support reads
      // what a person met by either (@yaks/tracker people.ts).
      let person = await (viewer ??= personOf(req, env))
      defect(Object.assign(Error(message), { stack, cause }), {
        ...tags,
        ...timingOf(broke),
        request,
        page: at,
        agent,
        user_id: person,
        space: spaceOf(at),
      }, {
        commit: commit ?? broke.deployment,
        page: { mechanism, breadcrumbs, version: broke.version ?? undefined },
      })
    },
    // A failure a door of ours filed and its answer named: the page's trail
    // joins that occurrence, which has none of its own.
    trail: ({ filed, breadcrumbs }) => {
      if (page && breadcrumbs && !over('platform')) {
        trailed(filed, breadcrumbs)
      }
    },
  })(req)
}

/** The platform's own interaction batches, from its browser pages, and an
 * app page's, `app` naming it as `space/app`. */
let interacting = <E extends PageReportEnv>(
  { person: personOf, tested }: PageReportHost<E>,
): PageReports<E>['interactions'] =>
async (req, env, app) => {
  let { ERRORS } = env
  if (
    req.method != 'POST' || !ERRORS || env.ENVIRONMENT == 'staging' ||
    !fromOurs(req, env) || !isPerson(req) ||
    checked(arrival(req))
  ) return new Response(null, { status: 204 })
  let person = await personOf(req, env)
  if (
    person &&
    await tested(env, person)
  ) return new Response(null, { status: 204 })
  let opened = new URL(req.url).searchParams.has('open')
  let referer = URL.parse(req.headers.get('referer') ?? '')
  let page = referer
    ? names.pageKind(referer.pathname, referer.searchParams.has('app'))
    : 'other'
  return reportInteractions(req, {
    names,
    sink: (rows) => ERRORS.send(rows),
    environment: 'production',
    commit: env.CF_VERSION_METADATA?.id,
    ...app ? { app } : {},
    ...opened
      ? {
        opened: {
          person,
          page: app && page != 'app-data' && page != 'app-inspect'
            ? 'app'
            : page,
        },
      }
      : {},
    failed: (error) => caught(error, { request: INTERACTION_PATH }),
  })
}

/** The report doors over what a host knows of a person. */
export let pageReports = <E extends PageReportEnv>(
  host: PageReportHost<E>,
): PageReports<E> => ({
  answer: answering(host),
  interactions: interacting(host),
})
