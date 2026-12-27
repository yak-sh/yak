// Each published app's own page on yaks.app (T-131911, D-131886 item 21):
// what it is, who made it, a way to open it and a way to make your own copy,
// which a priced app sells (D-464, @yaks/selling/price),
// at https://yaks.app/apps/<name> (@yaks/platform/routes `pageAt`), where <name> is the platform-wide name it
// is published under (tools.ts app_publish), the one `app_install` takes.
//
// Opening the app comes first, because a stranger who has not seen it has not
// yet decided anything; making a copy is the quieter second action, for
// someone who has looked and wants one (install.ts). It is the page the
// "Made with yaks.app" badge opens (public/badge.js).
//
// Every published app has one, listed or not, the way every published app
// already has its install page: it describes the person's own app to whoever
// they send it to, and is never on a page of ours or in a search engine until
// the gallery has listed it (@yaks/gallery/gallery-review). Unpublishing takes it away at once,
// since it reads the offers (`shown`) and is served uncached, as the install
// page is.
import { mode, reads } from '@yaks/member'
import type { Directory } from '@yaks/directory/directory'
import { caught } from '@yaks/workerd/defects'
import { openable, reputing, type Shown, shown } from './gallery-listings.ts'
import { pictureOf } from './app-picture.ts'
import { PAGE, pageAt, publisherAt } from '@yaks/platform/routes'
import { reputationOf } from './reputation-view.ts'
import { createElement as h, type ReactNode } from 'react'
import { Button, Card, Form, State } from '@yaks/ui/parts'
import { bought, buyWords } from '@yaks/selling/price'
import { priceTag } from '@yaks/text/money'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { appReferralLink } from '@yaks/member/app-referral'
import { installAt } from '@yaks/platform/routes'
import { lost } from '@yaks/site/status-pages'
import { type Drawn, head } from '@yaks/site/shell'
import { asset } from '@yaks/platform/site-assets'

let page = (drawn: Drawn, a: Shown, env: Host = {}): Response => {
  // A stranger who cannot open it is offered the copy and nothing to open.
  let opened = openable(a, env)
  let listed = !!a.app.gallery?.listedAt
  let shot = a.shot && (reads(mode(a.app.access), null) || listed) ? a.shot : ''
  let price = a.app.published?.price ?? null
  let small = (...said: ReactNode[]) =>
    h('p', { className: 'Note Note-small' }, ...said)
  return drawn(
    head(
      env,
      `${a.title}, made with yaks.app`,
      a.about || `${a.title}, an app made with yaks.app.`,
      pageAt(a.name, env),
      listed,
      shot,
    ) +
      // Its visit, counted by its own script (@yaks/visits/funnel-step
      // `loaded`).
      `\n<script src="${asset(env, 'cta.js')}" defer></script>`,
    h(
      'main',
      { className: 'Page' },
      h(
        Card,
        {
          as: 'article',
          className: 'Listing',
          'aria-labelledby': 'app',
          titleAs: 'h1',
          titleId: 'app',
          title: a.title,
          subtitle: a.about,
        },
        // A listed app's space shares it in public, so it has a page
        // (publisher-page.ts); an unlisted one's may not.
        small(
          'Made at ',
          listed
            ? h(
              'a',
              { href: publisherAt(a.space.slug, env) },
              spaceHost(env, a.space.slug),
            )
            : spaceHost(env, a.space.slug),
        ),
        a.reputation ? reputationOf(a.reputation) : null,
        price ? h(State, null, priceTag(price)) : null,
        shot
          ? h(
            'a',
            {
              className: 'Make_Shot Listing_Shot',
              href: a.at,
              tabindex: -1,
              'aria-hidden': 'true',
            },
            h('img', {
              className: 'Make_Image',
              src: shot,
              alt: '',
              width: 1200,
              height: 630,
            }),
          )
          : null,
        h(
          'div',
          { className: 'Listing_Doors' },
          opened ? h(Button, { mod: 'go', href: a.at }, 'Open the app') : null,
          h(
            Form,
            {
              className: 'Listing_Form',
              method: 'post',
              action: installAt(a.name),
            },
            h(
              Button,
              { type: 'submit' },
              price ? buyWords(price) : 'Make your own copy',
            ),
          ),
        ),
        // What a copy costs, beside the button, in the sign-in page's words
        // (signin-pages.ts `copying`): nothing, unless its maker priced it.
        small(
          `Your copy is ${
            price ? 'yours' : 'free'
          }: its own address, its own data, and the people you choose.`,
          price ? ` ${bought(price)}` : '',
        ),
      ),
      h(
        'p',
        { className: 'Note Listing_Made' },
        'Made with yaks.app, where you build, host and share web apps. ',
        h(
          'a',
          { href: appReferralLink('/', a.app.eid, url(env)) },
          'See how it works',
        ),
      ),
    ),
  )
}

/** The page for the app published under the name in `path`, or a 404 once
 * nothing is published under it. */
export let appPage = (drawn: Drawn) =>
async (
  req: Request,
  env: Parameters<typeof pictureOf>[0],
  path: string,
  dir: Directory,
): Promise<Response> => {
  if (!['GET', 'HEAD'].includes(req.method)) {
    return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
  }
  // A published name is a slug (tools.ts app_publish), so it is its own
  // address and needs no decoding.
  let name = path.slice(PAGE.length)
  let found = name && !name.includes('/')
    ? (await shown(dir, env)).find((a) => a.name == name)
    : null
  if (!found) return lost(env)
  ;[found] = await reputing(dir, [found])
  let shot = await pictureOf(env, found.space, found.app).catch((e) => {
    caught(e, { request: 'app page picture' })
    return ''
  })
  return page(drawn, { ...found, shot }, env)
}
