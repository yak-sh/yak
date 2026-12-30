// The demo space's apps as the home page's carousel shows them: a splice into
// the page's own file, which stays the fallback when the directory does not
// answer.
import type { Directory } from '@yaks/directory/directory'
import { markup } from '@yaks/html'
import { type Host, hosted } from '@yaks/platform/host'
import { DEMO_STORE } from '@yaks/platform/names'
import { DEMOS } from '@yaks/site/examples'
import { DEMOED } from '@yaks/site/home/demos'
import { sheeted } from '@yaks/site/sheets'
import { caught } from '@yaks/workerd/defects'
import { pictures } from './app-picture.ts'
import { type Shown, shownOf } from './gallery-listings.ts'
import { card } from './gallery-page.ts'

/** The demo space's apps at these addresses, in this order, as cards; none
 * unless every one is published. An app in the trash under an address a live
 * one serves now is not the app there. */
export let examples = async (
  dir: Directory,
  env: Host = {},
  slugs: readonly string[] = DEMOS,
): Promise<Shown[]> => {
  let space = await dir.answering(DEMO_STORE)
  if (!space) return [] as Shown[]
  let apps = (await dir.apps(space)).filter((app) => !app.trashed)
  let chosen = slugs.map((slug) => apps.find((app) => app.slug == slug))
  return chosen.every((app) => app?.published)
    ? chosen.map((app) => shownOf(space, app!, env))
    : []
}
//
// A string splice rather than a template, because the page is a file: it is
// the one every crawler and every reader gets, it is edited by hand, and the
// showcase is one `<ul>` in it, the carousel beside the hero.
export let LIST: string = '<ul class="Demo_Slides">'

// The showcase's place in a page's file: where its cards start and end.
let listIn = (file: string) => {
  let from = file.indexOf(LIST)
  let to = from < 0 ? -1 : file.indexOf('</ul>', from)
  return to < 0 ? null : { from: from + LIST.length, to }
}

/** The demos a page's file names, each card by its `data-demo`, in order. */
export let named = (file: string): string[] => {
  let at = listIn(file)
  return at
    ? [...file.slice(at.from, at.to).matchAll(/ data-demo="([\w-]+)"/g)]
      .map((m) => m[1])
    : []
}

export let showcase = (file: string, all: Shown[]): string => {
  let at = all.length ? listIn(file) : null
  return at
    ? file.slice(0, at.from) + all.map((a) => markup(card(a))).join('') +
      file.slice(at.to)
    : file
}

/** One of the site's own pages as another deployment serves it: its
 * addresses that deployment's, but for the demos', which only production
 * holds. */
export let hostedPage = (text: string, env: Host): string =>
  hosted(text, env, DEMOED)

// A home page as served: every demo its file names is its app's card, with the
// app's chosen screenshot. The file remains the fallback when the directory
// does not answer.
export let made = async (
  env: Host,
  dir: Directory,
  file: Response,
): Promise<Response> => {
  let failed = false
  let { body: html, preload } = sheeted(
    hostedPage(await file.text(), env),
    env,
  )
  let slugs = named(html)
  let shown = await Promise.resolve(
    slugs.length ? examples(dir, env, slugs) : [],
  )
    .then((demos) => pictures(demos, env))
    .catch((e) => {
      failed = true
      caught(e, { request: 'home showcase' })
      return [] as Shown[]
    })
  // The headers the assets door set, minus those that describe the bytes: the
  // body just changed length, it is no longer the file that etag names, and the
  // assets' cache did not answer this page.
  let headers = new Headers(file.headers)
  headers.delete('content-length')
  headers.delete('etag')
  headers.delete('cf-cache-status')
  if (preload) headers.append('link', preload)
  if (failed) headers.set('cache-control', 'private, no-store')
  return new Response(showcase(html, shown), {
    status: file.status,
    headers,
  })
}
