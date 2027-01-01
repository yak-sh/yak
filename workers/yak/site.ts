// The pages the Site entrypoint keeps in Cloudflare's cache (wrangler.toml),
// which @yaks/gallery/public-site answers over this Worker's directory, apps,
// guide and sign-in.
import { copyOf } from '@yaks/directory/directory-copy'
import { publicSite } from '@yaks/gallery/public-site'
import { offered } from '@yaks/identity/oidc'
import { cornerAt, edged } from './apps.ts'
import { directory, fetch as door } from './directory.ts'
import * as docs from './docs.ts'
import { bound, type Env } from './env.ts'
import { galleryPage, integrationsPage } from './listing-pages.ts'
import { childrenOf } from '@yaks/platform/hosted-children'
import { textable } from './phones.ts'
import { askEmail } from './signin-pages.ts'

export {
  at,
  drawn,
  HOME_API,
  homeTarget,
  validated,
  worn,
} from '@yaks/gallery/public-site'

export let { forward, pencil, fetch, statics } = publicSite<Env>({
  edged: (...asked) => edged(...asked),
  cornerAt: (...asked) => cornerAt(...asked),
  directory: (env, { remembered, uncopied, copyFirst }) =>
    directory(bound(env.DIRECTORY, door, env), {
      copy: uncopied ? undefined : copyOf(env),
      memory: remembered ? env.STORE && childrenOf(env.STORE) : undefined,
      copyFirst,
      time: env.CLOCK,
      public: true,
    }),
  guide: docs.answer,
  files: async (req, env) => (await import('./files.ts')).fetch(req, env),
  login: async (env) => {
    let [texts, providers] = await Promise.all([textable(env), offered(env)])
    return askEmail({ texts, providers }, env)
  },
  galleryPage,
  integrationsPage,
})
