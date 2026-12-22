// Terminal command declarations. Authorization loads only when one runs.
// `yak secret set <name>` and `yak auth <name> --key` are the same code
// (./auth_command.ts `keep`).
import type { CliCommand } from '@yaks/cli/host'

export let commands: CliCommand[] = [{
  name: 'auth',
  description:
    'List integrations or sign in. Paste the complete return URL into masked terminal input.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', description: 'integration name or title' },
      key: {
        type: 'boolean',
        description: 'paste an agent grant or service key into masked input',
      },
      as: {
        type: 'string',
        description: 'outside account, when signing in without a browser',
      },
    },
  },
  positional: ['name'],
  run: async (args, host, context) =>
    (await import('./auth_command.ts')).auth(args, host, context),
}, {
  name: 'secret_set',
  noun: 'secret',
  verb: 'set',
  description:
    "Keep a key in this box's vault under a name. The value is pasted at a hidden prompt or piped in, never typed on the command line.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'value'],
    properties: {
      name: { type: 'string', description: 'the name the key is kept under' },
      value: { type: 'string', secret: true, description: 'the key' },
    },
  },
  positional: ['name'],
  run: async (args, host, context) => {
    let { keep } = await import('./auth_command.ts')
    await keep(host, context, String(args.name), context.as, String(args.value))
    context.out(
      `${args.name} is kept in this box's vault. Nothing reads it back.`,
    )
    return 0
  },
}, {
  name: 'secret_list',
  noun: 'secret',
  verb: 'list',
  description:
    "List the names this box's vault keeps a key or a sign-in under. Names only: no value is read back.",
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  run: async (_args, host, context) => {
    let names = await (await import('./auth_command.ts')).kept(host)
    context.out(
      names.length ? names.join('\n') : "Nothing is kept in this box's vault.",
    )
    return 0
  },
}, {
  name: 'secret_remove',
  noun: 'secret',
  verb: 'remove',
  description:
    "Disconnect what this box's vault keeps under a name. The connection goes to the trash, where it can be restored.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: {
      name: { type: 'string', description: 'the name the key is kept under' },
    },
  },
  positional: ['name'],
  run: async (args, host, context) => {
    let { remove } = await import('./auth_command.ts')
    let n = await remove(host, String(args.name), context.as)
    context.out(
      `${args.name} is no longer kept in this box's vault` +
        (n > 1 ? ` (${n} connections).` : '.'),
    )
    return 0
  },
}]
