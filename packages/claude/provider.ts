// @yaks/claude as a provider a config names (@yaks/model `ProviderFacet`):
// `claude`, one signed-in `claude -p` per model step, each started before
// the step it answers (mod.ts `claude`).
// The plugin's options are the command it runs (`command`, `args`), and
// whether its steps read the web with the CLI's own tools (`web`, on unless
// `HARNESS_WEB=0`, as every provider's web is). A request
// that names no account signs in with the one the host lends (`Lent.signIn`),
// else the CLI's login in the host's environment, whose plan the limits its
// replies carry are of.

import {
  accountEid,
  accountHome,
  deferredModel,
  type Lent,
  type Model,
} from '@yaks/model'
import { mark } from './mark.ts'
import type { Options } from './mod.ts'
import { claudeDoc } from './vocab.ts'

/** `claude`, the local Claude Code CLI. */
export let providers = (
  lent: Lent,
  options: Options = {},
): Record<string, Model> => {
  let dir = accountHome('claude', lent.env)
  let account = dir ? accountEid(dir) : undefined
  let web = options.web ?? lent.env('HARNESS_WEB') != '0'
  return {
    claude: deferredModel(
      () =>
        import('./mod.ts').then(({ claude }) =>
          claude({
            account,
            env: lent.env,
            signIn: lent.signIn,
            ...options,
            web,
          })
        ),
      {
        vocab: claudeDoc,
        info: true,
        mark,
      },
    ),
  }
}
