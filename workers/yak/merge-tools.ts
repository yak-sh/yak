// store_merge (D-515): the owner's verb that folds one app's rows and uploads
// into another app of the same space. @yaks/platform/store-merge plans,
// carries and surveys; this hands it both stores through their kernel doors
// and the bucket, and says what came of it.
import type { Bundle, Graph } from '@yaks/graph'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { carry, type Survey, survey } from '@yaks/platform/store-merge'
import { line } from '@yaks/query'
import { refuse, text } from '@yaks/tools/arguments'
import { blobPrefix } from './blob-key.ts'
import { spaceConnections } from './connections.ts'
import { declarationOf } from './declaration.ts'
import { mailbox } from './directory.ts'
import { r2RawObjects } from './lib/objects.ts'
import { inApp, owner, retainedApp, SPACE } from './tool.ts'
import { str } from '@yaks/tools/arguments'
import { type Row, worded } from './tool-words.ts'
import { appVocab } from './vocab.ts'

type Door = Parameters<typeof metaOf>[0]

// How many eids one lookup names: a store is asked by a URL.
let ASKED = 100

// A store as the merge reads and writes it: every row, the dead included
// where it is asked by eid, and writes as they are, unstamped.
let graphOf = (store: Door) => {
  let meta = metaOf(store, KERNEL)
  return {
    read:
      ((query: string) =>
        meta.query(query as never, { trusted: true })) as Graph['read'],
    get: (async (eids: string[]) => {
      let out: Bundle[] = []
      for (let at = 0; at < eids.length; at += ASKED) {
        let ids = eids.slice(at, at + ASKED)
        out.push(
          ...await meta.query(
            line`.entity.eid=${ids}&*&.limit=${ids.length}`,
            { trusted: true, graves: true },
          ),
        )
      }
      return out
    }) as Graph['get'],
    apply:
      ((bundles: Bundle[]) =>
        meta.apply(bundles, {}, { stamp: false })) as Graph['apply'],
  }
}

let SHOWN = 20

let counted = (moves: Record<string, number>) =>
  Object.entries(moves).sort().map(([name, n]) => `${name} ${n}`).join(', ') ||
  'none'

let some = (all: string[]) =>
  all.slice(0, SHOWN).join(', ') +
  (all.length > SHOWN ? `, and ${all.length - SHOWN} more` : '')

let refusals = (s: Survey) =>
  s.refused.length
    ? ` ${s.refused.length} cannot move: ` +
      some(s.refused.map((r) =>
        `${r.eid} (${
          r.why == 'undeclared'
            ? `the target does not declare ${r.words.join(', ')}`
            : r.why == 'differs'
            ? `the target holds other values of ${r.words.join(', ')}`
            : r.why == 'unsent'
            ? 'it is still waiting to be sent'
            : 'the target deleted it'
        })`
      )) + '.'
    : ''

let staying = (s: Survey, from: string) => {
  let said = [
    s.stays.gifts.length &&
    `${s.stays.gifts.length} monthly gift subscription(s) (${
      some(s.stays.gifts)
    })`,
    s.stays.wakes.length &&
    `${s.stays.wakes.length} wake(s) still due (${
      some(s.stays.wakes)
    }), to set again in the target`,
    s.stays.mail && `the mail address ${s.stays.mail}`,
    s.stays.connections.length &&
    `the connections ${s.stays.connections.join(', ')}`,
  ].filter(Boolean)
  return said.length ? ` Still pointed at ${from}: ${said.join('; ')}.` : ''
}

let ROWS: Row[] = [{
  name: 'store_merge',
  role: 'owner',
  // It writes another app's rows into a store that has its own;
  // store_restore is the way back.
  destructive: true,
  idempotent: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      from: str(
        "the app whose rows and uploads move: its slug, or its eid from app_list's trash",
      ),
      into: str('the slug of the app in the same space that receives them'),
      check: {
        type: 'boolean',
        description: 'true answers the plan and writes nothing',
      },
    },
    required: ['from', 'into'],
  },
  run: async (ctx, args) => {
    let source = owner(
      await retainedApp(ctx, {
        space: args.space,
        app: text(args.from, 'from'),
      }),
    )
    let space = source.space
    let target = owner(
      await inApp(
        ctx,
        { space: space.slug, app: text(args.into, 'into') },
        true,
      ),
    )
    if (target.app.eid == source.app.eid) {
      throw refuse('conflict', 'An app already holds its own rows')
    }
    let env = ctx.env
    let objects = r2RawObjects(env.BLOBS)
    let vocab = appVocab(
      (await declarationOf(env, space, target.app)).vocab,
    )
    let ends = {
      from: graphOf(source.store),
      into: { ...graphOf(target.store), vocab },
      objects,
      prefix: {
        from: blobPrefix(space, source.app),
        into: blobPrefix(space, target.app),
      },
    }
    let outside = {
      mail: mailbox(space, source.app, env),
      connections: await spaceConnections(env, space, source.app),
    }
    let [from, into] = [source.app.slug, target.app.slug]
    let name = `${space.slug}/${from}`
    if (args.check === true) {
      let s = await survey(ends, outside)
      let { missing: _, ...value } = s
      return {
        space,
        value,
        text:
          `Merging ${name} into ${into} would move ${s.missing.length} row(s) (${
            counted(s.moves)
          }), skip ${s.skipped} ${into} already ` +
          `holds, and copy ${s.uploads.absent.length} upload(s), ` +
          `${s.uploads.bytes} bytes.${refusals(s)}${staying(s, from)} ` +
          'Nothing was written.',
      }
    }
    let before = new Date().toISOString()
    let carried = await carry(ends)
    let s = await survey(ends, outside)
    let absent = [
      ...new Set([...s.uploads.absent, ...carried.uploads.missing]),
    ]
    let whole = !s.missing.length && !s.refused.length && !absent.length
    return {
      space,
      value: { carried, verify: { ...s, uploads: { absent } }, before },
      text: `Merged ${name} into ${into}: moved ${counted(carried.moves)}; ` +
        `copied ${carried.uploads.copied} upload(s), ` +
        `${carried.uploads.bytes} bytes. ` +
        (whole
          ? `Verified: ${into} holds every row and upload of ${from} ` +
            `(${
              Object.entries(s.counts).sort().map(([k, n]) =>
                `${k} ${n.into}/${n.from}`
              ).join(', ') || 'no rows'
            }). ${from} is untouched; app_delete retires it when you choose.`
          : `Not everything is in ${into}.` +
            (s.missing.length
              ? ` ${s.missing.length} row(s) still missing: ${
                some(s.missing.map((m) => m.eid))
              }.`
              : '') +
            refusals(s) +
            (absent.length
              ? ` ${absent.length} upload(s) have no bytes in ${into}: ${
                some(absent)
              }.`
              : '') +
            ` Keep ${from} until these are settled.`) +
        staying(s, from) +
        ` To undo: store_restore(app: '${into}', at: '${before}').`,
    }
  },
}]

export let mergeTools = ROWS.map(worded)
