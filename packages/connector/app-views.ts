// The pages an app's commands draw their answers in, as the `ui://` resources a
// connector lists and reads, and the news that a person's list of them moved.
// The host lends the apps a caller reaches and what each declares.
import { prefixOf } from '@yaks/blob/file-root'
import { r2Objects } from '@yaks/platform/bucket'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { type Host, spaceHost } from '@yaks/platform/host'
import { based } from '@yaks/serving/woven'
import { uiMeta, VIEW_MIME } from '@yaks/tools/app-view'
import { type Offering, viewUri } from './command-pool.ts'
import { told, type WireEnv } from './person-wire.ts'

// An app whose views moved is news to everyone who can reach it: their
// resource list is stale, and MCP's word for that is `notifications/resources/
// list_changed` on the session's stream (@yaks/mcp/stream, T-33004). Reaching the app
// is being in the space, so the space's members are who to tell — each on
// their own object, which holds the line whether or not they are listening
// this second. One directory read per event, and nothing at all otherwise.
//
// The tool list is not news any more (T-34541), because it does not move: an
// app's own verbs are commands inside `command` and every caller sees the same
// roster, so a deploy that grew a verb, a person added to a space and an app
// into the trash all leave the tool list exactly where it was. A release still
// says all three lists moved (@yaks/mcp/stream `crossed`), which is the one thing
// that can move them.
//
// The two it needs and nothing else, so a door with no caller behind it can
// say the same news: the space page's restore form is a person's browser, not
// a tool call (apps.ts `saved`).
export let viewsMoved = async (
  ctx: { env: WireEnv; dir: Pick<Directory, 'members'> },
  space: Space,
): Promise<void> => {
  for (let person of await ctx.dir.members(space)) {
    await told(ctx.env, person, 'notifications/resources/list_changed')
  }
}

// One person's reach moved without any deploy (T-33004): added to or removed
// from a space, every view its apps declare appeared or went for them, and
// `viewsMoved` above walks members — which they only just are, or no longer
// are. Told directly.
export let reachChanged = async (
  env: WireEnv,
  person: string,
): Promise<void> => {
  await told(env, person, 'notifications/resources/list_changed')
}

let AT = /^ui:\/\/([a-z0-9-]+)\/([a-z0-9-]+)\/(.+)$/

// Where the app's own pages live, which is what a relative URL inside a view
// has to mean.
let siteOf = (space: Space, env: Host = {}) =>
  `https://${spaceHost(env, space.slug)}`

// The host renders a view with no same-origin server behind it (spec
// §Content Requirements: an HTML document handed over as a resource), so a
// page lifted out of an app's files would lose every relative URL it has.
// The door prepends a `<base href>` naming the app's address and declares
// that address in the resource's `_meta.ui.csp` — `baseUriDomains` for the
// tag to be honored at all, `resourceDomains` for the stylesheet and the
// image it then reaches for. What a view still cannot do this way is
// `./api/…`: that is a cross-site request carrying no session cookie. Its
// data arrives in the tool's answer, and a redraw is a `tools/call` back
// through the host, which does carry who is asking — so nothing here is a
// `connectDomains`.
//
// The same site is the view's sandbox `domain` (tools.ts `uiMeta`): one
// origin per space, so one person's app view never shares a sandbox with
// another's.
export let metaFor = (
  space: Space,
  env: Host = {},
): ReturnType<typeof uiMeta> =>
  uiMeta(siteOf(space, env), {
    baseUriDomains: [siteOf(space, env)],
    resourceDomains: [siteOf(space, env)],
  })

/** One page, as a resource list names it. */
export type View = {
  uri: string
  name: string
  title: string
  description: string
  mimeType: string
  _meta: ReturnType<typeof metaFor>
}

type Viewing = {
  env: Host & { BLOBS: Parameters<typeof r2Objects>[0] }
}

/** What a host lends the views of the apps it serves. */
export type ViewHost<C> = {
  /** the apps the caller holds a seat on, or those `at` names among them */
  seated: (ctx: C, at?: string) => Promise<Offering[]>
  /** the app at `at` where the caller is its customer */
  customers: (ctx: C, at: string) => Promise<Offering[]>
}

export type Views<C> = {
  listViews: (ctx: C) => Promise<View[]>
  readView: (
    ctx: C,
    uri: string,
  ) => Promise<
    { uri: string; text: string; _meta: ReturnType<typeof metaFor> } | null
  >
}

/** The views a host's callers list and read. */
export let appViews = <C extends Viewing>(host: ViewHost<C>): Views<C> => {
  // The pages the caller can reach, one entry each however many tools draw in
  // them. What is listed is what a tool named: an app's other files are the
  // web's business, not this door's, and a private app's are nobody's.
  let listViews = async (ctx: C) => {
    let out: View[] = []
    let seen = new Set<string>()
    for (
      let { space, app, tools } of await host.seated(ctx)
    ) {
      for (let tool of Object.values(tools)) {
        if (!tool.view) continue
        let uri = viewUri(space, app, tool.view)
        if (seen.has(uri)) continue
        seen.add(uri)
        out.push({
          uri,
          name: `${space.slug}/${app.slug}/${tool.view}`,
          title: `${app.title || app.slug}: ${tool.view}`,
          description: `A page ${app.title || app.slug} draws its own tools' ` +
            `answers in, from ${spaceHost(ctx.env, space.slug)}/${app.slug}/.`,
          mimeType: VIEW_MIME,
          _meta: metaFor(space, ctx.env),
        })
      }
    }
    return out
  }

  // One view's bytes, or null when no app the caller can reach declares that
  // page. A file is readable here only because a tool named it: this is not a
  // door onto an app's files, and a private app's pages stay private.
  let readView = async (ctx: C, uri: string) => {
    let at = AT.exec(uri)
    if (!at) return null
    let [, slug, name, file] = at
    let seated = await host.seated(ctx, `${slug}/${name}`)
    let [mine] = seated.length
      ? seated
      : await host.customers(ctx, `${slug}/${name}`)
    if (!mine) return null
    let { space, app, tools } = mine
    let declared = Object.values(tools).some((t) => t.view == file)
    if (!declared) return null
    let blobs = r2Objects(ctx.env.BLOBS)
    let key = `${prefixOf(space, app)}/${file}`
    if (!(await blobs.has(key))) return null
    let page = new TextDecoder().decode(await blobs.get(key))
    // The same tag the app door gives every page it serves (apps.ts
    // `based`), at the absolute address a page rendered off-origin needs.
    let home = `${siteOf(space, ctx.env)}/${app.slug}/`
    return { uri, text: based(home, page), _meta: metaFor(space, ctx.env) }
  }

  return { listViews, readView }
}
