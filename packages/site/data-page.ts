// The page @yaks/data-editor draws an app's data on.
import type { Accepts } from '@yaks/blob'
import { kinds } from '@yaks/data-editor'
import type { Host } from '@yaks/platform/host'
import { Head, Notice } from '@yaks/ui/parts'
import type { VocabDoc } from '@yaks/vocab'
import { createElement as h } from 'react'
import { page, script } from './document.ts'

/** The data editor's page (@yaks/data-editor/editor, served as data.js,
 * draws what is in it): what an app's words keep (@yaks/data-editor `kinds`)
 * and the files it takes, handed to the script as data. */
export let editor = (
  env: Host,
  at: {
    app: string
    at: string
    words: VocabDoc
    version: string
    skin?: string
  },
): Response =>
  page(
    env,
    {
      title: `Data · ${at.app}`,
      headers: {
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
      },
      layout: 'Data',
      skin: at.skin,
      assets: `${at.at}/_web/assets/`,
    },
    h(
      'header',
      { className: 'Desk_Head' },
      h(
        'div',
        null,
        h('a', { className: 'Head_Address', href: `${at.at}/` }, `${at.app} ↗`),
        h(Head.Title, { mod: 'page' }, 'Data'),
      ),
    ),
    h(
      'div',
      { id: 'data' },
      h(
        'noscript',
        null,
        h(Notice, { mod: 'negative' }, 'This page needs JavaScript.'),
      ),
    ),
    h('script', {
      type: 'module',
      dangerouslySetInnerHTML: {
        __html: `
import { open } from ${script(`${at.at}/_web/data.js?v=${at.version}`)}
import * as client from ${script(`${at.at}/api/client.js`)}
await open({
  root: document.getElementById('data'),
  client,
  view: window,
  files: ${script(`${at.at}/api/blob/`)},
  kinds: ${script(kinds(at.words.$defs))},
  accepts: ${
          script(
            [(at.words.blob as Accepts | undefined)?.contentMediaType ?? []]
              .flat().join(',') || null,
          )
        },
})
`,
      },
    }),
  )
