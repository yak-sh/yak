// The tools over integrations themselves: searching the directory, describing or
// listing a custom one, publishing an app as a service, and connecting to one.
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { line } from '@yaks/query'
import { refuse, text } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { keyed } from './answers.ts'
import { fieldsOf } from './field.ts'
import { loginFields } from './form.ts'
import { integrationEid } from './identity.ts'
import { ABOUT, known, PUBLISHED, type Read, set } from './integrations.ts'
import { type Found, type Reach, saying } from './reach.ts'
import { publishService } from './services.ts'

/** A browser sign-in an owner enrolls on their integration, read as the
 * hosted browser follows it (@yaks/browser `siteOf`): every host it sends the
 * credential to among the integration's, which keeps a username and a password. An empty
 * one clears it. */
let enrolling = async (read: Read, name: string, given: unknown) => {
  if (
    given && typeof given == 'object' && !Array.isArray(given) &&
    !Object.keys(given).length
  ) return null
  let { credentialHosts, siteOf, SiteRefused } = await import(
    '@yaks/browser/site'
  )
  let site
  try {
    site = siteOf(given)
  } catch (e) {
    if (e instanceof SiteRefused) {
      throw refuse('arguments', `browser: ${e.message}`)
    }
    throw e
  }
  let i = await known(read, name)
  let outside = credentialHosts(site).filter((host) => !i?.hosts.includes(host))
  if (outside.length) {
    throw refuse(
      'arguments',
      `browser: ${outside.join(', ')} ${
        outside.length == 1 ? 'is' : 'are'
      } not among ${name}'s hosts (${
        i?.hosts.join(', ') || 'none'
      }), where its credential may go`,
    )
  }
  if (!i || !loginFields(fieldsOf(i))) {
    throw refuse(
      'arguments',
      refusalWords(
        `browser: ${name} keeps no username and password. Ask for a `,
        'connection with fields username and password with ',
        commandRef('store_connection_need'),
        ' before enrolling its sign-in',
      ),
    )
  }
  return site as Record<string, unknown>
}

// One entry found, with how to get its key and how to add it.
let entry = (i: Found) =>
  [
    `${i.title || i.name} (integration: '${i.name}')${
      i.tagline ? `: ${i.tagline}` : ''
    }`,
    `  ${i.standing.join('; ')}`,
    i.description ? `  service: ${i.description}` : '',
    i.details ? `  integration: ${i.details}` : '',
    i.site ? `  site: ${i.site}` : '',
    i.docs ? `  docs: ${i.docs}` : '',
    i.api?.docs ? `  API reference: ${i.api.docs}` : '',
    i.categories?.length ? `  categories: ${i.categories.join(', ')}` : '',
    i.connects ? `  connects: ${i.connects}` : '',
    i.broker ? `  through: ${i.broker.name}` : '',
    i.unchecked ? '  unchecked: this catalog entry has not been verified' : '',
    i.service
      ? `  app: ${i.service.app}; selected operations only, no store membership`
      : i.mcp && !keyed(i)
      ? `  used through its MCP server at ${i.mcp}, the one place its sign-in is sent`
      : `  its key is only ever sent to ${i.hosts.join(', ') || 'no host'}`,
    i.service
      ? '  connect selected operations; purchases require checkout or explicit purchase authority'
      : keyed(i)
      ? i.instructions
        ? `  how to get the key:\n${
          i.instructions.split('\n').map((l) => `    ${l}`).join('\n')
        }`
        : '  connected with a key the person pastes'
      : `  connected by signing in to ${i.title || i.name}`,
    i.mcp && !keyed(i)
      ? `  add it: mcp_connect(url: '${i.mcp}') in a space of theirs, or ${i.add}`
      : `  add it: store_connection_need(app, integration: '${i.name}', why) ` +
        `in a space of theirs, or ${i.add}`,
  ].filter(Boolean).join('\n')

/** What `integration_list` answers for the entries `words` found, with the
 * address of the whole directory. */
export let listingText = (all: Found[], words: string, page: string): string =>
  all.length
    ? all.map(entry).join('\n\n') + `\n\nThe whole directory is at ${page}.`
    : words
    ? `No integration in the directory matches "${words}". A service nobody ` +
      'listed is still usable: store_connection_need with its name and the ' +
      'hosts its key may be sent to makes one.'
    : 'Nothing is listed in the integration directory yet.'

/** The implementations of the `integration_*` tools and `service_connect`
 * ./space.vocab.json declares. */
export let integrationRuns = (reach: Reach): Runs => ({
  service_connect: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args)
    if (!at.who.person) throw refuse('access', 'Sign in to connect a service')
    let service = text(args.service, 'service')
    if (!Array.isArray(args.operations)) {
      throw refuse('arguments', 'Give selected operations as a list')
    }
    let operations = args.operations as string[]
    let value = await at.connectService(service, operations)
    return saying(
      `${
        operations.length ? 'Connected' : 'Revoked'
      } service for this person in ${
        at.app.title || at.app.slug
      }. Purchases still require checkout or explicit purchase authority.`,
      value,
    )
  },

  integration_publish: async (call) => {
    let args = argsOf(call)
    let at = await reach.app(args)
    let { space, app, who, acting: { graph } } = at
    if (who.role != 'owner') {
      throw refuse('access', 'Only an owner publishes a service')
    }
    if (args.listed === true && !reach.connections.approved) {
      throw refuse(
        'approval',
        "Listing a service publicly waits for its owner's yes: ask the " +
          "space's Operator, which asks them to approve it.",
      )
    }
    if (args.listed && !await at.offersService()) {
      throw refuse(
        'arguments',
        'Mark a declared command with service: {pricing: "its terms"} before publishing',
      )
    }
    await graph.apply(
      await publishService(graph.read, {
        app: app.eid,
        owner: space.eid,
        title: args.title == null ? app.title || app.slug : String(args.title),
        ...args.tagline == null ? {} : { tagline: String(args.tagline) },
        ...args.description == null
          ? {}
          : { description: String(args.description) },
        listed: args.listed === true,
      }),
    )
    return saying(
      `${app.title || app.slug}: service ${
        args.listed ? 'listed' : 'withdrawn'
      }`,
    )
  },

  integration_set: async (call) => {
    let args = argsOf(call)
    let { space, who, acting: { graph } } = await reach.space(args, true)
    if (who.role != 'owner') {
      throw refuse(
        'access',
        `only an owner of ${space.slug} changes what its integrations say`,
      )
    }
    if (args.listed === true && !reach.connections.approved) {
      throw refuse(
        'approval',
        "Listing an integration publicly waits for its owner's yes: ask the " +
          "space's Operator, which asks them to approve it.",
      )
    }
    let { icons, page } = reach.integrations
    let name = text(args.integration, 'integration')
    let about = Object.fromEntries(
      ABOUT.filter((k) => args[k] != null).map((k) => [k, String(args[k])]),
    )
    let earlier = args.site != null ? await known(graph.read, name) : undefined
    let image = args.image == null
      ? undefined
      : await icons.supplied(name, space.eid, String(args.image))
    let browser = args.browser == null
      ? undefined
      : await enrolling(graph.read, name, args.browser)
    let bundles: Bundle[] = await set(graph.read, {
      image,
      ...about,
      owner: space.eid,
      integration: name,
      ...args.listed == null ? {} : { listed: args.listed == true },
      ...browser === undefined ? {} : { browser },
    })
    if (bundles.length) await graph.apply(bundles)
    let i = await known(graph.read, name)
    if (i?.site && i.site != earlier?.site && args.site != null) {
      await icons.discover(i)
    }
    let shown = (await graph.read(
      line`.entity.eid=${integrationEid(name)}&.${PUBLISHED}`,
    )).length > 0
    let said = (['title', 'tagline', 'site'] as const)
      .filter((k) => i?.[k]).map((k) => `${k} ${i![k]}`).join('; ')
    let signsIn = i?.browser
      ? `\n\nThe space's browser signs in at ${
        String(i.browser.origin)
      }: browser_connections lists its connection once its username and ` +
        'password are saved, and browser_start opens it.'
      : ''
    return saying(
      `${name} says: ${said || 'no title, tagline or site'}.${signsIn}${
        i?.instructions
          ? `\n\nHow to get its key:\n\n${i.instructions}`
          : '\n\nIt says nothing yet of how to get its key.'
      }\n\nIts key is only ever sent to ${
        i?.hosts.join(', ') || 'no host'
      }, which no change here moves. Each space's connections page shows ` +
        'the instructions beside a connection needing its key. ' +
        (shown
          ? `It is listed in the integration directory, whose page shows ` +
            `it within half a minute: ${page}#${encodeURIComponent(name)}`
          : 'It is not listed in the integration directory; listed: true ' +
            'lists it.'),
    )
  },

  integration_list: async (call) => {
    let args = argsOf(call)
    let words = args.words == null ? '' : String(args.words)
    let { find, page } = reach.integrations
    let all = await find(words)
    return saying(
      listingText(all, words, page) +
        all.filter((i) => i.commands).map((i) =>
          `\n\n${i.name} operations: ${JSON.stringify(i.commands)}`
        ).join(''),
      undefined,
      // What an owner wrote of their integration, unreviewed, and what a
      // service's space says of it are theirs; the catalog's own entries are
      // the host's words (T-1860).
      all.some((i) => i.owner || i.service),
    )
  },
})
