import { decodeHTMLAttribute } from 'entities'
import { mode, reads } from '@yaks/member'
import {
  assetLoads,
  assetMaps,
  assetUrl,
  pageRoots,
  sheetImports,
  sheetJoined,
  withPack,
} from './asset-url.ts'
import { releaseId } from '@yaks/platform/versions'
import { type Assets, IMPORTS, type Packing } from '@yaks/platform/fingerprint'
import { type Host, url as hostUrl } from '@yaks/platform/host'
import { APP, type Preview } from '@yaks/platform/link-preview'
import { previewed } from './preview-html.ts'
import { copyPage, type PageCopy } from './page-copy.ts'
import { pageScript, type Scripts } from './page-script.ts'
import { included, type ReadPartial } from './partials.ts'
import { type PageHref } from './files.ts'
import { sandboxed } from '@yaks/platform/installs'
import { admitted, based, hasBase, inline, intoHead, pinned } from './woven.ts'
import { platformPath } from './home-router.ts'
import { appReferralLink } from '@yaks/member/app-referral'
import { agentLinks } from './agent-page.ts'
import { esc } from '@yaks/html/escape'

type PageApp = Parameters<typeof pinned>[2] & {
  eid: string
  slug: string
  access: string
  scope?: string | null
  title?: string | null
  published?: { about?: string | null; name?: string | null } | null
  screenshot?: string | null
  source?: string | null
  version?: number | null
  installed?: Parameters<typeof sandboxed>[0]['installed']
}

type PageHost = Host & {
  ASSETS: Parameters<typeof pageScript>[0]
  /** Where a page loads the platform's script `name` (`report.js`) from:
   * its address of its bytes on the platform's origin. */
  script(name: string): string
  client(): string | null
  releaseAssets(source?: string | null): Promise<Assets>
  pageLinks(
    source: string | null | undefined,
    at: string,
    address: string,
    assets?: Assets,
  ): Promise<PageHref>
  failed(error: unknown): void
  share?: Parameters<typeof pageScript>[5]
  /** The pack of a page's modules (./hashed.ts `packFor`) from its roots,
   * where one is kept; a host that keeps none yet may start one. */
  pack?(roots: string[], assets: Assets): Promise<Packing | null>
}

export let MAPPED_PAGE_BYTES: number = 256 * 1024

/** Whether an app's pages load their files from its own mount. */
export let local = (app: PageApp): boolean =>
  app.scope == 'store' || sandboxed(app)

// The runtime's streaming HTML rewriter, the slice this file asks for, so
// `deno check` reads the Worker without @cloudflare/workers-types (env.ts).
type Html = { html: boolean }
type Rewriter = {
  on(
    selector: string,
    handlers: {
      element(el: {
        getAttribute(name: string): string | null
        setAttribute(name: string, value: string): void
        remove(): void
        prepend(s: string, o: Html): void
        before(s: string, o: Html): void
        after(s: string, o: Html): void
        onEndTag(fn: (end: { before(s: string, o: Html): void }) => void): void
      }): void
    },
  ): Rewriter
  onDocument(
    handlers: { end(end: { append(s: string, o: Html): void }): void },
  ): Rewriter
  transform(res: Response): Response
}
declare let HTMLRewriter: { new (): Rewriter }

// The reporter, into every page the kernel serves (page-script.ts), wherever
// the page has a place to put it ahead of its own code: first inside
// `<head>`, else first inside `<body>`, else before the page's first script,
// else at the end of a document with none of them. A page needs neither tag,
// and one without them that threw in its first script went unreported when
// the reporter landed after it. Streaming — the bytes are never held — and
// once, whichever came first.
//
// It is told the app's address as served (`at`), where it finds its doors: at
// the app's prefix normally, at the root for a front page or a custom domain,
// where the prefix is an address the browser asking cannot reach (T-33040).
//
// A page answered with a policy of its own (an app's worker can send one) has
// that policy admit the scripts by their hashes (@yaks/serving/woven
// `admitted`), so its own rules hold for everything else. A `<meta>` policy
// governs only what follows it, and the tags come first.
//
// A page can wear the badge too (public/badge.js,
// @yaks/serving/woven `badgeOf`), and a visitor's page their bar
// (public/visit.js, `barOf`): decided as it is served, so every version and
// release an app serves wears them, and none of their files change.
export let appPreview = (app: PageApp, at: string): Preview =>
  !reads(mode(app.access), null) ? APP : {
    title: app.title || app.slug,
    description: app.published?.about ?? undefined,
    image: app.screenshot ? `${at}api/blob/${app.screenshot}` : undefined,
  }

export let reported = async (
  env: PageHost,
  at: string,
  page: Response,
  version: number,
  scripts: Scripts & { eid?: string },
  preview: Preview = APP,
  address: string = hostUrl(env, at),
  links?: PageHref,
): Promise<Response> => {
  page = previewed(env, page, address, preview, links)
  let policy = page.headers.get('content-security-policy')
  let origin = hostUrl(env)
  let here = new URL(address, origin)
  let referral = scripts.eid && !scripts.draft && here.origin != origin
    ? { app: scripts.eid, origin }
    : undefined
  let guide = referral && agentLinks(new URL(at, here).href)
  let repairKey = page.headers.get('x-yak-repair') ?? undefined
  let worn = { ...scripts, referral, repairKey }
  let { tags, hashes } = await pageScript(
    env.ASSETS,
    at,
    version,
    // A page's own policy admits the platform's scripts by their hashes,
    // so it wears them inline.
    policy ? worn : { ...worn, files: env.script },
    env.failed,
    env.share,
  )
  let done = false
  let once = (put: (s: string, o: { html: boolean }) => void) => {
    if (done) return
    done = true
    put(tags + (guide?.head ?? ''), { html: true })
  }
  if (policy) {
    let headers = new Headers(page.headers)
    headers.set('content-security-policy', admitted(policy, hashes))
    page = new Response(page.body, {
      status: page.status,
      statusText: page.statusText,
      headers,
    })
  }
  if (worn.person) {
    let headers = new Headers(page.headers)
    headers.set('cache-control', 'private, no-store')
    headers.delete('etag')
    page = new Response(page.body, {
      status: page.status,
      statusText: page.statusText,
      headers,
    })
  }
  let html = new HTMLRewriter()
    .on('head', { element: (el) => once((s, o) => el.prepend(s, o)) })
    .on('body', {
      element: (el) => {
        once((s, o) => el.prepend(s, o))
        if (guide) {
          el.onEndTag((end) => {
            if (guide) end.before(guide.body, { html: true })
            guide = undefined
          })
        }
      },
    })
    .on('script', { element: (el) => once((s, o) => el.before(s, o)) })
    .onDocument({
      end: (end) => {
        once((s, o) => end.append(s, o))
        if (guide) end.append(guide.body, { html: true })
      },
    })
  if (referral) {
    let base = here.href, based = false
    html.on('base[href]', {
      element: (el) => {
        if (based) return
        base = URL.parse(decodeHTMLAttribute(el.getAttribute('href')!), base)
          ?.href ?? base
        based = true
      },
    }).on('a[href]:not([download]),area[href]:not([download])', {
      element: (el) => {
        let href = decodeHTMLAttribute(el.getAttribute('href')!)
        let to = appReferralLink(href, referral.app, referral.origin, base)
        if (href != to) el.setAttribute('href', esc(to))
      },
    })
  }
  return html.transform(page)
}

/** Where a page's references resolve from: `from`, or its own `<base>` read
 * against it. Null where that base names another origin, whose files are not
 * the app's to move. */
export let pageBase = async (
  html: string,
  from: string,
): Promise<string | null> => {
  if (!hasBase(html)) return from
  let href: string | null = null
  await new HTMLRewriter().on('base[href]', {
    element: (el) => {
      href ??= decodeHTMLAttribute(el.getAttribute('href')!)
    },
  }).transform(new Response(html)).text()
  let to = href == null ? null : URL.parse(href, from)
  return to && to.origin == new URL(from).origin ? to.href : null
}

// A page's assets with the pack of its modules, where its host keeps one:
// its scripts load the pack's files in place of their own modules. A pack
// that could not be read leaves the page on its modules.
export let packedAssets = async (
  env: Pick<PageHost, 'pack' | 'failed'>,
  html: string,
  at: string,
  bare: string,
  base: string,
  assets: Assets,
): Promise<Assets> => {
  if (!env.pack || !assets[IMPORTS]?.graph) return assets
  let roots = pageRoots(html, at, bare, platformPath, base, assets)
  if (!roots.length) return assets
  let pack = await env.pack(roots, assets).catch((e) => {
    env.failed(e)
    return null
  })
  return withPack(assets, pack)
}

// A page revalidates, while its local loads can keep their own bytes.
export let mapped = (
  html: string,
  at: string,
  bare: string,
  source: string | null | undefined,
  base: string = at,
  holds?: (path: string) => boolean,
  assets: Assets = {},
  client: string | null = null,
  generated?: (body: string) => void,
): string => {
  let id = releaseId(source)
  return id
    ? assetMaps(
      html,
      at,
      bare,
      id,
      platformPath,
      base,
      client,
      holds,
      assets,
      generated,
    )
    : html
}

/** Admit the exact map the platform inserted, without admitting an app's
 * own inline map or changing any other policy directive. */
export let mapPolicy = async (
  headers: Headers,
  body?: string,
): Promise<void> => {
  let policy = headers.get('content-security-policy')
  if (policy && body != null) {
    headers.set(
      'content-security-policy',
      admitted(policy, [(await inline(body)).hash]),
    )
  }
}
// The page's loads moved the same way: each element's file, and an icon's.
// A streamed page stops rewriting links after a <base>. A worker's page
// moves only what the release holds, since the worker also answers its own routes.
// `whole` says every reader of the page may read all the release's files, so a
// sheet can load with its imports in it: a private app's worker decides that
// file by file.
export let released = (
  page: Response,
  at: string,
  bare: string,
  source: string | null | undefined,
  base: string = at,
  holds?: (path: string) => boolean,
  assets: Assets = {},
  streamed = false,
  whole = false,
): Response => {
  let id = releaseId(source)
  if (!id) return page
  return assetLoads(
    new HTMLRewriter(),
    (ref) => assetUrl(ref, at, bare, id, platformPath, base, holds, assets),
    decodeHTMLAttribute,
    streamed,
    (ref) => sheetImports(ref, at, bare, platformPath, base, holds, assets),
    whole
      ? (ref) => sheetJoined(ref, at, bare, platformPath, base, holds, assets)
      : undefined,
  ).transform(page)
}

// A page as the browser gets it: the app's address before its own first
// relative URL, the tags a home screen needs, its release's asset addresses,
// any tags the caller adds, its copy filled in (page-copy.ts), and the
// platform's scripts (`worn`), left out when `scripts` is null. The weaving is
// done here rather than behind the cache because the same file is a different
// document at each mount, and one cached copy of the bytes serving every mount
// beats one copy per mount.
export let weavePage = async (
  env: PageHost,
  original: string,
  at: string,
  bare: string,
  app: PageApp,
  tags: string,
  scripts: Scripts | null,
  base: string = at,
  address: string = hostUrl(env, at),
  copy: PageCopy | null = null,
  hostedVersion?: string,
  linkSource: string | null | undefined = app.source,
  readPartial?: ReadPartial,
  // A draft names its modules but has no door for versioned static files.
  // A worker's own read leaves its references for the outgoing HTML pass,
  // which has the worker's final body, mount, and Content Security Policy.
  // A page mounted on a host that serves its own assets leaves them as written.
  assetMode: 'all' | 'modules' | 'worker' | 'unversioned' = 'all',
): Promise<string> => {
  if (readPartial && /data-include/i.test(original)) {
    original = await included(new Response(original), readPartial).text()
  }
  // Large file pages keep the existing map before their worker streams them.
  let streamed = assetMode == 'worker' &&
    new TextEncoder().encode(original).byteLength >= MAPPED_PAGE_BYTES
  // A page a draft's worker served from its files carries the base its own
  // read of them wove in, so what it loads resolves from there.
  let from = !hasBase(original)
    ? base
    : assetMode == 'worker'
    ? null
    : await pageBase(original, new URL(address, hostUrl(env)).href)
  let move = from != null && assetMode != 'unversioned' &&
    (assetMode != 'worker' || streamed)
  let root = from ?? base
  let assets = await env.releaseAssets(app.source)
  if (move) assets = await packedAssets(env, original, at, bare, root, assets)
  let holds = assetMode == 'modules'
    ? (path: string) => !!assets[path]?.module
    : undefined
  let links = /\.html/i.test(original)
    ? await env.pageLinks(
      linkSource,
      at,
      address,
      linkSource == app.source ? assets : undefined,
    )
    : undefined
  let own = pinned(
    at,
    move
      ? mapped(
        original,
        at,
        bare,
        app.source,
        root,
        holds,
        assets,
        env.client(),
      )
      : original,
    app,
    !local(app),
    undefined,
    hostedVersion == null ? undefined : {
      // A page's own `<base>` may name another origin, where the app's
      // install files are not.
      at: hasBase(original) ? new URL(bare, address).href : bare,
      version: hostedVersion,
    },
  )
  let html = new Response(based(base, tags ? intoHead(own, tags) : own))
  let page = copyPage(
    move
      ? released(
        html,
        at,
        bare,
        app.source,
        root,
        holds,
        assets,
        false,
        assetMode == 'all',
      )
      : html,
    copy,
    address,
    app.version ?? undefined,
    !scripts?.draft,
  )
  if (scripts) {
    page = await reported(
      env,
      at,
      page,
      app.version ?? 0,
      { ...scripts, eid: app.eid },
      appPreview(app, bare),
      address,
      links,
    )
  } else page = previewed(env, page, address, appPreview(app, bare), links)
  return await page.text()
}
