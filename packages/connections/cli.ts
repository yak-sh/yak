// Terminal command declarations. What a command does is imported inside its
// `run`: the CLI's memo of these declarations (@yaks/cli memo.ts) follows every
// other import here, and would hold the whole of what it reaches.
// `yak secret set <name>` and `yak auth <name> --key` are the same code
// (./auth_command.ts `keep`). Given `--app <space/app>`, a `secret` verb keeps
// the key for that app on the host instead, by calling the host's tool of the
// same name.
import type { CliCommand } from '@yaks/cli/host'

let APP = {
  type: 'string',
  description:
    "keep it for this app on the host (<space>/<app>) rather than in this box's vault",
}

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
      mints: {
        type: 'string',
        description:
          'let agents mint narrower credentials from this one, within these bounds, as JSON: {"accounts": ["<id>"], "permissions": ["Workers CI Read"], "longest": "90d"}; hosts, calls, tap and way are optional',
      },
      calls: {
        type: 'string',
        description:
          'the only calls it may be sent on, as a JSON list of METHOD url with a {slot} for each segment that varies: ["GET https://api.cloudflare.com/client/v4/zones/{zone}"]',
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
    "Keep a key in this box's vault, or with --app for an app on the host, under a name. The value is pasted at a hidden prompt or piped in, never typed on the command line.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'value'],
    properties: {
      name: { type: 'string', description: 'the name the key is kept under' },
      value: { type: 'string', secret: true, description: 'the key' },
      app: APP,
    },
  },
  positional: ['name'],
  run: async (args, host, context) => {
    if (args.app) {
      return (await import('./on_host.ts')).onHost(context, 'secret_set', args)
    }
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
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: { app: APP },
  },
  run: async (args, host, context) => {
    if (args.app) {
      return (await import('./on_host.ts')).onHost(context, 'secret_list', args)
    }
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
      app: APP,
    },
  },
  positional: ['name'],
  run: async (args, host, context) => {
    if (args.app) {
      return (await import('./on_host.ts')).onHost(
        context,
        'secret_remove',
        args,
      )
    }
    let { remove } = await import('./auth_command.ts')
    let n = await remove(host, String(args.name), context.as)
    context.out(
      `${args.name} is no longer kept in this box's vault` +
        (n > 1 ? ` (${n} connections).` : '.'),
    )
    return 0
  },
}, {
  name: 'connection_request',
  noun: 'connection',
  verb: 'request',
  description:
    'Send an HTTPS request through a connection this box keeps and print the answer. The key is added on the way, and goes only to the hosts the integration names.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['integration', 'url'],
    properties: {
      integration: { type: 'string', description: 'its name or title' },
      url: { type: 'string', description: 'an https URL on one of its hosts' },
      method: { type: 'string', description: 'GET if omitted' },
      body: { type: 'string', description: 'sent as JSON' },
    },
  },
  positional: ['integration', 'url'],
  run: async (args, host, context) => {
    let { send } = await import('./auth_command.ts')
    let body = args.body == null ? undefined : String(args.body)
    let res = await send(
      host,
      String(args.integration),
      new Request(String(args.url), {
        method: String(args.method ?? 'GET').toUpperCase(),
        headers: body ? { 'content-type': 'application/json' } : {},
        body,
      }),
      context.as,
    )
    context.out(await res.text())
    if (res.ok) return 0
    context.note(`The service answered ${res.status}.`)
    return 1
  },
}]
