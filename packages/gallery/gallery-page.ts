// The gallery (T-34475): the published apps their owners asked us to show, at
// /gallery, in the sitemap, and answerable to an agent over `gallery_search`.
//
// Publishing makes an app installable by anybody; being listed is a separate
// act, because it puts somebody's app on our own front door. So the owner asks
// (`gallery: true`) and the platform answers (./review-page.ts), and until then
// the app is on no page here. Withdrawing or unpublishing clears the ask; an
// app in the trash is screened out of the offers and comes back listed when it
// is restored.
import { asset } from '@yaks/platform/site-assets'
import { type Host, url as siteUrl } from '@yaks/platform/host'
import { buyWords, offerLd } from '@yaks/selling/price'
import { GALLERY } from '@yaks/site/listed-pages'
import { type Drawn, head } from '@yaks/site/shell'
import { priceTag } from '@yaks/text/money'
import { Button, Card, Search, State, Toolbar } from '@yaks/ui/parts'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import type { Shown } from './gallery-listings.ts'
import { reputationOf } from './reputation-view.ts'
import { PATH } from './review-ticket.ts'

// The app's name and picture open it too. Get a copy posts to the install
// page, which sells one where the app has a price.
/** An app as a card of the gallery. */
export let card = (a: Shown): ReactElement<{ className?: string }> => {
  let price = a.app.published?.price ?? null
  return h(
    Card,
    {
      as: 'li',
      className: 'Make_Card',
      id: a.name,
      titleAs: 'h3',
      title: h(Card.Link, { href: a.at }, a.title),
      actions: h(
        Fragment,
        null,
        h(
          Card.Form,
          {
            method: 'post',
            action: `/install?name=${encodeURIComponent(a.name)}`,
          },
          h(
            Card.Action,
            { type: 'submit' },
            price ? buyWords(price) : 'Get a copy',
          ),
        ),
        h(
          Card.Action,
          { href: a.at },
          'Try it ',
          h('span', { 'aria-hidden': 'true' }, '↗'),
        ),
      ),
    },
    h(
      'a',
      {
        className: 'Make_Shot',
        href: a.at,
        tabindex: -1,
        'aria-hidden': 'true',
      },
      a.shot
        ? h('img', {
          className: 'Make_Image',
          src: a.shot,
          alt: '',
          loading: 'lazy',
          width: 1200,
          height: 630,
        })
        : h('img', {
          className: 'Make_Image Make_Shot-none',
          src: '/yak.webp',
          alt: '',
          loading: 'lazy',
          width: 384,
          height: 384,
        }),
    ),
    price ? h(State, null, priceTag(price)) : null,
    a.about ? h(Card.Sub, null, a.about) : null,
    a.reputation ? reputationOf(a.reputation) : null,
  )
}

// The card a gallery page stands on: its heading, what it says, and what
// follows from it.
export let join = (
  title: string,
  ...rest: ReactNode[]
): ReactElement<{ className: string }> =>
  h(
    'main',
    { className: 'Page' },
    h(
      Card,
      { className: 'Join', titleAs: 'h1', title },
      ...rest,
    ),
  )
export let note = (...said: ReactNode[]): ReactNode =>
  h('p', { className: 'Note' }, ...said)
export let back = (): ReactNode =>
  h(
    'p',
    { className: 'Join_Doors' },
    h(Button, { mod: 'go', href: PATH }, 'The gallery'),
  )

// The gallery itself. The JSON-LD is the same list said for a machine — an
// ItemList of SoftwareApplications, which is what each of these is, each
// offered at its price.
export let galleryPage =
  (drawn: Drawn) => (all: Shown[], env: Host = {}): Response =>
    drawn(
      `${head(env, GALLERY.title, GALLERY.description, `${siteUrl(env, PATH)}`)}
<script type="module" src="${asset(env, '_search.js')}"></script>
<script type="application/ld+json">
${
        JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          '@id': `${siteUrl(env, PATH)}`,
          url: `${siteUrl(env, PATH)}`,
          name: GALLERY.title,
          description: GALLERY.description,
          isPartOf: { '@id': `${siteUrl(env, '/#website')}` },
          mainEntity: {
            '@type': 'ItemList',
            numberOfItems: all.length,
            itemListElement: all.map((a, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              item: {
                '@type': 'SoftwareApplication',
                name: a.title,
                description: a.about,
                url: a.at,
                applicationCategory: 'WebApplication',
                operatingSystem: 'Web browser',
                offers: offerLd(a.app.published?.price ?? null),
              },
            })),
          },
        })
      }
</script>`,
      h(
        'main',
        { className: 'Page' },
        h(
          'section',
          { className: 'Make', 'aria-labelledby': 'gallery' },
          h(
            'div',
            { className: 'Make_Intro' },
            h(
              Toolbar,
              { mod: 'plain' },
              h(
                Toolbar.Text,
                null,
                h(
                  Toolbar.Title,
                  { id: 'gallery', className: 'Title' },
                  'The gallery',
                ),
              ),
              all.length
                ? h(Search, {
                  label: 'Search the gallery',
                  controls: 'gallery-apps',
                  items: '.Make_Card',
                })
                : null,
            ),
            note(
              'Explore apps made with yaks.app. Try one out or make it your own.',
            ),
            note(
              'Try ',
              h(
                'a',
                { href: 'https://jeff.yaks.app/msp430/' },
                'MSP430 Time Machine',
              ),
              ', a microcontroller simulator, or ',
              h(
                'a',
                { href: 'https://jeff.yaks.app/msp430/demos/tour' },
                'take the tour',
              ),
              '.',
            ),
          ),
          all.length
            ? h(
              'ul',
              { id: 'gallery-apps', className: 'Make_List' },
              all.map(card),
            )
            : note(
              'No apps yet. ',
              h('a', { href: '/login' }, 'Make the first one.'),
            ),
        ),
        h(
          Card,
          {
            className: 'Join',
            'aria-labelledby': 'yours',
            titleId: 'yours',
            title: 'Make one of your own',
          },
          note(
            'Describe what you need. Your assistant builds it, and we keep it online.',
          ),
          h(
            'p',
            { className: 'Join_Doors' },
            h(Button, { mod: 'go', href: '/login' }, 'Start free'),
          ),
        ),
      ),
      { body: 'Gallery', preload: env },
    )
