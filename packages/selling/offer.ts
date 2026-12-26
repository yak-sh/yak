// Whether a published app is on offer, and the words a refusal gives when it is
// not: the state the app is off the offer by, the calls that clear that state,
// and whose call each one is. The offer listing (workers/yak/directory.ts
// `offering`) and the gallery verbs' refusals both read `offerBlock`, so the
// listing and the words cannot disagree (T-8592).
import type { App, Space } from '@yaks/platform/directory-types'

/** The first reason an app is off the offer, in the order a person clears them. */
export type OfferBlock =
  | 'no-space'
  | 'no-app'
  | 'space-trashed'
  | 'app-trashed'
  | 'unpublished'
  | 'friends'

/** The reason an app is off the offer, or null when it is on offer. */
export let offerBlock = (
  space: Space | null | undefined,
  app: App | null | undefined,
): OfferBlock | null =>
  !space
    ? 'no-space'
    : !app
    ? 'no-app'
    : space.trashed
    ? 'space-trashed'
    : app.trashed
    ? 'app-trashed'
    : !app.published
    ? 'unpublished'
    : app.access == 'friends'
    ? 'friends'
    : null

/** A space by its address, and its apps, trashed ones included. */
export type OfferDirectory = {
  space(slug: string): Promise<Space | null> | Space | null
  apps(space: Space): Promise<App[]>
}

// A call that clears a state: whose call it is, the tool, the arguments its
// words show, and what the call does.
type Step = {
  whose: 'owner' | 'owner or editor' | 'member' | 'anyone'
  tool: string
  args: Record<string, string>
  does: string
}

// What a state says of its app, and the calls that clear it, in order.
type Clearing = { said: string; steps: Step[] }

let step = (
  whose: Step['whose'],
  tool: string,
  args: Record<string, string>,
  does: string,
): Step => ({ whose, tool, args, does })

const LISTED = step('anyone', 'app_published', {}, 'lists every offer')

// Each state, with what it says of `slug/appSlug` and the calls that clear it.
// `app` is the one the directory holds under that name, if any.
const CLEARS: Record<
  OfferBlock,
  (slug: string, appSlug: string, app?: App) => Clearing
> = {
  'no-space': (slug) => ({
    said: `There is no space called ${slug}.`,
    steps: [LISTED],
  }),
  'no-app': (slug, appSlug) => ({
    said: `${slug} has no app called ${appSlug}.`,
    steps: [
      step('member', 'app_list', { space: slug }, `lists the apps of ${slug}`),
    ],
  }),
  'space-trashed': (slug) => ({
    said: `Space ${slug} is in the trash, so nothing in it is on offer. ` +
      'Once it is restored, each app of it is on offer if the rule above ' +
      'holds for that app.',
    steps: [
      step(
        'owner',
        'space_restore',
        { space: slug },
        `restores the space ${slug}`,
      ),
    ],
  }),
  'app-trashed': (slug, appSlug) => {
    let name = `${slug}/${appSlug}`
    return {
      said: `${name} is in the trash. Once it is restored, it is on offer if ` +
        'the rule above holds for it.',
      steps: [
        step(
          'owner or editor',
          'app_restore',
          { space: slug, app: appSlug },
          `restores ${name}`,
        ),
      ],
    }
  },
  unpublished: (slug, appSlug, app) => {
    let name = `${slug}/${appSlug}`
    let at = { space: slug, app: appSlug }
    let publish = step('owner', 'app_publish', at, `publishes ${name}`)
    return app?.version
      ? { said: `${name} is not published.`, steps: [publish] }
      : {
        said: `${name} is not published, and has never been deployed.`,
        steps: [
          step('owner or editor', 'app_deploy', at, `deploys ${name}`),
          publish,
        ],
      }
  },
  friends: (slug, appSlug) => {
    let name = `${slug}/${appSlug}`
    return {
      said: `${name} has friends access, and an app with friends access is ` +
        'never on offer.',
      steps: [
        step(
          'owner',
          'app_set',
          { space: slug, app: appSlug, access: 'public' },
          `sets the access of ${name} to public`,
        ),
      ],
    }
  },
}

const RULE =
  'An app is on offer when it is published, neither it nor its space is in ' +
  'the trash, and its access is not friends.'

// A call as two lines: whose call it is and what it does, then the tool with
// its arguments as JSON, the way sandbox_write's refusal names its graph_query
// (@yaks/serving/space-attachments).
let saying = (s: Step, slug: string): string => {
  let who = {
    owner: `The owner of ${slug}`,
    'owner or editor': `An owner or editor of ${slug}`,
    member: `A member of ${slug}`,
    anyone: 'Anyone',
  }[s.whose]
  return `${who} ${s.does} with this call:\n${s.tool} ${JSON.stringify(s.args)}`
}

/** What a refusal says of `name` (`<space>/<app>`) when its app is not on
 * offer: the rule, the state the app is off the offer by, and each call that
 * clears it, with whose call it is. The first state an app is in is the one
 * named; a second one shows on the next call. */
export let offerRefusal = async (
  dir: OfferDirectory,
  name: string,
): Promise<string> => {
  let parts = name.split('/')
  let [slug, appSlug] = parts
  if (parts.length != 2 || !slug || !appSlug) {
    return `${name} is not on offer. Name an app as <space>/<app>.\n` +
      saying(LISTED, slug)
  }
  let space = await dir.space(slug)
  let named = space
    ? (await dir.apps(space)).filter((a) => a.slug == appSlug)
    : []
  // The live app at the address is the one named, not its trashed twin.
  let app = named.find((a) => !a.trashed) ?? named[0]
  let block = offerBlock(space, app)
  if (!block) {
    return `${name} is on offer now. Call the same gallery verb again.`
  }
  let state = CLEARS[block](slug, appSlug, app)
  return [
    `${name} is not on offer. ${RULE} ${state.said}`,
    ...state.steps.map((s) => saying(s, slug)),
  ].join('\n')
}
