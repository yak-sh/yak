import { accountToken } from './accounts.ts'
import { saidBy } from './roster.ts'
import { doorUrl, type Rpc, rpc } from './rpc.ts'
import type { Command } from './run.ts'

let spaceOf = (input: string) => {
  let fields = new Map(
    input.trimEnd().split(/\r?\n/).map((row) => {
      let at = row.indexOf('=')
      return [row.slice(0, at), row.slice(at + 1)]
    }),
  )
  let path = fields.get('path')?.replace(/^\//, '') ?? ''
  if (
    fields.get('protocol') != 'https' || !/^(?:[a-z0-9-]+)?\.git$/.test(path)
  ) {
    return
  }
  return /^([a-z0-9][a-z0-9-]*)\.yaks\.app$/.exec(fields.get('host') ?? '')?.[1]
}

let grantOf = (text: string) => /^yaks_[A-Za-z0-9_.=-]+$/.test(text)

/** Git receives a space grant through its credential protocol. */
export let gitCredential = async (
  input: string,
  token: () => Promise<string | null>,
  connect: (token: string) => Rpc,
): Promise<string | undefined> => {
  let space = spaceOf(input)
  if (!space) return
  let credential = await token()
  if (!credential) return
  if (!grantOf(credential)) {
    let result = await connect(credential)('tools/call', {
      name: 'grant',
      arguments: { space, hours: 1 / 12 },
    })
    if (result.isError) return
    credential = /^yak login (\S+)/.exec(saidBy(result).text)?.[1] ?? ''
  }
  if (grantOf(credential)) return `username=yak\npassword=${credential}\n`
}

export let gitCredentialCommand: Command = {
  name: 'git_credential',
  noun: 'git',
  verb: 'credential',
  description: 'Supply a yaks.app credential to Git',
  positional: ['operation'],
  inputSchema: {
    type: 'object',
    properties: {
      operation: { type: 'string', enum: ['get', 'store', 'erase'] },
    },
    required: ['operation'],
  },
  run: async ({ operation }, ctx) => {
    let input = await ctx.reads.stdin()
    if (operation != 'get' || !spaceOf(input)) return 0
    // Use the selected account. The shared box's admin forwarder is a
    // transport for platform administration, not this person's Git login.
    let credential = await gitCredential(
      input,
      () =>
        accountToken('yaks.app', ctx.state, { config: ctx.config, as: ctx.as }),
      (token) => rpc({ url: doorUrl('yaks.app'), token }),
    ).catch(() => undefined)
    if (credential) ctx.out(credential)
    else {ctx.note(
        'yak: no Git credential available. Sign in with yak auth yaks.app.',
      )}
    return 0
  },
}
