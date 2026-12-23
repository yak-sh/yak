// Deliver retained media for one original ask without regenerating it.
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { billed, ModelError, type Price } from '@yaks/model'
import { whoseOf } from './app-whose.ts'
import { countedMedia } from './model-accounting.ts'
import type { AppModels } from './model-effects.ts'

// The transcript an ask was asked in.
let sessionOf = (ask: Bundle) => {
  let session = (ask.entry as Comp | undefined)?.session
  return typeof session == 'string' ? session : undefined
}

// A call with nothing to recover: no ask of that eid in this app, or an ask
// whose generation left no private receipt (it never reached the provider, or
// the provider never answered), is not found; a receipt that holds only part
// of the media is a conflict until its generation completes. The caller named
// the call and nothing of ours failed, so neither is reported.
let NOTHING: Record<string, number> = {
  media_missing: 404,
  media_incomplete: 409,
}

/** How the store's `/recover` door answers a call it has nothing to recover
 * for: the status, code and message, or nothing for a failure that is ours. */
export let unrecoverable = (e: unknown): [number, string, string] | null =>
  e instanceof ModelError && Object.hasOwn(NOTHING, e.code)
    ? [NOTHING[e.code], e.code, e.message]
    : null

/** Recover or account media on its original ask, without generation.
 * An attached recording needs no private receipt or additional download. */
export let recovering = async (
  at: AppModels | undefined,
  call: string,
): Promise<Bundle[]> => {
  let [ask] = at ? await at.graph.get([call]) : []
  let ledger = at?.ledger()
  if (!at || !ask?.ask || !ask.entry || !ledger) {
    throw new ModelError('media_missing', 'No original media ask in this app')
  }
  let found = await at.place()
  if (!found) throw new ModelError('unbound', 'No account bound to this call')
  let outputs = await at.graph.read(line`.output.source=${call}&.attachment&*`)
  let cost = ask.cost as { dollars?: number; reported?: boolean } | undefined
  if (outputs.length && cost?.dollars != null) {
    let using = (ask.using as Comp | undefined)?.provider
    let [provider] = typeof using == 'string' ? await at.graph.get([using]) : []
    let source = (provider?.provider as Comp | undefined)?.name
    if (!source && at.receipts.available) {
      source = (await at.receipts.get()?.read(call))?.provider
    }
    await countedMedia(
      ledger,
      found.space,
      call,
      cost.dollars,
      cost.reported ?? true,
      {
        ...typeof source == 'string' ? { source } : {},
        person: (await whoseOf(at, sessionOf(ask))).person,
      },
    )
    return outputs
  }
  let receipts = at.receipts.get()
  let receipt = await receipts?.read(call)
  // A receipt that names no provider is from before receipts named one, when
  // only the first could make media.
  let provider = receipt?.provider ?? at.first()
  await at.refresh()
  let model = at.providers()[provider]
  if (!model?.recover) {
    throw new ModelError(
      'media_provider',
      'No delivery adapter for ' + provider,
    )
  }
  let reply = await model.recover!(call)
  let to = (ask.ask as Comp).to
  let [modelRow] = typeof to == 'string' ? await at.graph.get([to]) : []
  let charge = billed(reply, modelRow?.price as Price | undefined)
  if (!charge) {
    throw new ModelError('media_cost', 'No recording cost')
  }
  await countedMedia(
    ledger,
    found.space,
    call,
    charge.dollars,
    charge.reported,
    { source: provider, person: (await whoseOf(at, sessionOf(ask))).person },
  )
  let session = (ask.entry as Comp).session
  let patches: Bundle[] = [{
    entity: ask.entity,
    cost: charge,
    attempt: { by: null },
    interrupted: null,
    failed: null,
  }]
  for (let artifact of reply.artifacts ?? []) {
    let eid = artifact.address
    patches.push({
      entity: { eid },
      artifact: {
        address: eid,
        media_type: artifact.media_type,
        size: artifact.size,
      },
    }, {
      entity: {
        eid: derivedEid('generated-media-output|' + call + '|' + artifact.call),
      },
      $was: { attachment: { artifact: null } },
      entry: { session },
      attachment: { artifact: eid, call: artifact.call },
      output: { source: call },
      content: { body: 'Recovered generated media: ' + eid },
    })
  }
  return at.graph.apply(patches, { trusted: true })
}
