// What the app tools (@yaks/release/tools) and the publishing tools (./tools)
// work over for one caller, and what proposing a change to an app takes. A host
// lends its admission, stores, previews, trash and providers; the rest is the
// packages' own.
import type { KernelAsk } from '@yaks/operator/operator-seat'
import { queueProposalReview } from '@yaks/operator/operator-proposal'
import { RAN } from '@yaks/operator/operator-timing'
import type { Following } from '@yaks/operator/app-working'
import type { Copy } from '@yaks/operator/operator-skills'
import { importReleases } from '@yaks/git/app-source'
import { gitLoan, type GitStorage, held } from '@yaks/directory/directory-git'
import { measuring } from '@yaks/directory/app-bindings'
import type { Directory } from '@yaks/directory/directory'
import { previewing } from '@yaks/directory/newcomer'
import type { Trashing } from '@yaks/directory/trashing'
import type { Bundle } from '@yaks/graph'
import type { Payments } from '@yaks/host/payments'
import type { Admission, Admitting } from '@yaks/identity/admission'
import { admin, noApp, seatIn } from '@yaks/identity/admission'
import type { Caller } from '@yaks/identity/session'
import type { Letter } from '@yaks/mail/directory-letter'
import { r2RawObjects } from '@yaks/platform/bucket'
import { asCaller, type Who } from '@yaks/platform/caller'
import type { App, Ledger, Meta, Space } from '@yaks/platform/directory-types'
import { appUrl } from '@yaks/platform/host'
import type { AppPreviews } from '@yaks/release/app-preview'
import type { Proposing } from '@yaks/release/app-proposal-tool'
import {
  released,
  type Releasing,
  versionSource,
} from '@yaks/release/app-release'
import type { Drafting } from '@yaks/release/draft-files'
import type { AppWork } from '@yaks/release/tools'
import { served } from '@yaks/release/written'
import type { Opened, Turn } from '@yaks/sandbox/workbench'
import type { Offered } from '@yaks/selling/purchases'
import { type IconEnv, installWarning } from '@yaks/serving/installed-icons'
import type { DeclarationEnv, Declarations } from '@yaks/store/declaration'
import { unwritten } from '@yaks/store/manifest-words'
import { start, type Starter } from '@yaks/store/starting'
import type { Breaks, Watched } from '@yaks/tracker/app-breaks'
import type { Step } from '@yaks/visits/funnel'
import { step, type Steps } from '@yaks/visits/funnel-step'
import { type Bindings, within } from '@yaks/workerd/defects'
import type { Clock } from '@yaks/workerd/timing'
import { pictureOf } from './app-picture.ts'
import { demonstrate, type Run } from './gallery-demo.ts'
import { type Stamp, submission } from './gallery-review.ts'
import { codeReviewLetter, ownerLetter } from './review-letters.ts'
import { sharedSkills } from './shared-skill.ts'
import { showcase } from './showcase.ts'
import type { Publishing } from './tools.ts'

type Browser = NonNullable<AppWork['previews']['browser']>

/** What the work reads of its host's settings. */
export type PublishingEnv =
  & IconEnv
  & DeclarationEnv
  & Watched
  & Steps
  & Bindings
  & Partial<Browser>
  & Parameters<typeof measuring>[0]
  & {
    BLOBS: Parameters<typeof r2RawObjects>[0]
    SESSION_SECRET?: string
    CLOCK?: { now: () => number }
    TRACKER?: object
  }

/** The caller the tools run for. */
export type PublishingCtx<E> = Admitting & Turn & {
  env: E
  who?: Caller
  clock?: Clock
  /** the tool call being answered */
  call?: string
  /** the call whose file writes share one draft, where it is not this one */
  fileDraftCall?: string
  /** this call followed as an agent's work on an app */
  following?: Following
  /** told before an effect a run cannot repeat */
  beforeEffect?: () => Promise<void>
  /** an app its caller paid for before its offer was withdrawn */
  sold?: Offered
  /** the only app this caller may roll back */
  rollbackApp?: string
  /** the sole app this caller may propose changes to */
  contentApp?: string
  /** the one proposal an Operator's review may act on */
  proposalReview?: { space: string; app: string; proposal: string }
}

/** What a host lends. */
export type PublishingHost<E extends PublishingEnv, C extends Admitting> =
  & Pick<
    Admission<C>,
    | 'inAppFiles'
    | 'inBin'
    | 'inPreviewApp'
    | 'inSpace'
    | 'owns'
    | 'ownSpace'
    | 'reacquire'
  >
  & Pick<Breaks<E, Space, App, Who>, 'archive' | 'countedIn' | 'serve'>
  & Pick<AppPreviews<E>, 'preparedDraft' | 'unbranched'>
  & Pick<Trashing<E>, 'sharedWords' | 'trash' | 'untrash'>
  & Pick<Declarations<E>, 'declarationOf'>
  & {
    /** the directory, opened afresh */
    directory: (env: E) => Directory
    /** the directory, whose reads may come from its copy */
    copied: (env: E) => Pick<Directory, 'owners'>
    /** the directory's own rows */
    meta: (env: E) => Meta
    stamping: (env: E) => Stamp
    /** the host's child stores, as starting one and Git storage take them */
    stores: (env: E) => Starter & GitStorage
    /** where browsers' visits to published apps are kept */
    ledger: (env: E) => Ledger
    /** the words an app's store speaks */
    vocabAt: (
      env: E,
      space: Space,
      app: App,
    ) => Promise<Parameters<typeof unwritten>[0]>
    /** where a person stands in an app */
    appRoleFor: (
      env: E,
      dir: Directory,
      space: Space,
      app: App,
      person: string,
    ) => ReturnType<Proposing['standing']>
    /** who reviews a role's proposals */
    appRoleReviewer: (
      env: E,
      space: Space,
      app: App,
      role: string,
    ) => Promise<string | null>
    /** the roles an app defines */
    appRoleRows: (env: E, space: Space, app: App) => Promise<Bundle[]>
    /** a space's kernel */
    kernelOf: (env: E, space: string) => KernelAsk
    release: (ctx: C) => Promise<Releasing>
    /** what writing a draft takes, over a directory of its own where none is
     * given */
    drafting: (env: E, dir?: Directory) => Promise<Drafting>
    payments: (env: E) => Promise<Payments>
    /** what the platform keeps of a sale, in basis points */
    fee: (env: E) => Promise<number>
    /** hold `most` dollars of a space's budget while the browser works */
    onHold: <T>(
      env: E,
      space: Space,
      most: number,
      what: 'models',
      work: (spent: (dollars: number) => void) => Promise<T>,
      paying: { source: 'browser'; person: string },
    ) => Promise<T>
    /** a turn at the caller's sandbox */
    bench: <T>(
      env: E,
      space: Space,
      person: string,
      turn: Turn,
      body: (box: Opened) => Promise<T>,
    ) => Promise<T>
    /** the connections a copy asks for */
    carried: (
      env: E,
      ...asked: Parameters<AppWork['making']['carried']>
    ) => ReturnType<AppWork['making']['carried']>
    letterRows: (letter: Letter, env: E, at?: string) => Bundle[]
    mail: (env: E) => (letter: Letter) => Promise<unknown>
    /** the skills a space keeps, as the caller reads them */
    storeSkills: (
      ctx: C,
      space: Space,
      role: Who['role'],
    ) => Promise<Bundle[]>
    /** keep a copy of a skill, answering the text it replaced */
    storeSkillCopy: (
      env: E,
      space: Space,
      who: Who,
      copy: Copy,
    ) => Promise<{ was?: unknown }>
    attachmentBytes: (
      env: E,
      ...asked: Parameters<AppWork['attachmentBytes']>
    ) => Promise<Uint8Array>
    operatorRecovery: (
      env: E,
      space: string,
    ) => ReturnType<AppWork['operatorRecovery']>
    /** say an app's uploads may have been withdrawn */
    withdrew: (env: E, app: string) => Promise<unknown>
    /** ask an owner to confirm erasing an app in the trash */
    erasing: (
      env: E,
      dir: Directory,
      space: Space,
      person: string,
      app: App,
    ) => Promise<string>
    /** what edits the links of a page as it streams */
    rewriter: AppWork['deploying']['rewriter']
    /** one of the connector's tools, run by name */
    call: Run<C>
  }

export type PublishingWork<C> = {
  proposalHost: (ctx: C) => Proposing
  appWork: (ctx: C, reported: AppWork['reported']) => Publishing
}

/** The work over what a host lends, asked for when used: a host's modules may
 * load one another. */
export let publishingWork = <
  E extends PublishingEnv,
  C extends PublishingCtx<E>,
>(host: () => PublishingHost<E, C>): PublishingWork<C> => {
  let proposalHost = (ctx: C): Proposing => ({
    person: ctx.person,
    actor: ctx.who?.actor,
    instrument: ctx.who?.instrument,
    site: ctx.env,
    clock: ctx.env.CLOCK,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    standing: (space, app, person) =>
      host().appRoleFor(ctx.env, ctx.dir, space, app, person),
    reviewer: (space, app, role) =>
      host().appRoleReviewer(ctx.env, space, app, role),
    roles: (space, app) => host().appRoleRows(ctx.env, space, app),
    release: () => host().release({ ...ctx, buildApp: 'member' }),
    drafting: () => host().drafting(ctx.env, ctx.dir),
    queue: (space, app, proposal) =>
      queueProposalReview(
        host().copied(ctx.env),
        host().kernelOf(ctx.env, space.eid),
        space,
        app,
        proposal,
      ),
    only: ctx.contentApp,
    scope: ctx.proposalReview,
  })

  let filing = (ctx: C): AppWork['filing'] => ({
    app: (args, write, allowMissing) =>
      host().inAppFiles(ctx, args, write, allowMissing),
    // Only an agent is told who else is on an app: a person's own page asks
    // the space's store nothing for it.
    working: ctx.who?.agent ? ctx.following?.working : undefined,
    draftCall: ctx.fileDraftCall,
    unbranched: (space, app, draft) =>
      host().unbranched(ctx.env, space, app, draft),
  })

  let previews = (ctx: C): AppWork['previews'] => ({
    app: (args, write) => host().inPreviewApp(ctx, args, write),
    secret: ctx.env.SESSION_SECRET,
    browser: ctx.env.BROWSER ? ctx.env as E & Browser : undefined,
    prepared: (...asked) => host().preparedDraft(ctx, ...asked),
    held: (space, most, work) =>
      host().onHold(ctx.env, space, most, 'models', work, {
        source: 'browser',
        person: ctx.person,
      }),
    observing: (tags, run) => within(ctx.env, tags, run),
  })

  let listings = (ctx: C): AppWork['listings'] => ({
    seats: (slug, seats) => seatIn(ctx, slug, seats),
    holding: (app, holding) => host().ownSpace(ctx, app, holding),
    missing: (space, slug, apps) => noApp(ctx, space, slug, apps),
    broken: (space, role) =>
      host().countedIn(ctx.env, space, asCaller(ctx, role)),
    working: ctx.who?.agent
      ? async (space, app, role, administrative) =>
        await ctx.following?.working({
          space,
          app,
          who: {
            ...asCaller(ctx, role),
            ...administrative ? { administrative } : {},
          },
        }) ?? { lines: [], rows: [] }
      : undefined,
    tracker: ctx.env.TRACKER,
    measured: measuring(ctx.env),
    plans: async () => (await host().payments(ctx.env)).plans,
    fee: () => host().fee(ctx.env),
  })

  let diagnostics = ({ env }: C): AppWork['diagnostics'] => ({
    archive: ({ space, app, who }, selection) =>
      host().archive(env, space, app, who, selection),
    open: ({ space, app, who }, late) =>
      host().serve(
        env,
        space,
        who,
        app,
        true,
        undefined,
        undefined,
        undefined,
        late,
      ),
    words: async ({ space, app }) =>
      unwritten(await host().vocabAt(env, space, app)),
    icon: ({ space, app }) => installWarning(env, space, app),
  })

  let gallery = (ctx: C): Publishing['gallery'] => {
    let { env } = ctx
    let rows = (letter: Letter) => (at?: string) =>
      host().letterRows(letter, env, at)
    return {
      stamp: host().stamping(env),
      letter: async (...asked) => rows(await ownerLetter(env, ...asked)),
      codeLetter: (space, app, owner) =>
        rows(codeReviewLetter({
          title: app.title,
          about: app.published!.about,
          url: appUrl(space, app, env),
          owner,
          app: `${space.slug}/${app.slug}`,
          name: app.published!.name,
          version: app.published!.version,
          submission: submission(app)!,
        })),
      picture: (space, app) => pictureOf(env, space, app),
      demonstrate: (space, app) => demonstrate(ctx, space, app, host().call),
      skills: sharedSkills({
        person: ctx.person,
        instrument: ctx.who?.instrument,
        site: env,
        get directory() {
          return ctx.dir
        },
        stamp: host().stamping(env),
        mail: (letter) => host().mail(env)(letter),
        space: (args) => host().inSpace(ctx, args, true),
        owns: (args) => host().owns(ctx, args),
        admin: () => admin(ctx),
        skills: (space, who) => host().storeSkills(ctx, space, who.role),
        keep: (space, who, copy) =>
          host().storeSkillCopy(env, space, asCaller(ctx, who.role), copy),
      }),
    }
  }

  // The first time a person took `name`, in the funnel.
  let first = (ctx: C, name: Step) => async () =>
    step(ctx.env, name, undefined, await ctx.dir.stepper(ctx.person))

  let git = ({ env }: C) => gitLoan(host().stores(env))

  let making = (ctx: C): AppWork['making'] => ({
    call: ctx.call,
    sold: ctx.sold,
    clock: ctx.env.CLOCK,
    release: () => host().release(ctx),
    drafting: (dir) => host().drafting(ctx.env, dir),
    renew: () => {
      if (ctx.reopen) ctx.dir = ctx.reopen(true)
    },
    entered: ctx.activityApp,
    task: ctx.following,
    start: (store) => start(host().stores(ctx.env), store),
    previewing: (space) => previewing(space),
    roles: (space, app) => host().appRoleRows(ctx.env, space, app),
    visits: host().ledger(ctx.env),
    carried: (...asked) => host().carried(ctx.env, ...asked),
    imported: (app) =>
      importReleases(git(ctx), held(host().meta(ctx.env)), app),
    first: first(ctx, 'first_app'),
  })

  let releases = (ctx: C): AppWork['releases'] => ({
    recovering: ctx.rollbackApp,
    activate: async ({ space, app, who, store }, target, expectedVersion) =>
      await released(await host().release(ctx), space, app, who, store, {
        target,
        expectedVersion,
      }),
    source: async (version) =>
      await versionSource(await host().release(ctx), version),
    serving: (app) => served(r2RawObjects(ctx.env.BLOBS), app, git(ctx)),
  })

  let trash = (ctx: C): AppWork['trash'] => ({
    bin: (args, over) => host().inBin(ctx, args, over),
    discard: (...asked) => host().trash(ctx.env, ctx.dir, ...asked),
    restore: (...asked) => host().untrash(ctx.env, ctx.dir, ...asked),
    sharedWords: (...asked) => host().sharedWords(ctx.env, ctx.dir, ...asked),
    requestErasure: (space, app) =>
      host().erasing(ctx.env, ctx.dir, space, ctx.person, app),
  })

  // The app tools' work with the gallery lent to it.
  let appWork = (ctx: C, reported: AppWork['reported']): Publishing => {
    let { env } = ctx
    let work: Omit<Publishing, 'showcase'> = {
      person: ctx.person,
      instrument: ctx.who?.instrument,
      site: env,
      get directory() {
        return ctx.dir
      },
      definitions: async (space, app) =>
        (await host().declarationOf(env, space, app)).vocab.$defs,
      payments: () => host().payments(env),
      reacquire: ctx.reopen
        ? (space, app, over) => host().reacquire(ctx, space, app, true, over)
        : undefined,
      previews: previews(ctx),
      filing: filing(ctx),
      get transfers() {
        return host().directory(env)
      },
      proposing: proposalHost(ctx),
      listings: listings(ctx),
      operatorRecovery: (space) => host().operatorRecovery(env, space),
      recordRestore: async (entities) => {
        await host().stamping(env)({ entities })
      },
      refreshServing: (app) => host().withdrew(env, app),
      attachmentBytes: (...asked) => host().attachmentBytes(env, ...asked),
      diagnostics: diagnostics(ctx),
      gallery: gallery(ctx),
      deploying: {
        beforeEffect: ctx.beforeEffect,
        first: first(ctx, 'first_deploy'),
        rewriter: () => host().rewriter(),
      },
      making: making(ctx),
      sandbox: {
        open: (space, body) => host().bench(env, space, ctx.person, ctx, body),
        ran: (work) => ctx.clock ? ctx.clock.time(RAN, work) : work(),
        doing: ctx.doing,
      },
      releases: releases(ctx),
      trash: trash(ctx),
      reported,
    }
    return Object.assign(work, { showcase: showcase(work) })
  }

  return { proposalHost, appWork }
}
