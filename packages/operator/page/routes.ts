// The page plugin, listed as `@yaks/operator/page` by a host of a person's own
// (`yak serve`) and by no other: their conversation's page (../page-door.ts)
// and the files it loads, made in this process as they are first asked for. A
// host that builds its files ahead (yaks.app) lists neither, so nothing here
// reaches its bundle.
import { answering, type Passing } from '@yaks/api/routed'
import { once } from '@yaks/fp'
import type { Host } from '@yaks/host'
import { REACH } from '@yaks/platform/names'
import {
  chatPath,
  managePath,
  manifestPath,
  talkPath,
} from '@yaks/platform/routes'
import { pageAssets, pageFiles, pageSheets } from '@yaks/site/page-assets'
import { type Asset, made, served } from '@yaks/web/assets'
import { chatAssets } from '../page-assets.ts'
import { BOX, type PageOptions } from '../page-options.ts'
import { pageDocs } from '../page-words.ts'

export let routes = (host: Host, options: PageOptions = {}): Passing[] => {
  if (!host.config?.person) return []
  let slug = options.slug ?? BOX
  let at = managePath('operator', slug)
  let door = once(async () =>
    (await import('../page-door.ts')).pageDoor(host, options)
  )
  let keeping = { closing: host.stopping }
  // The kit's sheets and what they point at, whose names are known once the
  // sheets are composed.
  let kit = once(async () =>
    served(
      await (await import('@yaks/site/sheet-assets')).kit(),
      '/',
      keeping,
    )
  )
  let files: Asset[] = [
    ...pageAssets,
    // Its words are this host's own, made below.
    ...chatAssets.filter(made),
    ...pageFiles,
    ...pageSheets,
    {
      name: '_uploads.js',
      bundle: new URL(import.meta.resolve('@yaks/client/uploads')),
    },
    {
      name: '_words.js',
      body: () =>
        `export default ${JSON.stringify(pageDocs(host.vocab.docs))}\n`,
    },
  ]
  return [
    ...[
      chatPath(slug),
      chatPath(slug) + '/*',
      manifestPath(slug),
      talkPath('updates', slug),
      talkPath('tasks', slug),
      at,
      at + '/*',
      REACH + '/*',
    ].map((path) => ({
      method: '*',
      path,
      handle: async (request: Request) => answering(await door(), request),
    })),
    ...served(files, '/', keeping),
    {
      method: 'GET',
      path: '/_ui*',
      handle: async (request) => answering(await kit(), request),
    },
  ]
}
