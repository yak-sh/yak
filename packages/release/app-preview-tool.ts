// app_preview: open an app's draft or its release in a browser and say what
// it shows. A host lends the draft built for its link, the browser and its
// budget; reading the page and its words is done here.
import { kitSaid } from '@yaks/connector/kit-advice'
import type { App, Space } from '@yaks/platform/directory-types'
import { background, caught, defect } from '@yaks/workerd/defects'
import { report } from '@yaks/browser/preview-audit'
import { fitted } from '@yaks/browser/preview-fit'
import { WAITED } from '@yaks/tools/outlast'
import { BROWSED } from './stages.ts'
import {
  crossedSince,
  draftPaths,
  firstPreview,
  namedDraft,
  toolDraft,
} from './draft-choice.ts'
import { mode, reads, writes } from '@yaks/member'
import { appUrl, type Host } from '@yaks/platform/host'
import { COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'
import { coldReadFiles, type Copies, copyText } from './copy-files.ts'
import { type Odd, oddLines, onPage } from '@yaks/copy'
import { ModelError } from '@yaks/model'
import { fromBase64, within as waitWithin } from '@yaks/fp'
import { PREVIEW_PATH_HELP, within } from './preview.ts'
import { vouched, type Who } from '@yaks/platform/caller'
import { type Clock } from '@yaks/workerd/timing'
import { integerIn, refuse } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { digest } from '@yaks/graph/sha256'
import { type AppDraft, drafting, draftsOf, ownBy } from './written.ts'
import {
  asCheck,
  type Cookie,
  PREVIEW_VIEW,
  previewDelay,
  previewSteps,
  previewTime,
  slowScroll,
  type Step,
  type View,
  type Visit,
} from '@yaks/browser/visit'
import { browserDollars } from '@yaks/billing/meter'
import { waiting } from '@yaks/workerd/waits'
import { apart } from '@yaks/workerd/hops'
import type { Comp } from '@yaks/graph'
import type { Answer, AppWork } from './app-tools.ts'
import type { Releasing } from './app-release.ts'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import type { render as renders } from '@yaks/browser/render'
import type { Directory } from '@yaks/directory/directory'

/** What a host lends the preview tool beside its drafts and releases. */
export type Previews = {
  /** the app a call names, by the addresses a file read takes */
  app: (
    args: Comp,
    write: boolean,
  ) => Promise<{ space: Space; app: App; who: Who }>
  /** what signs a render in to a private app, none where drafts cannot be
   * previewed */
  secret?: string
  /** the browser pages open in, none on a host without one */
  browser?: Parameters<typeof renders>[0]
  /** build a draft and answer the private link it opens at */
  prepared: (
    space: Space,
    app: App,
    who: Who,
    of: AppDraft,
    args: Comp,
  ) => Promise<{
    draft: AppDraft
    at: string
    space: Space
    app: App
    frontend?: string[]
  }>
  /** hold `most` dollars of the space's budget while the browser works */
  held: <T>(
    space: Space,
    most: number,
    work: (spent: (dollars: number) => void) => Promise<T>,
  ) => Promise<T>
  /** run what the answer does not wait for, its failures reported */
  observing: <T>(
    tags: Record<string, string>,
    run: () => Promise<T>,
  ) => Promise<T>
}

type Showing = {
  site: Host
  directory: Directory
  raw: Releasing['raw']
  files: Releasing['files']
  toolkit: Releasing['toolkit']
  copies: Copies
  clock?: Clock
  time: AppWork['making']['clock']
  previews: Previews
  doing?: (step: string) => void
  beforeEffect?: AppWork['deploying']['beforeEffect']
}

export let viewport = (args: Comp): View => {
  let dimension = (name: 'width' | 'height') => {
    let { minimum, maximum, default: fallback } = PREVIEW_VIEW[name]
    let value = args[name] ?? fallback
    if (!integerIn(value, PREVIEW_VIEW[name])) {
      throw refuse(
        'arguments',
        `${name}: an integer from ${minimum} to ${maximum}`,
      )
    }
    return value
  }
  // A wait asked for is waited out; the default ends once the page settles.
  return {
    width: dimension('width'),
    height: dimension('height'),
    wait: previewDelay(args.wait ?? PREVIEW_VIEW.wait.default),
    ...args.wait == null ? { settle: true } : {},
  }
}

let page = (value: unknown) => {
  let path = within(value)
  if (path == null) {
    throw refuse('arguments', `path: ${PREVIEW_PATH_HELP}`)
  }
  return path
}

// `of` says what a stage was of, such as the package a pack made.
export let previewStage = <T>(
  ctx: { clock?: Clock },
  name: string,
  run: () => Promise<T>,
  of?: string,
): Promise<T> =>
  waiting(
    name,
    () =>
      ctx.clock
        ? ctx.clock.time(name, run, of ? () => JSON.stringify(of) : undefined)
        : run(),
  )

/** Preview links revoked by a writer of their app: a draft's by its id, open or
 * released, or with none named every link the app has. Each address stops
 * opening, and the next one asked for has a new code. */
let revoked = async (
  ctx: Showing,
  space: Space,
  app: App,
  who: Who,
  draft: unknown,
) => {
  if (draft != null && (typeof draft != 'string' || !draft)) {
    throw refuse('arguments', 'draft: the id of the draft whose links to end')
  }
  // A list shows a draft by its `#…` handle too, which a link's row does not
  // hold: the app's links are read and matched here.
  let links = (await ctx.directory.previewLinks({ app: app.eid }))
    .filter((l) =>
      !draft || !!l.draft && !!namedDraft([{ eid: l.draft }], draft)
    )
  if (links.length) {
    await ctx.directory.stamp({
      entities: links.map((l) => ({
        entity: { eid: l.eid },
        $delete: true as const,
      })),
    }, vouched(who))
  }
  let of = draft ? `draft ${draft} of ` : ''
  return {
    text: links.length
      ? `Revoked ${links.length} preview ${
        links.length == 1 ? 'link' : 'links'
      } to ${of}${space.slug}/${app.slug}. Those addresses no longer open; app_preview gives a draft a new one.`
      : `There is no preview link to ${of}${space.slug}/${app.slug} to revoke.`,
    space,
    value: { revoked: links.length },
  }
}

/** The open draft a preview shows: the one asked for, else the caller's. */
export let shownDraft = async (
  ctx: Pick<Showing, 'directory' | 'time'>,
  space: Space,
  app: App,
  who: Who,
  asked: unknown,
  options: Comp = {},
): Promise<AppDraft | null> => {
  if (asked != null && typeof asked != 'string') {
    throw refuse('arguments', "draft: the id of one of the app's drafts")
  }
  let retry = (draft: string | null) =>
    commandRef('app_preview', {
      ...options,
      space: space.slug,
      app: app.slug,
      released: draft == null,
      draft: draft ?? undefined,
      ...(draft == null ? { steps: undefined } : {}),
    })
  return await toolDraft(
    retry,
    asked,
    ctx.time,
    undefined,
    ownBy(who),
    { retry: retry(null) },
  )(
    ctx.directory,
    app,
    await draftsOf(ctx.directory, app),
  )
}

// Give an almost-complete copy review a short chance to join the reply,
// without putting a slow model on the critical path after the browser.
let COLD_READ_GRACE = 250

/** What reads an app's files beside its build and the browser: the cold
 * read of its words and the kit note on its controls. */
type Reads = { odd?: Promise<Odd[] | undefined>; kit?: Promise<string> }

// The cold read of an app's words (@yaks/copy `coldReader`): what a model
// shown only the words its files put on its pages, and who it is for in the
// person's words, finds odd. It starts with the preview, beside the build
// and the browser, and the page it renders names the lines it shows. Beside
// it, what its pages draw without the kit (`kitSaid`). Steps in making the
// app, never gates: a read that fails is filed and the preview answers
// without it. The style guide is the kit's, not the app's copy.
let readings = (
  ctx: Showing,
  space: Space,
  app: App,
  of: AppDraft | null,
  path: string,
  audience?: string,
): Reads | undefined => {
  if (/(^|\/)style-guide\//.test(path.split(/[?#]/)[0])) return
  let where = { space: space.slug, app: app.slug }
  let raw = ctx.raw
  let files = drafting(raw, ctx.directory, app, of).then((d) => d.files)
  files.catch(() => {})
  let odd = apart(() =>
    ctx.previews.observing({ request: 'preview copy review' }, async () => {
      try {
        return await coldReadFiles(
          ctx.copies,
          space,
          await files,
          audience,
        )
      } catch (error) {
        caught(error, where)
        return undefined
      }
    })
  )
  background(odd.then(() => {}, () => {}))
  return {
    odd,
    kit: files.then(
      (f) =>
        kitSaid(
          Object.keys(f),
          (path) => copyText(raw, f, path),
          ctx.toolkit,
          where,
        ),
      (error) => {
        caught(error, where)
        return ''
      },
    ),
  }
}

let oddSaid = (odd: Odd[]) =>
  odd.length
    ? `A cold reader, shown only the words the app's pages show, found these lines of this page odd for a visitor. Rewrite or remove each, unless the person asked for it:\n${
      oddLines(odd)
    }\n`
    : "A cold reader, shown only the words the app's pages show, found no line of this page odd.\n"

// A page as yak-browser rendered it, held on the space's budget for the most
// browser time a load and its check can take (@yaks/browser/visit;
// a page that draws WebGL is visited again, charged past the hold),
// refused there in the directory's own transaction, and charged
// the time it took, failing or not (model-spend.ts `onHold`). Opening a page
// is safe to repeat, as a reload is, and a draft's steps write to its own
// branch; only steps on the released app act on live rows, so only they
// keep a restart from opening the page again.
let rendering = async (
  ctx: Showing,
  space: Space,
  app: App,
  visit: Visit,
  live = false,
  beside?: Reads,
) => {
  ctx.doing?.('the browser is opening and checking the page')
  let { render } = await import('@yaks/browser/render')
  // The budget's hold before the browser and its settlement after, each a
  // directory write, are stages of their own beside it.
  let holding = ctx.clock?.since()
  let settling: ((name: string) => void) | undefined
  let rendered = await ctx.previews.held(
    space,
    browserDollars(previewTime({ ...visit, repeatable: !live })),
    (spent) =>
      previewStage(
        ctx,
        'preview_browser',
        async () => {
          holding?.('browser_hold')
          if (live && visit.steps?.some((step) => !('wait' in step))) {
            await ctx.beforeEffect?.()
          }
          return await render(
            ctx.previews.browser!,
            { ...visit, repeatable: !live },
            (duration) => {
              spent(browserDollars(duration))
              return Promise.resolve()
            },
            { space: space.slug, app: app.slug },
            // A refused visit says where its time went too: a step that
            // waited out its element is the browser's longest stage. The
            // page's own load is the app's time, not the tool's, so the
            // tool's budget leaves it out (operator-timing.ts `BROWSED`).
            ({ opening, page, diagnostics, waited }) =>
              ctx.clock?.include(
                `browser_opening;dur=${opening}, ${BROWSED};dur=${page}, browser_diagnostics;dur=${diagnostics}, ${WAITED};dur=${waited}`,
              ),
          )
        },
      ).finally(() => settling = ctx.clock?.since()),
  ).catch((e) => {
    throw e instanceof ModelError && e.code == 'limit'
      ? refuse('limit', e.message)
      : e
  }).finally(() => settling?.('browser_settle'))
  let { image, text, shots: _, ...diagnostics } = rendered
  let scroll = diagnostics.scroll
  let reading = beside?.odd
  let read = text.trim() && reading
    ? await previewStage(
      ctx,
      'preview_copy_grace',
      () => waitWithin(reading, COLD_READ_GRACE, ctx.time),
    )
    : undefined
  let kit = await beside?.kit ?? ''
  let odd = read && onPage(read, text)
  let readPending = read === null
  return {
    png: image,
    cost: browserDollars(rendered.duration),
    diagnostics: {
      ...diagnostics,
      ...odd ? { odd } : {},
      ...readPending ? { coldReadPending: true } : {},
    },
    images: visit.screenshot === false || !image
      ? []
      : [{ data: image, mime_type: 'image/png' }],
    said: (where: string) =>
      `${where}\n${visit.view.width} × ${visit.view.height}; HTTP ${rendered.status}.\n${
        rendered.loading == 'document'
          ? 'The page was still loading when captured.\n'
          : rendered.loading == 'data'
          ? 'A page data request was still pending when captured.\n'
          : ''
      }${
        rendered.softwareGL
          ? 'Its WebGL was drawn on the CPU, so it is slower here than on a device: read no frame rate off it.\n'
          : ''
      }Text: ${JSON.stringify(text)}\n${
        rendered.elements?.length
          ? `Visible controls\n${rendered.elements.join('\n')}\n`
          : ''
      }Console: ${JSON.stringify(rendered.console)}\nErrors: ${
        JSON.stringify(rendered.errors)
      }\n${
        rendered.diagnosticsIncomplete
          ? `Browser diagnostics incomplete (not a page error): ${rendered.diagnosticsIncomplete}.\n`
          : ''
      }${rendered.fit ? fitted(rendered.fit) + '\n' : ''}${
        scroll
          ? `Scroll: ${scroll.blocking} ms blocking across ${scroll.tasks} long tasks.\n`
          : ''
      }${report(rendered.accessibility)}${kit}${
        odd
          ? `\n${oddSaid(odd)}`
          : readPending
          ? '\nThe copy review is still running. Preview again later to see its findings.'
          : ''
      }`,
  }
}

// How long the sign-in a private app is opened with lasts, in seconds: past
// the longest render, and no longer.
let SIGNED = 120

// The sign-in a render of a private app carries: the caller's own, narrowed
// to the app's space, on the app's host alone and gone after the render.
let signedIn = async (
  secret: string,
  person: string,
  space: Space,
  host: string,
): Promise<Cookie> => ({
  name: COOKIE,
  value: await sign({
    person,
    space: space.eid,
    exp: Math.floor(Date.now() / 1000) + SIGNED,
    render: true,
  }, secret),
  domain: host,
  path: '/',
  secure: true,
  httpOnly: true,
})

// A render of the live release kept as its picture (deploy{screenshot}):
// the bytes among the app's uploads, as a chosen screenshot is (tools.ts
// `app_set`), and their sha on the release's row, so a picture of each
// version stays when the app moves on (@yaks/gallery/app-picture `image`). Choosing what
// stands for the app is its space owner's, as its screenshot is.
let kept = async (
  ctx: Showing,
  space: Space,
  app: App,
  who: Who,
  png: string,
) => {
  if (who.role != 'owner') {
    throw refuse('access', `not an owner of ${space.slug}`)
  }
  let release = await ctx.directory.deployAt(app, app.version!)
  if (!release) {
    throw refuse(
      'missing',
      `${space.slug}/${app.slug} v${app.version} has no release row`,
    )
  }
  let bytes = fromBase64(png)
  let sha = await digest(bytes)
  await ctx.files.put(blobPrefix(space, app) + sha, bytes)
  await ctx.directory.stamp({
    entities: [{ entity: { eid: release.eid }, deploy: { screenshot: sha } }],
  }, vouched(who))
  return sha
}

// The released app at the address everyone is handed (directory.ts `url`),
// over its live store: a public app as a visitor sees it, a private one as
// the caller does.
let released = async (
  ctx: Showing,
  space: Space,
  app: App,
  who: Who,
  path: string,
  view: View,
  steps: Step[],
  screenshot: boolean,
  keep: boolean,
  fallback: boolean,
  beside?: Reads,
) => {
  let at = appUrl(space, app, ctx.site) + path
  let value: Record<string, unknown> = {
    url: at,
    version: app.version,
    ...view,
    cost: 0,
  }
  let where =
    (fallback ? 'No current draft is open. Showing the live release.\n' : '') +
    `Released ${space.slug}/${app.slug} v${app.version}: ${at}`
  if (!screenshot && !steps.length) {
    return {
      text:
        `${where}\napp_preview with released: true and screenshot: true opens it in a browser.`,
      space,
      value,
    }
  }
  let signed = !reads(mode(app.access), null) && who.person
  let cookies = signed
    ? [
      await signedIn(
        ctx.previews.secret!,
        who.person!,
        space,
        new URL(at).host,
      ),
    ]
    : []
  let shot = await rendering(
    ctx,
    space,
    app,
    // Tagged as a check, so what breaks on the released page is in this
    // answer's errors and files no bug.
    asCheck({
      url: at,
      view,
      cookies,
      steps,
      screenshot,
      scroll: !steps.length,
    }),
    true,
    beside,
  ).catch((error) => {
    if (!(error instanceof CallError) || error.code != 'browser_wait_expired') {
      throw error
    }
    throw new CallError(
      error.code,
      error.summary,
      refusalWords(
        ...(error.detail ? [error.detail, '\n'] : []),
        `Live release at the start of this call: ${space.slug}/${app.slug} v${app.version}. If you are checking a new release, wait for `,
        commandRef('app_deploy'),
        ' to report success before retrying.',
      ),
    )
  })
  let slow = slowScroll(shot.diagnostics.scroll, {
    app: `${space.slug}/${app.slug}`,
    eid: app.eid,
    version: app.version,
    page: new URL(at).pathname,
    viewport: view.width,
  })
  if (slow) defect(slow.error, slow.tags, { fault: slow.fault })
  Object.assign(value, shot.diagnostics, { cost: shot.cost })
  if (keep) value.screenshot = await kept(ctx, space, app, who, shot.png)
  return {
    text: shot.said(
      `${where}, with its live data, as ${
        signed ? 'you see it signed in' : 'a visitor sees it'
      }.${keep ? ' Kept as the picture of this release.' : ''}`,
    ),
    space,
    value,
    images: shot.images,
  }
}

let opened = async (ctx: Showing, args: Comp): Promise<Answer> => {
  let view = {
    ...viewport(args),
    ...typeof args.dark == 'boolean' ? { dark: args.dark } : {},
  }
  let path = page(args.path)
  for (let flag of ['screenshot', 'released', 'keep', 'dark', 'revoke']) {
    if (args[flag] != null && typeof args[flag] != 'boolean') {
      throw refuse('arguments', `${flag}: true or false`)
    }
  }
  if (args.revoke === true) {
    let { space, app, who } = await ctx.previews.app(args, true)
    return await revoked(ctx, space, app, who, args.draft)
  }
  let screenshot = args.screenshot !== false
  let steps = previewSteps(args.steps)
  let browser = screenshot || steps.length > 0
  if (!ctx.previews.secret) {
    throw refuse('unavailable', 'Draft previews are not configured')
  }
  let live = args.released === true || args.draft === null
  let { space, app, who } = await previewStage(
    ctx,
    'preview_app',
    () => ctx.previews.app(args, !live || steps.length > 0),
  )
  let keep = args.keep === true
  let audience = typeof args.for == 'string' ? args.for : undefined
  if (keep && (!live || !screenshot)) {
    throw refuse(
      'arguments',
      'keep: true keeps a picture of the release, so it needs released: true and a screenshot',
    )
  }
  let of = live ? null : await previewStage(
    ctx,
    'preview_shown',
    () => shownDraft(ctx, space, app, who, args.draft, args),
  )
  if (!of && !app.version) {
    throw refuse(
      'missing',
      firstPreview(
        `${space.slug}/${app.slug}`,
        live
          ? writes(who.role) ? await draftsOf(ctx.directory, app) : null
          : [],
      ),
    )
  }
  if (browser && !ctx.previews.browser) {
    throw refuse(
      'unavailable',
      'No browser is set up on this platform',
    )
  }
  // The words are read while the draft builds and the browser renders.
  let beside = browser
    ? readings(ctx, space, app, of, path, audience)
    : undefined
  if (!of) {
    return released(
      ctx,
      space,
      app,
      who,
      path,
      view,
      steps,
      screenshot,
      keep,
      !live,
      beside,
    )
  }
  let { draft, at, space: readySpace, app: readyApp, frontend } = await ctx
    .previews
    .prepared(
      space,
      app,
      who,
      of,
      args,
    )
  space = readySpace
  app = readyApp
  let url = at + path
  let crossed = await crossedSince(
    ctx.directory,
    app,
    of,
    draftPaths(await ctx.directory.written(app, of.eid)),
  )
  // Said first: an error on the page may come from the mix.
  let mixed = crossed.length
    ? `A release since this draft's base v${of.base ?? 0} changed ${
      crossed.join(', ')
    }, which this draft changed too. The preview runs the draft's copy of each beside the live v${app.version} copy of every file the draft did not change, as a release of it would. Unless the draft already has them, bring the live changes into its copy before trusting an error here or releasing.\n`
    : ''
  let value: Record<string, unknown> = {
    url,
    draft: draft.eid,
    ...crossed.length ? { crossed } : {},
    ...view,
    isolated: true,
    ...frontend ? { frontend_only: true, inactive_bindings: frontend } : {},
    cost: 0,
  }
  // A new app is made, not drafted: its first version goes live at its own
  // address (T-1641).
  let first = app.version
    ? ''
    : ` ${space.slug}/${app.slug} has no release yet: once this draft works, app_deploy releases it as the first version at ${
      appUrl(space, app, ctx.site)
    }, the address to hand the person, not this draft's link.`
  let follows =
    `It shows draft ${draft.eid} over the app's shared rows as they stood when it was first previewed, on a branch of its own: what its pages write stays there, out of the live app, until app_deploy merges it with rows: all; a release without it takes only the draft's files and keeps those rows on the branch until merged or discarded. An open page takes each write to that draft as it lands, keeping its scroll and typed fields as styles and markup update in place, and reloading when scripts change, and once app_deploy releases the draft shows what was released, read-only. The link does not expire: it opens until it is revoked (app_preview with revoke: true) or the draft is discarded, and app_preview again gives the same one. Anyone holding it can open it without signing in. It shows no personal rows, before or after release. Share it only with intended recipients. Each draft of the app has its own link and branch; discarding the draft ends both.${first}`
  let limits = frontend
    ? `Interface only: the app’s worker does not run in this draft preview. ${
      frontend.join(', ')
    } stay configured for release and are inactive here. Worker-backed features, including app-specific sign-in, cannot be checked in this preview.`
    : 'Worker calls to external services still reach those services.'
  if (!browser) {
    return {
      text:
        `Private draft preview: ${url}\n${mixed}${follows} ${limits} app_preview with screenshot: true renders it in a browser.`,
      space,
      value,
    }
  }
  let shot = await rendering(
    ctx,
    space,
    app,
    {
      url,
      view,
      steps,
      screenshot,
      scroll: !steps.length,
    },
    false,
    beside,
  )
  Object.assign(value, shot.diagnostics, { cost: shot.cost })
  return {
    text: shot.said(
      `Private draft preview: ${url}\n${mixed}${follows} ${limits} app_preview with released: true opens the released app.`,
    ),
    space,
    value,
    images: shot.images,
  }
}

/** Preview an app's draft, or the release people see. */
export let preview = async (
  { site, making, previews, sandbox, deploying }: AppWork,
  args: Comp,
): Promise<Answer> => {
  let lent = await making.release()
  return await opened({
    site,
    directory: lent.directory,
    raw: lent.raw,
    files: lent.files,
    toolkit: lent.toolkit,
    copies: lent.copies(),
    clock: lent.clock,
    time: making.clock,
    previews,
    doing: sandbox.doing,
    beforeEffect: deploying.beforeEffect,
  }, args)
}
