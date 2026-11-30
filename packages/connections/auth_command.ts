// The terminal sign-in command: private input goes directly to authorization
// and the vault, never through a stored tool call.
import type { CliCommand } from '@yaks/cli/host'
import { person } from '@yaks/cli/config'
import { yaksApp } from './yaks-app.ts'
import { authorize } from './authorize.ts'
import { Refused } from '@yaks/graph/errors'
import { connect, need, pick } from './connections.ts'
import { authIO, authorizeCLI } from './authorize_cli.ts'
import { installGitCredential } from './git-config.ts'

let git = async (
  integration: unknown,
  context: Parameters<CliCommand['run']>[2],
) => {
  if (integration != 'yaks.app') return
  try {
    await installGitCredential()
  } catch (error) {
    if ((error as { code?: string }).code != 'ENOENT') throw error
    context.note('Install Git and run yak auth yaks.app to set up Git access.')
  }
}

export let auth: CliCommand['run'] = async (args, host, context) => {
  if (args.key) {
    let integration = typeof args.name == 'string' ? args.name : undefined
    if (!integration) {
      throw new Refused('name the integration for the pasted key')
    }
    let owner = await person(host)
    if (!owner) {
      throw new Refused('a configured person is required to connect a key')
    }
    let as = typeof args.as == 'string' ? args.as : context.as
    if (integration == 'yaks.app') {
      await yaksApp(host).prepare!(integration, as)
    }
    // Whatever could refuse is asked before the paste, so a key pasted is
    // never thrown away. A name no integration holds is kept as a key of its
    // own, sent nowhere until whoever uses it names its hosts.
    let existing = as
      ? await pick(host.graph.read, owner, integration, as).catch(() =>
        undefined
      )
      : undefined
    let asked = existing
      ? undefined
      : await need(host.graph.read, { owner, integration })
    authIO.say('Paste the key and press Enter (input hidden):')
    let key = await authIO.hidden()
    if (!key) throw new Refused('No key supplied')
    let [b] = existing ? [existing] : await host.graph.apply(asked!)
    await connect({ graph: host.graph, vault: host.vault }, b.entity.eid, {
      key,
    }, as)
    await git(integration, context)
    context.out(`${integration} connected.`)
    return 0
  }
  let connected = await authorizeCLI(
    authorize({
      graph: host.graph,
      vault: host.vault,
      owner: await person(host),
    }, yaksApp({ graph: host.graph, vault: host.vault })),
    typeof args.name == 'string' ? args.name : undefined,
    undefined,
    typeof args.as == 'string' ? args.as : context.as,
  )
  await git(args.name, context)
  context.out(connected)
  return 0
}
