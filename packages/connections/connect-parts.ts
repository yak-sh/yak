/**
 * The parts a page connecting a service draws it with (the Connections page,
 * ./connections-view.ts, and the server's sign-in pages): its logo, what it
 * is and how it connects, how to get its key, the box the key is pasted in
 * (@yaks/connections' own) and the button that begins its sign-in. The
 * service and its integration are separate descriptions. They come from the
 * integration's graph row, regardless of which provider connects it.
 *
 * @module
 */
import { createElement as h, type ReactNode as Kids } from 'react'
import { raw } from '@yaks/html/raw'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Logo } from '@yaks/ui/Logo'
import { More } from '@yaks/ui/More'
import type { Host } from '@yaks/platform/host'
import { integrationLogo } from '@yaks/platform/routes'
import type { Face } from './connections-page.ts'
import { loginFields } from './form.ts'

export let siteLogin = (face: Face): boolean =>
  face.theirs && loginFields(face.fields)

export let credentialLabel = (face: Face): string =>
  siteLogin(face)
    ? 'sign-in details'
    : face.fields.length > 1
    ? 'credentials'
    : face.fields[0]?.label == 'Key'
    ? 'API key'
    : face.fields[0]?.label.replace(/^./, (c) => c.toLowerCase()) ?? 'API key'

/** The box a key is pasted in: @yaks/connections' own, wherever a person is
 * asked for a key. */
export { keyBox } from './form.ts'

let link = (face: Face, at: string | undefined, label: string): Kids =>
  at && /^https:\/\/\S+$/.test(at)
    ? h('a', { href: at, rel: face.theirs ? 'nofollow ugc' : undefined }, label)
    : null

let paragraphs = (text?: string): Kids[] =>
  (text ?? '').split(/\n\s*\n/).filter(Boolean).map((p) => h('p', null, p))

/** The links to the service's homepage and its integration docs. */
export let links = (face: Face): Kids[] =>
  [
    link(face, face.site, 'Website'),
    link(face, face.docs, 'Documentation'),
  ].filter(Boolean)

/** A short instruction beside the fields. The service's full instructions
 * are available separately. */
export let credentialHelp = (face: Face): Kids => {
  if (face.instructions) return null
  return `Enter the ${credentialLabel(face)}.`
}

/** What a person needs to know about the integration before connecting. */
export let overview = (face: Face): Kids[] =>
  [
    face.tagline ? h(Card.Sub, null, face.tagline) : null,
    ...paragraphs(face.description),
  ].filter(Boolean)

/** The developer details of what an integration reaches. */
export let technical = (face: Face): Kids =>
  face.details
    ? h(
      'section',
      { 'aria-label': `About ${face.title}` },
      h('h4', null, `About ${face.title}`),
      paragraphs(face.details),
    )
    : null

/** The service's overview followed by its developer details. */
export let about = (face: Face): Kids[] =>
  [...overview(face), technical(face)].filter(Boolean)

/** The website and documentation links on their own line. */
export let resources = (face: Face): Kids => {
  let to = links(face)
  return to.length
    ? h('p', null, to.flatMap((a, n) => [n ? ' · ' : null, a]))
    : null
}

/** How it connects: by signing in or with a key, directly or through a
 * broker. */
export let connects = (face: Face, keyed: boolean): string => {
  if (siteLogin(face)) return 'Connects with a username and password.'
  let provider = face.broker
    ? face.broker.charAt(0).toUpperCase() + face.broker.slice(1)
    : null
  if (face.connects == 'key' || keyed) {
    return `Connects ${
      provider ? `through ${provider}` : 'directly'
    } using the ${credentialLabel(face)}.`
  }
  let how = face.connects == 'client' ? 'OAuth with your own client' : 'OAuth'
  return `Connects with ${how}${
    provider ? ` through ${provider}` : ' directly'
  }.`
}

/** The service's pitch, integration access and limits, and the way it connects. */
export let detail = (face: Face, keyed: boolean): Kids[] => [
  about(face),
  h(Card.Sub, null, connects(face, keyed)),
  resources(face),
]

/** Markup we made ourselves (a service's instructions, drawn from its
 * Markdown) put into a tree as it is. Never what a person typed. */
export { raw }

/** A service's logo at the head of its card, read from its integration's row
 * (@yaks/platform/routes `integrationLogo`); a neutral mark where it has none. */
export let logo = (
  f: { name: string; logo?: string; image?: string },
  env: Host = {},
): Kids =>
  h(Logo.Mark, { src: integrationLogo(f, env), className: 'Card_Mark' })

/** How a person gets a service's key, as its integration says, open while
 * the key is still wanted. The words are HTML drawn from its markdown. */
export let howTo = (f: Face, open: boolean): Kids =>
  f.instructions
    ? h(
      More,
      { open },
      h(
        More.Summary,
        null,
        siteLogin(f)
          ? 'Sign-in instructions'
          : f.fields.length > 1
          ? 'Credential instructions'
          : `How to get the ${credentialLabel(f)}`,
      ),
      h(More.Body, null, raw(f.instructions)),
    )
    : null

/** The button that begins a sign-in at `face`'s service, sending its form's
 * `do` as `act` where it names one, `quiet` where it is not the next step.
 * A sign-in through a broker (Nango) opens in a new tab, since the broker's
 * page never sends the person back here; the page is read again once they
 * come back to it. */
export let signingIn = (
  face: Pick<Face, 'broker'>,
  label: Kids,
  act?: string,
  quiet = false,
  Control: typeof Button = Button,
): Kids =>
  h(Control, {
    mod: !quiet && 'go',
    type: 'submit',
    ...act ? { name: 'do', value: act } : {},
    ...face.broker ? { formtarget: '_blank' } : {},
  }, label)
