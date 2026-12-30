// Quick contract checks for both storefront mounts without a DOM shim.
import { h } from 'preact'
import { draw } from './site/frame.ts'
import { Home, HomeHead } from './site/home.ts'

for (
  let base of ['https://printbound.net/', 'https://checks.yaks.app/printbound/']
) {
  Deno.test(
    'The moon garden at ' + base + ' keeps the ordering and book links',
    () => {
      const html = draw(base, h(Home, { base }))
      for (
        const path of [
          '#chat',
          '#pdf',
          'send-your-book',
          'studio#new',
          'print-from-chatgpt-or-claude#chatgpt',
          'print-from-chatgpt-or-claude#claude',
          'img/maya-photo.webp',
          'img/maya-book.webp',
          'img/garden.webp',
          'img/garden-tall.webp',
          'img/spread.webp',
          'api/form/send-your-book',
        ]
      ) {
        if (!html.includes(base + path)) throw new Error('Missing ' + path)
      }
      for (
        const id of ['start', 'chat', 'pdf', 'gifts', 'proof', 'pricing', 'how']
      ) {
        if (html.split('id="' + id + '"').length !== 2) {
          throw new Error('Expected one ' + id)
        }
      }
      if (!html.includes('data-send') || !html.includes('application/pdf')) {
        throw new Error('Missing PDF submission form')
      }
      const photoHome = draw(base, h(Home, { base, photos: true }))
      if (
        !photoHome.includes('Start with a photo') ||
        !html.includes('Start my book') || !photoHome.includes('Example: Maya')
      ) {
        throw new Error('Missing photo action or sample caption')
      }
      const head = draw(base, h(HomeHead, { base }))
      if (
        !head.includes(base + 'og.png') || !head.includes('application/ld+json')
      ) {
        throw new Error('Missing sharing metadata')
      }
    },
  )
}
