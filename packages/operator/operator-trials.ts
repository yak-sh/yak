/**
 * A space's trials: the rounds @yaks/trial keeps in its Operator's store,
 * given the platform's edges by what the host lends (`TrialHost`).
 *
 * - Who answers a round's calls: the model it names, among the Operator's
 *   providers, charged at its measured cost to the space that set the round's
 *   cap. A person's own machine answers none: a trial is the space's spend.
 * - What a judge sees of a draft of the space's apps: its files' words.
 * - Who hears that a round ran: the person whose conversation capped it.
 * - What whoever brings a round's cases hears before it runs: a published
 *   skill's page shows every measured round's cases and outputs.
 *
 * A pick is @yaks/trial's own (`@yaks/trial/pick`), written as the person's.
 *
 * @module
 */
import type { Objects } from '@yaks/blob'
import type { Handlers } from '@yaks/effects'
import type { Bundle } from '@yaks/graph'
import type { Model, Price } from '@yaks/model'
import { onMachine } from '@yaks/model/machine'
import { refuse } from '@yaks/tools/arguments'
import { running } from '@yaks/trial/effects'
import { type Answering, type Asking, asking, type Ran } from '@yaks/trial/run'
import type { Options } from '@yaks/trial/tools'
import type { Directory } from '@yaks/platform/directory'
import { type Host, url } from '@yaks/platform/host'
import { accounted, type OpenAccount } from '@yaks/platform/model-accounting'
import { waits } from './operator-event.ts'
import { COPY } from '@yaks/platform/page-copy'
import { spaceOf } from './operator-root.ts'
import type { OperatorStore } from './operator-store.ts'
import { workingAt } from './operator-working.ts'
import { skillPageAt, talkPath } from '@yaks/platform/routes'
import { drafting } from '@yaks/platform/written'

type Store = Pick<OperatorStore, 'g' | 'marks'>

/** What the Operator lends a space's trials: its providers, their prices,
 * and the provider and model a round that names none is asked. */
export type Lending = {
  models: Record<string, Model>
  priced: (model: string, from: string) => Promise<Price | undefined>
  provider: string
  name: string
}

/** What a host gives a space's trials. */
export type TrialHost = {
  store: Store
  directory: () => Directory
  /** the ledger a call is charged through */
  account: OpenAccount<Directory>
  /** where the apps' files are kept */
  objects: () => Objects
  /** where the platform answers */
  site: Host
  lent: Lending
  /** a person's conversation in a space, with the row that begins it where it
   * has not begun */
  conversing: (
    space: string,
    person: string,
  ) => Promise<{ session: string; fresh?: Bundle }>
}

let comp = (b: Bundle | undefined, name: string) =>
  (b?.[name] ?? {}) as Record<string, unknown>

/** What whoever brings a round's cases hears before it runs: once a member
 * picks in it, its cases and outputs are on the page of the skill it
 * develops, now where the skill is published, or once it is. */
export let publicity = async (
  dir: Pick<Directory, 'skillOffered'>,
  site: Host,
  round: Bundle,
): Promise<string> => {
  let skill = String(comp(round, 'round').skill ?? '')
  let at = skill ? await dir.skillOffered({ eid: skill }) : null
  let where = at
    ? `on the skill's public page, ${
      skillPageAt(at.skill.published.name, site)
    }`
    : "on the skill's public page if it is ever published"
  return `Before setting a cap, tell whoever brought these cases: once a member picks in this round, its cases and every output show ${where}, for anyone to read. Leave out anything private.`
}

/** Who answers a round's calls: the model it names (else the Operator's),
 * charged to the space that set its cap (`capped.by`). */
export let answering =
  (account: OpenAccount<Directory>, lent: Lending, round: Bundle): Answering =>
  async (names) => {
    let from = names.provider ?? lent.provider
    let name = names.model ?? lent.name
    let base = onMachine(from) ? undefined : lent.models[from]
    if (!base) {
      throw refuse('arguments', `No ${from} provider answers a trial here.`)
    }
    let price = await lent.priced(name, from)
    if (!price) throw refuse('arguments', `${from} lists no price for ${name}.`)
    let space = String(comp(round, 'capped').by ?? '')
    return {
      model: accounted(
        account,
        (dir) => dir.at(space),
        base,
        () => Promise.resolve(price),
        undefined,
        from,
      ),
      name,
      price,
    }
  }

// Dollars as a person reads them; a run of a few calls may cost under a cent.
let usd = (n: number) => n > 0 && n < 0.01 ? 'under a cent' : `$${n.toFixed(2)}`

/** What the Operator is told once a run is over. */
export let told = (round: Bundle, ran: Ran): string => {
  let title = String(comp(round, 'doc').title ?? 'A trial round')
  let more = [
    ran.failed ? `${ran.failed} said nothing readable` : '',
    ran.left ? `${ran.left} left unasked, stopped by ${ran.stopped}` : '',
  ].filter((s) => s)
  return `The trial round “${title}” ran: ${ran.returned} of its writers and judges came back${
    more.length ? `, ${more.join(', ')}` : ''
  }, for ${usd(ran.spent)}.`
}

/** The most of one file of a draft a judge is shown. */
export let SEEN = 24_000

/** The words of the space's drafts a judge compares, by eid: each draft's
 * front page and its copy as its files hold them. A draft closed, or of
 * another space, is not seen, so nothing of it is asked. */
export let seeing = ({ store, directory, objects }: Pick<
  TrialHost,
  'store' | 'directory' | 'objects'
>) =>
async (eids: string[]): Promise<Map<string, string>> => {
  let dir = directory()
  let space = await spaceOf(store)
  let raw = objects()
  let seen = await Promise.all(eids.map(async (eid) => {
    let named = await dir.draftAt(eid)
    let held = named && await dir.appAt(named.app)
    if (!named || !held || held.app.space != space) return []
    let d = await drafting(raw, dir, held.app, named.draft)
    let file = async (path: string) => {
      if (!(path in d.files)) return ''
      let bytes = await d.view.read(`${d.root}/${path}`)
      let text = bytes ? new TextDecoder().decode(bytes).slice(0, SEEN) : ''
      return text ? `${path}:\n${text}` : ''
    }
    let words = (await Promise.all(['index.html', COPY].map(file)))
      .filter((w) => w).join('\n\n')
    return words ? [[eid, words] as [string, string]] : []
  }))
  return new Map(seen.flat())
}

// Where the space's members tap through a round's pairs.
let tappingAt = async (
  { store, directory, site }: TrialHost,
  round: Bundle,
) => {
  let space = await directory().at(String(await spaceOf(store) ?? ''))
  return space
    ? `${url(site, talkPath('matches', space.slug))}?round=${round.entity.eid}`
    : undefined
}

// A round that ran, as a line that waits in the conversation of whoever
// capped it: the person the session it was capped from works for.
let ended = async (
  { store, conversing }: TrialHost,
  round: Bundle,
  ran: Ran,
) => {
  let via = comp(round, 'capped').via
  let person = via && (await workingAt(store.g, String(via)))?.person
  let space = person && await spaceOf(store)
  if (!space || !person) return
  let { session, fresh } = await conversing(String(space), String(person))
  await store.g.apply([
    ...fresh ? [fresh] : [],
    waits(crypto.randomUUID(), session, String(space), {
      to: String(person),
      words: told(round, ran),
      about: round.entity.eid,
    }),
  ], { trusted: true })
}

/** A space's trials over what `host` lends: the effect that runs a capped
 * round, and what the round's tools are lent. */
export let spaceTrials = (
  host: TrialHost,
): { handlers: Handlers; tools: Options } => {
  let asked = (round: Bundle): Asking => ({
    ...asking(host.store.g, answering(host.account, host.lent, round)),
    see: seeing(host),
  })
  return {
    handlers: running(host.store.g, asked, {
      done: (round, ran) =>
        ran.asked + ran.left ? ended(host, round, ran) : undefined,
    }),
    tools: {
      asking: asked,
      notice: (round) => publicity(host.directory(), host.site, round),
      page: (round) => tappingAt(host, round),
    },
  }
}
