// `platform_connection_import`: a provider key the host itself spends from,
// moved from the host's own binding, or issued by the provider, into the
// connection that serves it (./platform-credentials.ts);
// `platform_client_import`: an OAuth client pasted into a connection, kept as
// the client its sign-ins use; and `platform_connection_request`: a call the
// host makes through one.
import type { Ctx } from './mod.ts'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import type { Observe } from '@yaks/outside'
import { reveal } from '@yaks/secrets'
import { refuse, text } from '@yaks/tools/arguments'
import { saying } from '@yaks/platform/tool-reach'

/** What a host lends this tool, as its `reach` option. */
export type Reach = {
  /** Admit the platform's own admin, or refuse the caller: the connection
   * verbs' context as them, and the host's binding of a name before any
   * connection overlays it. */
  platform: () => Promise<{
    acting: Ctx
    worker: (name: string) => string | undefined
    /** hears how the provider that issues a key fares */
    observe?: Observe
  }>
}

let ADMIN_KEY = 'OPENAI_ADMIN_KEY'

/** The implementation of the tool ./vocab/credential.vocab.json declares. */
export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  platform_connection_import: async (call) => {
    let args = argsOf(call)
    let { acting, worker, observe } = await reach.platform()
    let [{ importCredential }, { projectId, projectKey }] = await Promise.all([
      import('./platform-credentials.ts'),
      import('@yaks/openai/project-keys'),
    ])
    let binding = text(args.binding, 'binding')
    let project = args.project
    if (project != null && !projectId(project)) {
      throw refuse('project', 'Give an OpenAI project ID')
    }
    let value = await importCredential(acting, binding, {
      worker,
      mint: project == null ? undefined : async () => {
        let key = await reveal(acting.vault, ADMIN_KEY, {
          env: () => undefined,
        }) ?? worker(ADMIN_KEY)
        if (!key) {
          throw refuse(
            'source',
            'The platform has no OpenAI Admin API credential',
          )
        }
        return projectKey(
          key,
          project,
          `yaks.app ${binding}`,
          undefined,
          observe,
        )
      },
    })
    return saying(
      `${value.binding} is serving from its platform connection.`,
      value,
    )
  },

  platform_client_import: async (call) => {
    let { acting } = await reach.platform()
    let { importClient } = await import('./platform-credentials.ts')
    let value = await importClient(
      acting,
      text(argsOf(call).binding, 'binding'),
    )
    return saying(
      `${value.client} is the client ${value.binding} holds.`,
      value,
    )
  },

  platform_connection_request: async (call) => {
    let args = argsOf(call)
    let { acting } = await reach.platform()
    let { platformRequest } = await import('./platform-credentials.ts')
    let binding = text(args.binding, 'binding')
    let value = await platformRequest(acting, binding, {
      url: text(args.url, 'url'),
      ...args.method == null ? {} : { method: String(args.method) },
      ...args.body == null ? {} : { body: args.body },
    })
    return saying(`${binding} answered ${value.status}.`, value)
  },
})
