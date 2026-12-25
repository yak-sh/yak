// The gallery's browser door uses the same installation as the connector.
//
// A priced app is bought on the way (D-464): an install refused for want of a
// purchase opens a checkout on the maker's payment account, which hands the
// buyer back here with the checkout's id. The payment is read then, recorded
// (@yaks/selling/purchases) and the copy installed. What was paid for is
// found from the checkout, so a buyer whose maker renamed or withdrew the
// offer meanwhile still gets the release they bought; one whose app is gone is
// told a refund is due, and so are the maker's owners.
import { writes } from '@yaks/member'
import type { Directory } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { lentStore } from './machine.ts'
import { refusing } from '@yaks/workerd/defects'
import { createElement as h } from 'react'
import { Button, Card, Form, Notice, Select } from '@yaks/ui/parts'
import { url } from '@yaks/platform/host'
import { appReferralLink } from '@yaks/member/app-referral'
import { installAt, isBack, signInAt } from '@yaks/platform/routes'
import { whoIs } from './session.ts'
import { drawn, head } from './shell.ts'
import { call } from './tools.ts'
import { copyOf } from './gallery-demo.ts'
import { url as appUrl } from './directory.ts'
import { shops } from './payments.ts'
import { platformFee } from './sell.ts'
import {
  buyCopy,
  current,
  type Offered,
  owing,
  type Returned,
  returned,
  soldOffer,
  Unbought,
} from '@yaks/selling/purchases'
import { bought, buyWords, type Price } from '@yaks/selling/price'
import type { Step } from '@yaks/visits/funnel'
import { step } from '@yaks/visits/funnel-step'
import { installableVisit } from '@yaks/visits/visits'
import { ledgerOf } from './visit.ts'
import { opened, seal } from '@yaks/platform/seal'
import { cookieValue } from '@yaks/platform/cookie'
import { fromOurs } from '@yaks/platform/host'
import { referred } from '@yaks/visits/platform-arrival'
import { GIT_STORE } from '@yaks/store/door'
import { storeName } from '@yaks/platform/names'
import { wake } from '@yaks/store/starting'
import { recordEvent } from './build-door.ts'

export { INSTALL as PATH, installAt as at } from '@yaks/platform/routes'

let page = (
  env: Env,
  title: string,
  name: string,
  spaces: Space[],
  why = '',
  status = 200,
  selected = '',
  kept = false,
  price: Price | null = null,
  owed: Space[] = [],
) => {
  // Someone with no space yet is given one, which has bought nothing.
  let costs = price && (owed.length || !spaces.length) ? price : null
  let install = h(
    Button,
    { mod: 'go', type: 'submit' },
    costs ? buyWords(costs) : 'Install app',
  )
  return drawn(
    head(
      env,
      title,
      'Get your own copy of this app.',
      url(env, installAt(name)),
      false,
    ),
    h(
      'main',
      { className: 'Page' },
      h('h1', { className: 'Title' }, title),
      why ? h(Notice, { mod: 'negative', role: 'alert' }, why) : null,
      name
        ? h(
          Form,
          {
            as: Card,
            method: 'post',
            action: installAt(name),
            title: 'Get your own copy',
            subtitle: kept
              ? 'What you made in this browser comes with it, and only you can see it.'
              : 'Your copy has its own data. You can make it your own.' +
                (costs ? ` ${bought(costs)}` : ''),
          },
          spaces.length
            ? h(
              Form.Field,
              null,
              h(Form.Label, { for: 'install-space' }, 'Install in'),
              h(
                Form.Line,
                null,
                h(
                  Select,
                  {
                    id: 'install-space',
                    name: 'space',
                    required: true,
                  },
                  spaces.map((s) =>
                    h(
                      'option',
                      { value: s.slug, selected: s.slug == selected },
                      `${s.title} (${s.slug})` +
                        (costs && !owed.includes(s) ? ', nothing to pay' : ''),
                    )
                  ),
                ),
                install,
              ),
            )
            : h(Form.Actions, null, install),
        )
        : null,
      h('p', null, h('a', { href: '/gallery' }, 'Back to the gallery')),
    ),
    { status },
  )
}

// A stranger's press of a listing's button, kept in their browser for as long
// as signing up takes: the app it was for, sealed so no link or other site
// can make one. Back from signing in with it, nothing is left to ask, so the
// copy is made on that GET. The mark on the address (`isBack`) alone is
// anybody's to write, and installs nothing.
let PRESS = '__Host-yak_press'
let PRESS_LIFE = 30 * 60
let pressCookie = (value: string, life: number) =>
  `${PRESS}=${value}; Path=/; Max-Age=${life}; Secure; HttpOnly; SameSite=Lax`
let pressing = async (env: Env, name: string) =>
  pressCookie(
    await seal(
      'press',
      { name, exp: Math.floor(Date.now() / 1000) + PRESS_LIFE },
      env.SESSION_SECRET!,
    ),
    PRESS_LIFE,
  )
let pressed = async (req: Request, env: Env, name: string) => {
  let token = cookieValue(req.headers.get('cookie'), PRESS)
  let press = token && env.SESSION_SECRET
    ? await opened<{ name: string; exp: number }>(
      'press',
      token,
      env.SESSION_SECRET,
    )
    : null
  return press?.name == name && press.exp * 1000 > Date.now()
}
let spent = pressCookie('', 0)

let redirect = (to: string, cookie?: string) =>
  new Response(null, {
    status: 303,
    headers: { location: to, ...cookie ? { 'set-cookie': cookie } : {} },
  })

// What became of the checkout a buyer came back from, or why it went unread.
type Came = Returned | { did: 'failed'; error: unknown }

let onOffer = (offer: Offered | null) =>
  offer?.app.published && !offer.app.trashed && !offer.space.trashed
    ? offer
    : null

// Have the maker's Operator ask its owners to refund a copy that cannot be
// made. Opening the return address again tells them nothing new.
let refundDue = async (
  env: Env,
  dir: Directory,
  maker: Space,
  checkout: string,
  buyer: string,
  what: string,
) => {
  await Promise.all(
    (await dir.owners(maker)).map((owner) =>
      recordEvent(env, maker.eid, {
        to: owner,
        subject: `${buyer} is due a refund`,
        words: `${buyer} paid for a copy of ${what}, and it could not be ` +
          'installed because the release they bought is gone. Please refund ' +
          'them in your Stripe dashboard, and cancel the subscription if ' +
          `they started one. The checkout is ${checkout}.`,
        id: `refund-due|${checkout}|${owner}`,
        needs: true,
      })
    ),
  )
}

export let answer = async (req: Request, env: Env, dir: Directory) => {
  if (!['GET', 'POST'].includes(req.method)) {
    return new Response(null, { status: 405, headers: { allow: 'GET, POST' } })
  }
  let asked = new URL(req.url).searchParams
  let name = asked.get('name') ?? ''
  // The space a buy link names, and the checkout a buyer comes back from.
  let wanted = asked.get('space') ?? ''
  let checkout = asked.get('checkout') ?? ''
  let back = req.method == 'GET' && !!checkout
  let listed = name ? onOffer(await dir.offered(name)) : null
  // The space that sold the checkout. Another maker may hold the name now.
  let maker = back && asked.get('maker')
    ? await dir.at(asked.get('maker')!)
    : listed?.space ?? null
  if (back && listed?.space.eid != maker?.eid) listed = null
  if (!listed && !back) {
    return page(
      env,
      'App unavailable',
      '',
      [],
      'This app is no longer available to install.',
      404,
    )
  }
  let who = await whoIs(req, env, () => Promise.resolve(null))
  // A stranger signs in on the way, and one who pressed the button (a
  // gallery listing's "Make your own copy") comes back marked, so the funnel
  // counts the press, the return and the page shown each on its own line.
  // A press from one of our own pages is kept (`PRESS`); another site's post
  // is no press of this person's.
  if (!who.person) {
    let press = req.method == 'POST'
    if (press) step(env, 'install_sign_in', req)
    let to = installAt(name, press) +
      (wanted ? `&space=${encodeURIComponent(wanted)}` : '') +
      (back && maker ? `&maker=${encodeURIComponent(maker.eid)}` : '') +
      (checkout ? `&checkout=${encodeURIComponent(checkout)}` : '')
    let signIn = signInAt(url(env, to), env)
    return redirect(
      referred(req) || !listed
        ? signIn
        : appReferralLink(signIn, listed.app.eid, url(env)),
      press && fromOurs(req, env) ? await pressing(env, name) : undefined,
    )
  }
  let person = who.person
  // Asked again once it became one, the install answers that app.
  let now = env.CLOCK?.now() ?? Date.now()
  let came: Came | null = back
    ? await returned(dir, await shops(env), maker, checkout, now)
      .catch((error: unknown) => ({ did: 'failed', error }))
    : null
  // What is installed: the app the checkout sold, as it is offered now, or
  // the release it was sold at where the offer has been withdrawn (`sold`).
  let offer = came?.did == 'gone' ? null : listed
  let sold: Offered | undefined
  if (came?.did == 'bought') {
    let { published } = came.offer.app
    offer = published ? onOffer(await dir.offered(published.name)) : null
    if (!offer) offer = sold = soldOffer(came.offer, came.held.version ?? 0)
    name = offer.app.published!.name
  }
  // The copy's files are read from the Git store and its roles from the
  // publisher's, whose cold starts held an install 2 s (T-8452), so both start
  // while they choose a space.
  if (offer) {
    for (let store of [GIT_STORE, storeName(offer.space, offer.app)]) {
      wake(lentStore(env), store, undefined, { whole: true })
    }
  }
  let address = await dir.emailAt(person)
  let counted = (taken: Step) => step(env, taken, req, { who: address })
  let spaces = (await dir.seats(person))
    .filter((s) => !s.space.trashed && writes(s.role)).map((s) => s.space)
  let title = `Install ${offer?.app.title ?? 'your app'}`
  // Only the signed-in account’s visit can come with the copy.
  let visit = who.via && offer
    ? await installableVisit(ledgerOf(env), person, who.via, offer.app.eid)
    : null
  let kept = !!visit && !visit.adopted
  // An app no longer offered has no form to press, only what became of it.
  let shown = async (why = '', status = 200, selected = wanted) =>
    !offer || sold ? page(env, title, '', [], why, status) : page(
      env,
      title,
      name,
      spaces,
      why,
      status,
      selected,
      kept,
      offer.app.published!.price ?? null,
      await owing(dir, offer, spaces, person, now),
    )
  // Somebody signed in shown the form, by opening the page or by pressing a
  // listing's button with more than one space to choose from.
  let offered = () => {
    counted('install_form')
    return shown()
  }
  let refusedAs = async (error: unknown, space: string, cookie?: string) => {
    let status = refusing(error, { request: `${req.method} /install` })
    let refused = await shown(
      (error instanceof Error ? error.message : String(error)) +
        (came?.did == 'bought'
          ? ' Your payment is kept: open this page again to retry.'
          : ''),
      status,
      space,
    )
    if (cookie) refused.headers.append('set-cookie', cookie)
    return refused
  }
  // Send them to pay for the copy `space` is to have.
  let buy = async (space: Space, cookie?: string) => {
    try {
      let to = await buyCopy(await shops(env), offer!, {
        space,
        buyer: person,
        bps: await platformFee(env, offer!.space),
        email: address,
      }, env)
      return redirect(to, cookie)
    } catch (error) {
      return refusedAs(error, space.slug, cookie)
    }
  }
  // Make the copy in `space`, or in the one app_install finds them with none
  // named, and send them into it.
  let install = async (space: string, cookie?: string) => {
    try {
      let installed = await call(
        {
          env,
          dir,
          person,
          who: {
            person,
            via: 'session',
            instrument: who.via,
            until: who.until,
          },
          ...sold ? { sold } : {},
        },
        'app_install',
        { name, ...space ? { space } : {}, ...visit ? { visit: true } : {} },
      )
      let destination = installed.value?.url
      if (typeof destination != 'string') {
        throw new Error('Installation returned no app address')
      }
      counted('install_done')
      return redirect(destination, cookie)
    } catch (error) {
      return error instanceof Unbought
        ? buy(error.space, cookie)
        : refusedAs(error, space, cookie)
    }
  }
  // Back from paying. The address can be opened again, so a space that holds
  // a copy is sent to it rather than given another.
  let paid = async (came: Came) => {
    try {
      if (came.did == 'failed') throw came.error
      if (came.did == 'unknown') {
        return shown('We could not find that payment.', 404)
      }
      if (came.did == 'not paid') {
        return shown(
          came.processing
            ? 'Your payment is still going through. Come back to this page once it has, and your copy installs without paying again.'
            : 'That payment was not completed, so nothing was installed.',
        )
      }
      let space = spaces.find((s) => s.eid == came.space)
      if (!space) {
        return shown(
          'That copy was bought for a space this account cannot install in.',
          403,
        )
      }
      let apps = await dir.apps(space)
      let copy = offer && copyOf(apps, offer.app)
      if (copy?.version) return redirect(appUrl(space, copy, env))
      if (came.did == 'bought') {
        if (!sold) return install(space.slug)
        if (!current(came.held, now)) {
          return shown(
            'What you paid for has ended, and its maker no longer offers this app.',
            404,
          )
        }
        let releases = await dir.deployIndex(sold.app)
        if (releases.some((v) => v.version == came.held.version)) {
          return install(space.slug)
        }
      }
      let from = came.did == 'gone' ? came.maker : came.offer.space
      let owes = `${from.title || from.slug} owes you a refund`
      let gone = 'The app you paid for no longer exists to install'
      // A copy outlives its app and stops naming it, so one here may be the
      // copy this checkout already made.
      if (
        came.did == 'gone' &&
        apps.some((a) => a.installed && !a.installed.of && !a.trashed)
      ) {
        return shown(
          `${gone}. If your copy is not already in ${space.slug}, ${owes}: ` +
            `ask them for it with this payment reference, ${checkout}.`,
          404,
        )
      }
      await refundDue(
        env,
        dir,
        from,
        checkout,
        address ?? 'Someone',
        offer?.app.title ?? 'an app',
      )
      return shown(
        `${gone}, so ${owes}. We have told them. ` +
          `Your payment reference is ${checkout}.`,
        404,
      )
    } catch (error) {
      return refusedAs(error, wanted)
    }
  }
  // The space a copy goes to when nobody chose: their one, or with none the
  // one app_install makes them. With several to choose from, the form asks.
  let only = spaces.length == 1 ? spaces[0].slug : ''
  let asks = spaces.length > 1
  if (req.method == 'GET') {
    if (came) return paid(came)
    if (!isBack(new URL(req.url))) return offered()
    counted('install_back')
    // Back from signing in, the press is spent whatever happens next.
    if (!asks && await pressed(req, env, name)) return install(only, spent)
    let form = await offered()
    form.headers.append('set-cookie', spent)
    return form
  }
  let form = await req.formData()
  let space = String(form.get('space') ?? '') || only
  if (!space && asks) return offered()
  return install(space)
}
