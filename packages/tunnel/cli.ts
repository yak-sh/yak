// Terminal commands for linking this machine to a hosted space and giving the
// link the space's connections. They are commands and not graph tools because
// `link` receives a token, which a stored tool call would keep. What each does
// is imported inside `run`, as the CLI's memo of these declarations asks.
import type { CliCommand } from '@yaks/cli/host'

let SPACE = {
  type: 'string',
  description: "the space's slug; the one this machine is linked to if omitted",
}
let NAME = {
  type: 'string',
  description: "the secret the link's token is kept as; YAK_LINK if omitted",
}
let CONNECTION = {
  type: 'string',
  description:
    "the connection, by its integration's name or, where the space has several, its id",
}

type Act = 'link' | 'unlink' | 'show' | 'give' | 'take'

let verb = (
  verb: Act,
  title: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): CliCommand => ({
  name: `machine_${verb}`,
  noun: 'machine',
  verb,
  title,
  description,
  positional: required,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required,
    properties: { ...properties, name: NAME },
  } as CliCommand['inputSchema'],
  run: async (args, host, context) => {
    let { machine } = await import('./machine_link.ts')
    context.out(
      await machine(host, context)[verb](args as Record<string, string>),
    )
    return 0
  },
})

export let commands: CliCommand[] = [
  verb(
    'link',
    'Link this machine to a space',
    "Link this machine to a yaks.app space you own, so it can call out through the space's connections without holding a key. The link's token goes straight into this machine's vault and is never printed. The space needs a tunnel to the machine. Linking again replaces the token, and the earlier one stops working.\n\n  yak machine link ada",
    { space: { ...SPACE, description: "the space's slug" } },
    ['space'],
  ),
  verb(
    'show',
    "Show a space's linked machine",
    'Show whether the space has a linked machine, and each connection it may use with the name it reads it by.',
    { space: SPACE },
  ),
  verb(
    'give',
    'Let the linked machine use a connection',
    "Let the space's linked machine make requests using one of the space's connections.\n\n  yak machine give github",
    {
      connection: CONNECTION,
      space: SPACE,
      binding: {
        type: 'string',
        description:
          "the name the machine reads it by; the integration's own if omitted",
      },
    },
    ['connection'],
  ),
  verb(
    'take',
    'Stop the linked machine using a connection',
    "Stop the space's linked machine making requests using a connection.",
    { connection: CONNECTION, space: SPACE },
    ['connection'],
  ),
  verb(
    'unlink',
    'End the link',
    "End the link of the space's machine, which stops it at its next request. A token this machine holds for the link leaves its vault.",
    { space: SPACE },
  ),
]
