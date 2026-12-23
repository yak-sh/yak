// A paid photo brief uses the platform's private model route. Only artifact
// identities cross the editor connection; the store reads the originals.
import { type Bundle, derivedEid } from '@yaks/graph'
import type { Item } from '@yaks/model'
import { identifier, type Store } from '@yaks/store'
import type { Calls } from './printbound-story.ts'

export type Reference = { kind: 'reference'; artifact: string; label: string }
export type Image = Extract<Item, { kind: 'image' }>
export type Picture = Image | Reference
export type SourceImages = {
  photos: string[]
  swatch?: string
  sheet?: string
}

let reference = (id: string, label: string): Reference => ({
  kind: 'reference',
  artifact: identifier(id),
  label,
})

export let sources = (
  photo: boolean,
  available: SourceImages,
  stored?: SourceImages,
) => {
  if (!photo) return { photos: [] }
  if (
    (available.photos.length || available.swatch || available.sheet) &&
    (!stored || available.photos.length !== stored.photos.length ||
      !!available.swatch !== !!stored.swatch ||
      !!available.sheet !== !!stored.sheet)
  ) throw Error('The book’s references are unavailable.')
  let photos = (stored?.photos ?? []).map((id, i) =>
    reference(id, 'Photo ' + (i + 1))
  )
  let selected: [Reference, Reference] | undefined
  if (stored?.swatch || stored?.sheet) {
    if (!stored.swatch || !stored.sheet) {
      throw Error('The chosen references are incomplete.')
    }
    selected = [
      reference(stored.swatch, 'Style swatch'),
      reference(stored.sheet, 'Character card'),
    ]
  }
  return { selected, photos }
}

type Answer = {
  content?: { body: string }
  attachment?: { artifact: string }
  session?: { status?: string }
  reasoning?: object
  notice?: object
  refusal?: object
  exception?: object
  cost?: { dollars: number; reported?: boolean }
}
type StorePort = Pick<Store, 'query' | 'guarded'>

let sessionOf = (entry: string) =>
  derivedEid(JSON.stringify(['PrintBound model session', entry]))
let status = async (db: StorePort, session: string) =>
  (await db.query<Answer>(`.entity.eid=${session}&.session`))[0]?.session
    ?.status
let canRetry = (status: string | undefined) =>
  status === 'failed' || status === 'stopped'

// Resume an outstanding generation after a lost reply. A previous terminal
// failure gets a new turn when the editor explicitly reruns the command.
let next = async (db: StorePort, first: string) => {
  let entry = first, session = sessionOf(entry)
  let state = await status(db, session)
  while (canRetry(state)) {
    entry = derivedEid(JSON.stringify(['Retry PrintBound editor', entry]))
    session = sessionOf(entry)
    state = await status(db, session)
  }
  return { entry, session, state }
}

export let editorModel = (
  db: StorePort,
  order: string,
  keep: (image: Image) => Promise<string>,
  image?: (id: string) => Promise<void>,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 1500)),
): Calls<Reference> =>
async ({ model, items, input }) => {
  let prompt = items.find((item) => item.kind === 'user')?.text
  if (!prompt) throw Error('Give the book model a prompt.')
  let instructions = items.find((item) => item.kind === 'instruction')?.text
  let references = await Promise.all(
    items.filter((item) => item.kind === 'reference' || item.kind === 'image')
      .map(async (item) =>
        item.kind === 'reference'
          ? item
          : reference(await keep(item), item.label)
      ),
  )
  let { entry, session, state } = await next(
    db,
    derivedEid(JSON.stringify([
      'PrintBound editor',
      order,
      model,
      instructions,
      input,
      prompt,
      references,
    ])),
  )
  let rows: Bundle[] = references.map(({ artifact, label }, index) => ({
    entity: { eid: derivedEid(JSON.stringify([entry, index])) },
    entry: { session },
    content: { body: label },
    attachment: { artifact, audience: 'model' },
  }))
  if (!state) {
    await db.guarded([
      { entity: { eid: session }, session: {} },
      ...rows,
      {
        entity: { eid: entry },
        entry: { session },
        content: { body: prompt },
        using: { provider: 'openai', model, zdr: true },
        sending: { ...instructions && { instructions }, ...input && { input } },
        $was: { content: { body: null } },
      },
    ]).catch(async (error) => {
      // Another editor can have started the same call after the first read.
      if (!await status(db, session)) throw error
    })
  }

  let noAnswer = () =>
    Error(`The photo model finished without an answer (${entry}).`)
  let end = Date.now() + 10 * 60_000
  while (Date.now() < end) {
    let state = await status(db, session)
    if (state === 'settled') {
      // The runner relates outputs to its ask, inside this one-call session.
      let result = image ? '.attachment.artifact' : '.content.body'
      let answers = await db.query<Answer>(
        `.entry.session=${session}&.output&${result}&*`,
      )
      let answer = answers.find((row) =>
        !(row.reasoning || row.notice || row.refusal || row.exception) &&
        (image || !row.attachment)
      )
      let artifact = answer?.attachment?.artifact
      if (!answer || image && !artifact) throw noAnswer()
      if (image && artifact) await image(artifact)
      let text = answer.content?.body
      // What the platform's runner recorded the call as costing.
      let [paid] = await db.query<Answer>(`.entry.session=${session}&.cost`)
      return {
        id: entry,
        model,
        items: text ? [{ kind: 'assistant', text }] : [],
        ...paid?.cost && {
          cost: paid.cost.dollars,
          costReported: paid.cost.reported ?? false,
        },
      }
    }
    if (canRetry(state)) throw noAnswer()
    await wait()
  }
  throw Error(
    `The photo model is still running (${entry}). Reopen the book to resume.`,
  )
}
