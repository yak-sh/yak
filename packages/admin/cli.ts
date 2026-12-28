// The terminal's account selector is an input to admin operations. This
// binding belongs to the CLI facet, independently of any tool's schema.
import type { CliCommand, CliFacet } from '@yaks/cli/host'
import { toolsIn } from '@yaks/vocab/tools'
import { adminDoc } from './vocab.ts'

export let globals: CliFacet['globals'] = Object.fromEntries(
  toolsIn(adminDoc).filter((t) =>
    Object.hasOwn(t.inputSchema?.properties ?? {}, 'as')
  ).map((t) => [
    t.name!,
    ['as'],
  ]),
)

export let commands: CliCommand[] = [{
  noun: 'admin',
  verb: 'film',
  title: 'Film a page at an even 60 frames a second, with its sound',
  description:
    "Film a page of yaks.app, signed in as a test account, to an MP4. The page's clock moves one frame at a time and each frame is drawn before the next, so the film is even however slowly the browser draws; the wait grows with the length and the size. The script is a JSON file saying how to get into the page and what to press (@yaks/browser README, Films). Scout first: it draws one frame a second into a directory.\n\n  yak admin film https://yourname.yaks.app/vale/ --script packages/admin/films/mossvale.json --scout --to .scratch/scout\n  yak admin film https://yourname.yaks.app/vale/ --script packages/admin/films/mossvale.json --size 1080x1920 --seconds 20 --to ~/shared/film/short.mp4",
  positional: ['url'],
  name: 'admin_film',
  globals: ['as'],
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'the page' },
      size: {
        type: 'string',
        description: 'width x height; 1920x1080 unless named',
      },
      seconds: { type: 'number', description: 'the length; 20 unless named' },
      script: { type: 'string', description: 'the JSON file of steps to play' },
      to: {
        type: 'string',
        description: 'the MP4 to write, or the directory a scout writes to',
      },
      scout: {
        type: 'boolean',
        description: 'draw one frame a second, to check the steps',
      },
      machine: {
        type: 'string',
        description:
          'the container with Chromium, as <ssh host>/<container id>; pve/117 unless named',
      },
      as: {
        type: 'string',
        description: 'the test account to play as; checks unless named',
      },
    },
    required: ['url'],
    additionalProperties: false,
  },
  run: async (args, host, context) =>
    (await import('./film.ts')).filming()(args, host, context),
}, {
  noun: 'admin',
  verb: 'throwaway',
  title: 'Run one command as a throwaway test account',
  description:
    "Sign in as a test account, <name>@bot.yak.sh, run one shell command as it, and sign out. Without a name, a fresh probe-<random> address. The sign-in code is read from the letter in this graph. The box's own account never changes; a test account to keep signing in as is `yak auth yaks.app --as <address>`.\n\n  yak admin throwaway 'yak about && yak app_list' --name cookbook",
  positional: ['command'],
  name: 'admin_throwaway',
  inputSchema: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: 'the shell command to run as the account',
      },
      name: { type: 'string', description: 'the local part of the address' },
    },
    required: ['command'],
    additionalProperties: false,
  },
  run: async (args, host, context) =>
    (await import('./throwaway.ts')).throwaway()(args, host, context),
}, {
  noun: 'admin',
  verb: 'client',
  title: 'Keep an OAuth client',
  description:
    "Keep an OAuth client yaks.app signs in to a service as, sealed in the platform's vault under its name; every integration naming that client signs in as it. The id and the secret are op:// references read only by this terminal command and never printed. An application that also speaks as a bot on a chat platform (Discord's) keeps its bot token with it (--bot), which every chat connection through that client speaks with. A provider sending signed events keeps its signing secret with --signing. A client that signs its own secret (Apple's) keeps its private key, key id and issuer with --key, --kid and --issuer instead of a secret.\n\n  yak admin client apple-signin 'op://Yak Shaving LLC/yaks.app Apple sign-in/services id' --key 'op://Yak Shaving LLC/yaks.app Apple sign-in/private key' --kid 'op://Yak Shaving LLC/yaks.app Apple sign-in/key id' --issuer 'op://Yak Shaving LLC/yaks.app Apple sign-in/team id' --as admin@bot.yak.sh\n  yak admin client google 'op://Yak Shaving LLC/googleapis oauth/client id' 'op://Yak Shaving LLC/googleapis oauth/client secret' --as admin@bot.yak.sh\n  yak admin client discord 'op://Yak Shaving LLC/Discord yaks.app application/application id' 'op://Yak Shaving LLC/Discord yaks.app application/client secret' --bot 'op://Yak Shaving LLC/Discord yaks.app application/bot token' --as admin@bot.yak.sh",
  positional: ['name', 'id', 'secret'],
  name: 'admin_client',
  globals: ['as'],
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: "the client's name, as an integration's `client` names it",
      },
      id: {
        type: 'string',
        description: 'an op:// reference to the client id',
      },
      secret: {
        type: 'string',
        description:
          'an op:// reference to the client secret, for a confidential client',
      },
      bot: {
        type: 'string',
        description:
          "an op:// reference to the token of the bot the client's application speaks as on a chat platform",
      },
      signing: {
        type: 'string',
        description: 'an op:// reference to the signing secret for chat events',
      },
      key: {
        type: 'string',
        description:
          'an op:// reference to the private key a client signs its own secret with (PKCS #8, an Apple .p8), kept instead of a secret',
      },
      kid: {
        type: 'string',
        description:
          "an op:// reference to the provider's id for that key (Apple's Key ID)",
      },
      issuer: {
        type: 'string',
        description:
          "an op:// reference to the issuer the signed secret names (Apple's Team ID)",
      },
      as: {
        type: 'string',
        description:
          'a saved yaks.app account, matched by its email address or the part before @. Space permissions come from the selected account’s membership. Defaults to your own email, then the oldest saved account',
      },
    },
    required: [
      'name',
      'id',
    ],
    additionalProperties: false,
  },
  run: async (args, host, context) =>
    (await import('./client.ts')).client()(args, host, context),
}, {
  noun: 'admin',
  verb: 'broker',
  title: 'Keep a broker’s key',
  description:
    "Keep the key yaks.app asks a broker with (@yaks/connections brokers: nango), sealed in the platform's vault; every integration naming that broker signs people in through it. The key is an op:// reference read only by this terminal command and never printed.\n\n  yak admin broker nango 'op://Yak Shaving LLC/nango dev/password' --as admin@bot.yak.sh",
  positional: ['name', 'key'],
  name: 'admin_broker',
  globals: ['as'],
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: "the broker's name, as an integration's `broker` names it",
      },
      key: {
        type: 'string',
        description: "an op:// reference to the broker's key",
      },
      as: {
        type: 'string',
        description:
          'a saved yaks.app account, matched by its email address or the part before @. Space permissions come from the selected account’s membership. Defaults to your own email, then the oldest saved account',
      },
    },
    required: ['name', 'key'],
    additionalProperties: false,
  },
  run: async (args, host, context) =>
    (await import('./client.ts')).broker()(args, host, context),
}, {
  noun: 'admin',
  verb: 'key',
  title: 'Keep the key of a space’s connection',
  description:
    'Save the key for a connection a space asked for, as its Connections page saves a pasted one, binding the apps that use it. As the platform admin this works in any space with no seat in it. The connection is the eid store_connection_list answers; ask for one first with store_connection_need. Each value is an op:// reference read only by this terminal command and never printed.\n\n  yak admin key <connection eid> \'op://Vault/Item/credential\' --as admin@bot.yak.sh\n  yak admin key <connection eid> --fields \'{"client_key":"op://Vault/Item/username","client_secret":"op://Vault/Item/password"}\' --as admin@bot.yak.sh',
  positional: ['connection', 'key'],
  name: 'admin_key',
  globals: ['as'],
  inputSchema: {
    type: 'object',
    properties: {
      connection: {
        type: 'string',
        description: 'the connection’s eid, from store_connection_list',
      },
      key: {
        type: 'string',
        description: 'an op:// reference to the key, for a one-field key',
      },
      fields: {
        type: 'string',
        description:
          'a JSON object of each field’s name to an op:// reference, for a key of several fields',
      },
      as: {
        type: 'string',
        description:
          'a saved yaks.app account, matched by its email address or the part before @. Defaults to your own email, then the oldest saved account',
      },
    },
    required: ['connection'],
    additionalProperties: false,
  },
  run: async (args, host, context) =>
    (await import('./client.ts')).key()(args, host, context),
}]
