// A chat's form as the message it sends, for any host whose page posts one.
import { OPERATOR_CONTEXT_LIMIT } from './operator-door.ts'
import { pageContext } from './operator-panel.ts'
import { attachedOf, type File as Kept } from './operator-files.ts'
import { type Space } from '@yaks/platform/directory-types'
import { paneOf } from './operator-view.ts'
import { aboutPath } from '@yaks/dashboard/side-parts'
import { chatPath, MANAGE } from '@yaks/platform/routes'
import { connectAsk } from '@yaks/domains/settings'
import { platformSpace, SLUG } from '@yaks/platform/names'
import { replyReference } from './operator-source.ts'
import type { Sending } from './operator-send.ts'

// What an app's page gave for the corner's note (`?about=`, public/edit.js):
// a JSON object within the Operator's context limit, or
// none.
let aboutOf = (said: string | null) => {
  if (!said || said.length > OPERATOR_CONTEXT_LIMIT) return undefined
  try {
    let about = JSON.parse(said)
    return about && typeof about == 'object' && !Array.isArray(about)
      ? about as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

/** A panel's frame the request comes from: the app whose thread it shows,
 * none for the person's whole conversation, and the origin its parent is on,
 * whose pages ride with its messages, or any web page's for a parent that
 * is a browser extension (`lent`). */
export type Panelled = { app?: string; origin: string; lent?: true }

/** What a chat's form says: the app it is about, what a panel's page says of
 * itself, and the message, once its files are kept. */
export type Worded = {
  app: string
  attached?: ReturnType<typeof pageContext>
  sending: (request: string, files: Kept[]) => Sending
}

/** The form a chat's box or a panel sends, read for `space` at `url`. `zone`
 * is the browser's clock, which rides with the words, so even the first turn
 * answering them has it. */
export let wordsSent = (
  form: FormData,
  { space, url, zone, panel }: {
    space: Space
    url: URL
    zone?: string | null
    panel?: Panelled
  },
): Worded => {
  let text = (name: string) => String(form.get(name) ?? '')
  // The app open beside the chat, which the words are about, and the page
  // they were written on, which its box names (./operator-box.ts `Ask`).
  let app = panel ? panel.app ?? '' : text('app')
  let thread = panel ? '' : text('thread')
  // The tab of that app in front of them (./operator-view.ts `paneOf`).
  let pane = paneOf(text('made'), text('preview'))
  let given = aboutOf(text('context'))
  let said = text('page')
  let attached = panel
    ? pageContext({ ...given, page: said }, panel.lent ? null : panel.origin)
    : undefined
  let context = panel
    ? attached && Object.fromEntries(
      Object.entries(attached).filter(([name]) => name != 'page'),
    )
    : given
  let page = new URL(
    panel
      ? attached && attached.page ||
        (app ? aboutPath(space.slug, app) : chatPath(space.slug))
      : said.startsWith(MANAGE + '/') || context && /^https:\/\//.test(said)
      ? said
      : chatPath(space.slug),
    url,
  )
  return {
    app,
    attached,
    sending: (request, files) => ({
      id: request,
      // A domain typed on Domains is the person's request to connect it
      // (@yaks/domains/pages `CONNECT`).
      say: form.has('connect_domain')
        ? connectAsk(
          text('connect_domain'),
          platformSpace(space),
          text('connect_in').slice(0, 60),
        )
        : text('say'),
      request: {
        channel: 'chat',
        page: page.href,
        ...thread ? { resume: thread } : {},
        ...SLUG.test(app) ? { app, ...pane ? { pane } : {} } : {},
        ...context ? { context } : {},
        ...zone ? { zone } : {},
        // Sent from the New app screen.
        ...form.has('new_app') ? { new_app: true } : {},
      },
      files: files.map(attachedOf),
      replyTo: replyReference(text('replyTo')),
      ...form.has('draft') ? { draft: JSON.parse(text('draft')) } : {},
    }),
  }
}
