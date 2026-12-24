import type { Graph } from '@yaks/graph'
import { attachmentRows } from '@yaks/blob/attachment'
import { attachedOf, type File } from '@yaks/operator/operator-files'
import { holdsResult, keepResult, readResult } from '@yaks/context/kept-result'

/** Result storage is bookkeeping after the kernel has authorized its reader. */
export let resultRequest = async (
  g: Graph,
  path: string,
  args: Record<string, unknown>,
  reader: string,
): Promise<Response | null> => {
  let source = { entity: { eid: String(args.source ?? crypto.randomUUID()) } }
  if (path == 'keep') {
    return Response.json(await keepResult(g, args.value, source, reader))
  }
  // A file a call brought back, attached beside the result that says so: the
  // result is its reader's, which makes the file theirs (operator-owner.ts).
  if (path == 'file') {
    let file = attachedOf(args.file as File)
    let kept = await keepResult(g, { file }, source, reader)
    await g.apply(attachmentRows(kept.id, [file]), { trusted: true })
    return Response.json(kept)
  }
  if (path == 'has') {
    return Response.json(await holdsResult(g, String(args.id), reader))
  }
  if (path == 'read') {
    return Response.json(await readResult(g, String(args.id), reader))
  }
  if (path == 'query') {
    let { queryResult } = await import('@yaks/context/result-query')
    return Response.json(
      await queryResult(g, String(args.id), String(args.query), reader),
    )
  }
  return null
}
