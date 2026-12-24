// What `yak machine link|show|give|take|unlink` do (./cli.ts): the owner's
// half of the platform's door for a linked machine (@yaks/platform
// machine-link), asked as the person's own account. The link's token passes
// from the answer to this machine's vault and is never printed.
import type { CliCommand } from '@yaks/cli/host'
import { doorUrl, tokenFor } from '@yaks/cli'
import { forwarded } from '@yaks/cli/account-forward'
import { Refused } from '@yaks/graph/errors'
import { reveal, sealed, unsealed } from '@yaks/secrets'
import { LINK } from '@yaks/sandbox/space'

type Host = Pick<Parameters<CliCommand['run']>[1], 'graph' | 'vault'>
type Context = Parameters<CliCommand['run']>[2]

type Shown = {
  space: string
  link: {
    connections: { connection: string; integration: string; binding: string }[]
  } | null
  token?: string
}

/** How the door is asked: as the account the line selected, or, given a
 * link's token, as the machine that holds it. */
export type Send = (
  form: Record<string, string> | null,
  query: string,
  link?: string,
) => Promise<Response>

let sending = (context: Context): Send => async (form, query, link) => {
  let at = new URL('/api/machine' + query, doorUrl(context.host)).href
  let headers: Record<string, string> = {}
  let bearer: string | null = null
  if (link) headers[LINK] = link
  else {
    bearer = await tokenFor(context.host, context.state, {
      config: context.config,
      as: context.as,
      agent: !!context.via,
    })
    if (!bearer) throw new Refused('Not signed in. Run yak auth yaks.app.')
    headers.authorization = `Bearer ${bearer}`
  }
  let to = forwarded(at, bearer, false, {
    method: form ? 'POST' : 'GET',
    headers,
    body: form && new URLSearchParams(form),
    redirect: 'manual',
  })
  return await fetch(to.url, to.init)
}

let answered = async (r: Response): Promise<Shown> => {
  let text = await r.text()
  let body
  try {
    body = JSON.parse(text)
  } catch { /* said below, as text */ }
  if (r.ok && body) return body
  let why = body?.error?.message ?? text.slice(0, 200)
  if (r.status >= 400 && r.status < 500) throw new Refused(why)
  throw new Error(`The platform answered ${r.status}: ${why}`)
}

type Args = Record<string, string | undefined>

/** The commands, over this machine's graph and vault. */
export let machine = (
  host: Host,
  context: Context,
  send: Send = sending(context),
) => {
  let secret = (a: Args) => a.name || 'YAK_LINK'

  // The space the token kept here is a link to, while it works.
  let linkedTo = async (a: Args): Promise<string | undefined> => {
    let token = await reveal(host.vault, secret(a))
    if (!token) return
    let r = await send(null, '', token)
    if (r.status != 401) return (await answered(r)).space
    await r.body?.cancel()
  }
  let spaceOf = async (a: Args) => {
    let space = a.space || await linkedTo(a)
    if (space) return space
    throw new Refused(
      'This machine is not linked to a space. Run yak machine link <space>, or name one with --space.',
    )
  }
  let ask = async (form: Record<string, string>) =>
    await answered(await send(form, ''))
  let lines = ({ space, link }: Shown) =>
    !link
      ? `${space} has no linked machine.`
      : !link.connections.length
      ? `${space}'s linked machine can use no connections yet. Give it one with yak machine give <connection>.`
      : [
        `${space}'s linked machine can use:`,
        ...link.connections.map((c) =>
          `  ${c.binding}  ${c.integration}  ${c.connection}`
        ),
      ].join('\n')

  return {
    link: async (a: Args) => {
      let space = String(a.space), name = secret(a)
      let had = await linkedTo(a)
      if (had && had != space) {
        throw new Refused(
          `${name} holds this machine's link to ${had}. End it with yak machine unlink, or keep this one under another --name.`,
        )
      }
      let { token, ...shown } = await ask({ do: 'link', space })
      if (!token) throw new Error('The platform answered no token')
      await host.graph.apply([sealed(name, token)])
      if (await reveal(host.vault, name) != token) {
        throw new Error(
          `The link's token could not be saved in the vault. Run yak machine link ${space} again for a new one.`,
        )
      }
      return `This machine is linked to ${space}. The token is kept in its vault as ${name}.\n${
        lines(shown)
      }`
    },
    show: async (a: Args) =>
      lines(
        await answered(
          await send(null, `?space=${encodeURIComponent(await spaceOf(a))}`),
        ),
      ),
    give: async (a: Args) =>
      lines(
        await ask({
          do: 'give',
          space: await spaceOf(a),
          connection: String(a.connection),
          ...a.binding ? { binding: a.binding } : {},
        }),
      ),
    take: async (a: Args) =>
      lines(
        await ask({
          do: 'take',
          space: await spaceOf(a),
          connection: String(a.connection),
        }),
      ),
    unlink: async (a: Args) => {
      let had = await linkedTo(a)
      let space = a.space || await spaceOf(a)
      let shown = await ask({ do: 'unlink', space })
      if (had == space) await host.graph.apply(unsealed(secret(a)))
      return lines(shown)
    },
  }
}
