// The site chrome around the yaks.app plugin's documentation.
import { answer as docsAnswer, type Site } from '../../plugins/yaks-app/docs.ts'
import { url } from '@yaks/platform/host'
import { drawn } from './site/copy.ts'
import { head } from '@yaks/site/shell'
import { asset } from '@yaks/platform/site-assets'

export let answer = (
  req: Request,
  env: Site,
  path: string,
): Promise<Response | null> =>
  docsAnswer(req, env, path, (site, path, description, page) =>
    drawn(
      head(site, page.title, description, url(site, path)) +
        (page.listed
          ? `\n<script type="module" src="${
            asset(site, '_contents.js')
          }"></script>`
          : ''),
      page.main,
      { body: 'Docs' },
    ))
