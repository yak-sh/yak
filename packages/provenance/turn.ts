// Properties a model's turn fills. A property declaring `turn` names what to
// copy off the transcript the turn ran in, so a reader can tell which of the
// app's own voices wrote a row, without reading the transcript. The host that
// runs the turn says so on the write (`$actor.turn`, @yaks/graph); no client
// can.

import { type Bundle, type Comp, hook, type Plugin } from '@yaks/graph'
import { writers } from '@yaks/graph/provenance'
import type { Keywords, Vocab } from '@yaks/vocab'
import { after } from '@yaks/fp'

/** The keyword a property declares: `"turn": "talk.villager"` on a property
 * that is also `"stamped": true`. */
export let turnKeywords: Keywords = {
  uri: 'https://yak.sh/vocab/turn',
  prop: ['turn'],
  doc: {
    $defs: {
      turn: {
        type: 'string',
        description:
          'A component.property of the transcript a model\'s turn ran in, which the store copies here when that turn writes the component. Any other write of the component clears it. The property is also "stamped": true.',
      },
    },
  },
}

type Filled = {
  comp: string
  prop: string
  from: [comp: string, prop: string]
}

let declared = (vocab: Vocab) =>
  vocab.all.flatMap((comp) =>
    vocab.props(comp).flatMap((prop) => {
      let p = vocab.prop(comp, prop)!
      let said = p.keywords.turn
      return said === undefined ? [] : [{ comp, prop, p, said: String(said) }]
    })
  )

/** Every `turn` declaration no store could fill, as sentences. */
export let unturned = (vocab: Vocab): string[] =>
  declared(vocab).flatMap(({ comp, prop, p, said }) => {
    let [from, of, ...more] = said.split('.')
    return [
      ...p.stamped ? [] : [
        `${comp}.${prop} declares turn, which a client could write — declare ` +
        'it "stamped": true too',
      ],
      ...of && !more.length && vocab.prop(from, of) ? [] : [
        `${comp}.${prop}.turn names ${said}, which is no component.property`,
      ],
    ]
  })

/**
 * Fill each `turn` property as the component is written: from the transcript
 * named by the writer's `$actor.turn`, and empty on any other write, so a row
 * a page wrote or changed never carries it. Trusted writes keep what they
 * carry.
 *
 * ```ts
 * import { provenanceDoc } from '@yaks/provenance'
 * import { turnKeywords, turns } from '@yaks/provenance/turn'
 * import { graph, signed } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal } from '@yaks/testing'
 *
 * let vocab = loadVocab([provenanceDoc, {
 *   $defs: {
 *     talk: {
 *       component: true,
 *       type: 'object',
 *       properties: { villager: { type: 'string' } },
 *     },
 *     deal: {
 *       component: true,
 *       type: 'object',
 *       properties: {
 *         give: { type: 'string' },
 *         from: { type: 'string', stamped: true, turn: 'talk.villager' },
 *       },
 *     },
 *   },
 * }], [turnKeywords])
 * let g = graph({ vocab, storage: ram(vocab), plugins: turns(vocab) })
 * let [talk, deal] = [
 *   '00000000-0000-4000-8000-000000000001',
 *   '00000000-0000-4000-8000-000000000002',
 * ]
 * let from = async () => (await g.get([deal]))[0].deal
 * await g.apply([{ entity: { eid: talk }, talk: { villager: 'wren' } }])
 * let write = [{ entity: { eid: deal }, deal: { give: '1 tonic' } }]
 * await g.apply(signed(write, { via: talk, turn: talk }))
 * equal(await from(), { give: '1 tonic', from: 'wren' })
 * await g.apply(signed([{ entity: { eid: deal }, deal: { give: '9' } }], {
 *   via: talk,
 * }))
 * equal(await from(), { give: '9' })
 * ```
 */
export let turns = (vocab: Vocab): Plugin[] => {
  let errors = unturned(vocab)
  if (errors.length) throw new Error(errors.join('; '))
  let filled: Filled[] = declared(vocab).map(({ comp, prop, said }) => ({
    comp,
    prop,
    from: said.split('.') as [string, string],
  }))
  if (!filled.length) return []
  let comps = [...new Set(filled.flatMap((f) => [f.comp, f.from[0]]))]
  return [{
    name: '@yaks/provenance/turn',
    admission: () => true,
    hooks: {
      precondition: hook(
        filled.map((f) => f.comp),
        (rows, tx, _error, context) => {
          if (context?.trusted) return rows
          let writer = writers(rows)
          let ids = rows.flatMap((b) => [
            b.entity.eid,
            writer(b.entity.eid).turn ?? b.entity.eid,
          ])
          return after(tx.get([...new Set(ids)], comps), (held) => {
            // Only what the store already holds of the transcript counts, so
            // no write names its own.
            let found = new Map(held.map((b) => [b.entity.eid, b]))
            return rows.map((b): Bundle => {
              let turn = writer(b.entity.eid).turn
              return filled.reduce((b, { comp, prop, from }) => {
                if (!b[comp]) return b
                let value = turn
                  ? (found.get(turn)?.[from[0]] as Comp)?.[from[1]] ?? null
                  : null
                let was = (found.get(b.entity.eid)?.[comp] as Comp)?.[prop]
                return value == null && was == null
                  ? b
                  : { ...b, [comp]: { ...b[comp] as Comp, [prop]: value } }
              }, b)
            })
          })
        },
      ),
    },
  }]
}
