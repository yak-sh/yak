/**
 * What a host lends the dashboard's door (./manage-door.ts).
 *
 * @module
 */
import type { LogoInput, LogoSize, openLogo } from '@yaks/blob/space-logo'
import type { ConnectionSignIn } from '@yaks/connections/connection-signin'
import type { Held } from '@yaks/dashboard/space-pages-view'
import type { Domain } from '@yaks/domains/pages'
import type { Bundle } from '@yaks/graph'
import type { Asking } from '@yaks/identity/asking'
import type { Sessions } from '@yaks/identity/session'
import type { Who } from '@yaks/platform/caller'
import type { Said } from '@yaks/platform/cookie'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Walk } from '@yaks/platform/platform-helpers'
import type { SpaceView, Talk } from '@yaks/platform/routes'
import type { toolkitCompiled } from '@yaks/release/compiler'
import type { fundSettings } from '@yaks/selling/sale-routes'
import type { Warming } from '@yaks/serving/app-warm'
import type { ChatPages } from './chat-page.ts'
import type { DashboardPage } from './dashboard-page.ts'
import type { Desk, DeskPage } from './desk-pages.ts'
import type { ManageReadsHost, Owner } from './manage-reads.ts'
import type { MatchesPage } from './matches-page.ts'
import type { sideAnswer } from './operator-matches-answer.ts'
import type { pageDoors } from './page-graph-door.ts'
import type { PageEnv, PageHost } from './page-graph-reads.ts'
import type { PageRequests } from './page-requests.ts'
import type { PersonReads } from './person-rows.ts'
import type { SettingsBody } from './settings-page.ts'
import type { StoreAnswers } from './store-answer.ts'
import type { TasksPage } from './tasks-page.ts'
import type { UpdatesPages } from './updates-pages.ts'
import type { VersionPage } from './version-page.ts'

/** What the door reads of its host's settings. */
export type ManageEnv =
  & Host
  & PageEnv
  & Parameters<typeof toolkitCompiled>[0]
  & {
    BLOBS: Parameters<typeof sideAnswer>[1]
  }

/** A space's page the dashboard draws itself. */
export type DeskView = Exclude<SpaceView, Talk | 'versions'>

/** Draws one page of a space's. */
export type SpaceDesk<E> = (
  req: Request,
  env: E,
  dir: Directory,
  space: Space,
  who: Owner,
  view: DeskView,
  options?:
    & Pick<DeskPage, 'donation' | 'peopleInvite' | 'peopleAsk' | 'status'>
    & { said?: Said },
) => Promise<Response>

/** The Operator's pages, over a host's stores. */
export type OperatorPages<E> =
  & UpdatesPages<E>
  & ChatPages<E>
  & Pick<StoreAnswers<E>, 'storeAnswer'>
  & {
    dashboardPage: DashboardPage<E>
    matchesPage: MatchesPage<E>
    versionPage: VersionPage<E>
    operatorAnswer: PageRequests<E>
    operatorBody: SettingsBody<E>
  }

/** What a host lends the dashboard's door: the packages' pages, reads and
 * writes, bound to its stores. */
export type ManageHost<E extends ManageEnv> =
  & ManageReadsHost<E>
  & Pick<Warming<E>, 'warmApp'>
  & Pick<
    PersonReads<E>,
    'dashboardApps' | 'listedApps' | 'personRows' | 'visitsRows'
  >
  & Pick<
    PageHost<E>,
    | 'connecting'
    | 'connectionsRow'
    | 'directoryAt'
    | 'peopleApply'
    | 'storeQuery'
  >
  & Pick<Sessions<E>, 'whoIs'>
  & Pick<Asking<E>, 'asking'>
  & Pick<ConnectionSignIn<E>, 'linkOwn'>
  & {
    /** the Operator's pages, loaded as one is first drawn */
    pages: () => Promise<OperatorPages<E>>
    /** the dashboard's own pages, loaded the same way */
    desk: () => Promise<Desk>
    /** the page graph's door (./page-graph-door.ts) */
    reachDoor: ReturnType<typeof pageDoors<E & PageEnv>>['reachDoor']
    tasksPage: TasksPage<E>
    /** keeps whether the person folded an app's side panel */
    sidecarFold: (
      req: Request,
      env: E,
      dir: Directory,
      person: string | null,
    ) => Promise<Response>
    /** the door of the drafts a settings form keeps */
    settingsDraft: (
      req: Request,
      dir: Directory,
      env: E,
      who: Owner,
    ) => Promise<Response>
    /** a softphone's sign-in page */
    numberLogin: (
      req: Request,
      env: E,
      dir: Directory,
      space: Space,
      person: string,
      line: string,
    ) => Promise<Response>
    /** one of an Update's own answers, or nothing for its page */
    shownAnswer: (
      req: Request,
      env: E,
      space: Space,
      who: Owner,
    ) => Promise<Response | null | undefined>
    /** starts a space's Operator ahead of a visit */
    woken: (env: E, space: string) => void
    /** starts it and loads its store for a conversation */
    prepared: (env: E, space: string) => void
    /** starts the Operator last noted for the person at a space's address */
    foreseen: (
      env: E,
      person: string,
      slug: string,
      start: (env: E, space: string) => void,
    ) => Promise<string | null>
    /** notes the space whose Operator the person reaches at an address */
    noting: (
      env: E,
      person: string,
      slug: string,
      space: string | null,
      said: Promise<string | null>,
    ) => void
    /** where an app stands with the gallery, in words, or nothing */
    gallery: (app: App) => string
    /** the browsers and machines registered with a space */
    machines: (
      env: E,
      space: string,
    ) => Promise<{ id: string; name: string; browser?: unknown }[]>
    /** a tool, called as the person */
    tool: (
      ctx: { env: E; dir: Directory; person: string },
      name: string,
      args: Record<string, unknown>,
    ) => Promise<unknown>
    /** the same, its refusal said as a page says one */
    pageTool: (
      env: E,
      dir: Directory,
      person: string,
    ) => (name: string, args: Record<string, unknown>) => Promise<unknown>
    /** the space a sign-up makes, made once */
    settle: (env: E, person: string) => Promise<{ slug: string }>
    /** the chat accounts a person can link */
    ownLinks: (env: E, rows: Bundle[]) => Promise<{ integration: string }[]>
    /** a space's keys as a file, for its owner */
    exportOf: (env: E, space: Space, who: Who) => Promise<Response | null>
    paymentDrawn: (
      env: E,
      dir: Directory,
      space: Space,
      person: string,
      view: 'selling' | 'billing',
    ) => Promise<Bundle[]>
    buyDomain: (
      env: E,
      req: Request,
      space: Space,
      form: FormData,
    ) => Promise<Response>
    renewDomain: (
      env: E,
      req: Request,
      space: Space,
      form: FormData,
    ) => Promise<Response>
    billedDomains: (
      env: E,
      dir: Directory,
      space: Space,
      walk: Walk,
    ) => Promise<Domain[]>
    spaceHeld: (
      env: E,
      dir: Directory,
      person: string,
      space: string,
      page: 'settings' | 'domains' | 'trash',
      query: string,
    ) => Promise<Held>
    fundSettings: (
      at: Omit<Parameters<typeof fundSettings>[0], 'env'> & { env: E },
      action: Parameters<typeof fundSettings>[1],
      draw: Parameters<typeof fundSettings>[2],
    ) => Promise<Response>
    logoed: (
      env: E,
      dir: Directory,
      space: Space,
      logo: LogoInput | null,
      headers: Record<string, string>,
    ) => Promise<string | undefined>
    logoImage: (
      env: E,
      space: Space,
      sha: string,
      size?: LogoSize,
    ) => ReturnType<typeof openLogo> | null
  }
