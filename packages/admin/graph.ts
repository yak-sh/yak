// The `@yaks/admin/graph` facet: the keeper this plugin lends its host,
// `worker`, which puts a key on a Worker script of the account this config
// names as one of its secrets. Its place is `<script>/<NAME>`: an ask
// naming `{via: "worker", at: "yak/BUILD_LOG_TOKEN"}` (@yaks/connections
// `keep`) has a pasted key put on yak's Worker as BUILD_LOG_TOKEN. It puts
// with the admin's own Cloudflare token, `CLOUDFLARE_ADMIN_TOKEN` in this
// box's vault (Workers Scripts write), read when it puts.
//
// And `oauth-client`, which registers a public OAuth client on yaks.app: its
// place is the client's name, as an integration's `client` names it, so an ask
// naming `{via: "oauth-client", at: "x-ads"}` has a pasted client ID sign
// every space in. One with a secret is kept with `yak admin client`.
//
// And it lends `yaks.app` as a remote (./remote.ts), which tasks are moved to.
import type { Host } from '@yaks/host'
import type { Keeper } from '@yaks/host/keepers'
import { reveal } from '@yaks/secrets'
import { putSecret } from '@yaks/cloudflare/scripts'
import { account } from './account.ts'
import { keepClient } from './api.ts'
import { ADMIN } from '@yaks/platform/bots'
import type { Options } from './service.ts'

export { remotes } from './remote.ts'
export { correspondence } from './correspondence.ts'

let TOKEN = 'CLOUDFLARE_ADMIN_TOKEN'

/** `worker`: a Worker script's secret, at `<script>/<NAME>`. `oauth-client`:
 * a public OAuth client's id on yaks.app, at the client's name. */
export let keepers = (
  host: Pick<Host, 'vault' | 'config' | 'graph'>,
  options: Options = {},
  keep: typeof keepClient = keepClient,
): Record<string, Keeper> => ({
  'oauth-client': {
    keep: async (name, value) => {
      let id = value.trim()
      if (!id || /\s/.test(id)) throw new Error('a client ID is one word')
      await keep((await account(host)(ADMIN)).bearer, name, { id })
    },
  },
  worker: {
    waiting: () => options.account ? undefined : 'waiting for an account',
    keep: async (at, value) => {
      let [script, name, ...rest] = at.split('/')
      if (!script || !name || rest.length) {
        throw new Error(`a Worker secret is <script>/<NAME>, not ${at}`)
      }
      let token = await reveal(host.vault, TOKEN)
      if (!token) throw new Error(`${TOKEN} is not in this box's vault`)
      await putSecret(
        { CF_ACCOUNT: options.account, token },
        script,
        name,
        value,
      )
    },
  },
})
