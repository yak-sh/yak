// Operator attachments kept before their graph rows: add their metadata in
// bounded alarm batches. Bytes stay where they are, and a retry finds the
// same entities. This is additive, so old code keeps reading the file lists.
import { spaceOf } from './operator-root.ts'
import { line, sub } from '@yaks/query'
import type { Comp } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { link } from '@yaks/edge'
import type { Space } from '@yaks/platform/directory-types'
import { attachedOf, type File } from './operator-files.ts'
import { attachmentOf, attachmentRows } from '@yaks/blob/attachment'
import type { OperatorStore } from './operator-store.ts'

/** The bucket a space's files are kept in, as the pass reads it. */
export type Bucket = {
  head: (key: string) => Promise<{ size: number } | null>
  list: (
    asked: { prefix: string; cursor?: string; limit: number },
  ) => Promise<{
    objects: { key: string; size: number }[]
    truncated: boolean
    cursor?: string
  }>
}

/** Where a store says every older file has its row. */
export let ATTACHMENTS = 'operator:attachments'
let states = new WeakMap<object, string>()
let marked = (store: OperatorStore): Pick<Meta, 'get' | 'set'> =>
  store.marks ?? {
    get: () => states.get(store.g),
    set: (_, value) => {
      states.set(store.g, value)
    },
  }

type Pass = {
  source?: string
  sessions?: string
  cursor?: string
  blobs?: boolean
  space?: Space
}

let sized = async (objects: Bucket, file: File): Promise<File> => {
  if (file.size != null) return file
  let head = await objects.head(file.key)
  if (!head) throw new Error('Operator attachment is missing: ' + file.name)
  return { ...file, size: head.size }
}

/** One migration batch, at most fifty source rows or bucket objects. Returns
 * whether another alarm has work; the receipt advances only after writes land. */
export let attachmentBackfill = async (
  store: OperatorStore,
  { objects: bucket, at }: {
    objects: Bucket
    at: (space: string) => Promise<Space | null | undefined>
  },
): Promise<boolean> => {
  let marks = marked(store)
  let saved = marks.get(ATTACHMENTS)
  if (saved == 'done') return false
  if (store.waiting?.()) return true
  let pass: Pass = saved ? JSON.parse(saved) : {}
  if (!pass.space) {
    let [source] = await store.g.read('.operator_request.space&.limit=1')
    let eid = (source?.operator_request as Comp | undefined)?.space ??
      await spaceOf(store)
    if (eid) {
      pass.space = await at(String(eid)) ?? undefined
    }
  }
  if (!pass.blobs && pass.sessions == null) {
    let rows = await store.g.read(
      line`( .operator_request|.operator_files|.operator_session )${
        sub(pass.source ? line`&.entity.eid>${pass.source}` : line``)
      }&.order=entity.eid&.limit=50`,
    )
    for (let row of rows) {
      let source = (row.operator_request ?? row.operator_files ??
        row.operator_session ?? {}) as Comp
      if (!pass.space && source.space) {
        pass.space = await at(String(source.space)) ??
          undefined
      }
      // Session lists are accumulated copies; message-owned lists below
      // preserve the name and message of every occurrence instead.
      if (
        row.operator_session && !row.operator_request && !row.operator_files
      ) {
        continue
      }
      // A tool's files are attached beside its call.
      if (row.result) continue
      // A line's words are its own, never a file it came with.
      let files = await Promise.all(
        ((source.files ?? []) as File[]).map((file) => sized(bucket, file)),
      )
      let message = String(source.request ?? row.entity.eid)
      let bundles = attachmentRows(message, files.map(attachedOf))
      if (bundles.length) await store.g.apply(bundles, { trusted: true })
    }
    if (rows.length == 50) pass.source = rows.at(-1)!.entity.eid
    else pass.sessions = ''
    marks.set(ATTACHMENTS, JSON.stringify(pass))
    return true
  }
  if (!pass.blobs) {
    let rows = await store.g.read(
      line`.operator_session${
        sub(pass.sessions ? line`&.entity.eid>${pass.sessions}` : line``)
      }&.order=entity.eid&.limit=50`,
    )
    for (let row of rows) {
      let files = ((row.operator_session as Comp).files ?? []) as File[]
      for (let [i, file] of files.entries()) {
        let sha = file.key.split('/').at(-1)!
        if (
          (await store.g.read(line`.attachment.artifact=${sha}&.limit=1`))
            .length
        ) continue
        // Listed by the conversation alone, it is the conversation's file.
        let eid = attachmentOf(row.entity.eid, i)
        let [bytes, use] = attachmentRows(row.entity.eid, [
          attachedOf(await sized(bucket, file)),
        ])
        let bundles = [bytes, { ...use, entity: { eid } }]
        await store.g.apply(
          [...bundles, link(row.entity.eid, 'contains', eid)],
          { trusted: true },
        )
      }
    }
    if (rows.length == 50) pass.sessions = rows.at(-1)!.entity.eid
    else pass.blobs = true
    marks.set(ATTACHMENTS, JSON.stringify(pass))
    return true
  }
  if (!pass.space) {
    marks.set(ATTACHMENTS, 'done')
    return false
  }
  let prefix = `${pass.space.store}/.operator/`
  let page = await bucket.list({ prefix, cursor: pass.cursor, limit: 50 })
  let objects = page.objects.filter((o) =>
    /^[0-9a-f]{64}$/.test(o.key.slice(prefix.length))
  )
  let ids = objects.map((o) => o.key.slice(prefix.length))
  let known = new Set(
    (await store.g.get(ids)).filter((b) => b.artifact).map((b) => b.entity.eid),
  )
  let bundles = objects.filter((o) => !known.has(o.key.slice(prefix.length)))
    .map((o) => {
      let sha = o.key.slice(prefix.length)
      return {
        entity: { eid: sha },
        artifact: {
          address: sha,
          size: o.size,
          media_type: 'application/octet-stream',
        },
      }
    })
  if (bundles.length) await store.g.apply(bundles, { trusted: true })
  marks.set(
    ATTACHMENTS,
    page.truncated ? JSON.stringify({ ...pass, cursor: page.cursor }) : 'done',
  )
  return page.truncated
}
