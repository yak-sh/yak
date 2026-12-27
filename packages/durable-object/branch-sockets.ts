/** Adapts hibernatable sockets for the main graph and each branch. */
import type { Hibernation, Wire } from './sockets.ts'

type SocketTags = { getTags?(ws: Wire): string[] }

/** The runtime tag under which a branch's sockets are held. */
export let tagOf = (id: number): `branch:${number}` => `branch:${id}`

/** The attachment survives close; older sockets carry only a runtime tag. */
export let branchOfSocket = (ctx: SocketTags, ws: Wire): number | null => {
  let held = ws.deserializeAttachment() as { branch?: number } | null
  if (typeof held?.branch == 'number') return held.branch
  if (ws.readyState != 1) return null
  let tag = ctx.getTags?.(ws).find((t) => t.startsWith('branch:'))
  return tag ? Number(tag.slice('branch:'.length)) : null
}

/** The runtime interface for one graph's sockets. */
export let socketsOn = (
  ctx: Hibernation & SocketTags,
  id: number | null,
): Hibernation => ({
  storage: ctx.storage,
  waitUntil: (work) => ctx.waitUntil?.(work),
  acceptWebSocket: (ws, tags) => {
    if (id == null) return ctx.acceptWebSocket(ws, tags)
    let held = ws.deserializeAttachment() as object | null
    ws.serializeAttachment({ ...held, branch: id })
    ctx.acceptWebSocket(ws, [...tags ?? [], tagOf(id)])
  },
  getWebSockets: () =>
    id == null
      ? ctx.getWebSockets().filter((ws) => branchOfSocket(ctx, ws) == null)
      : ctx.getWebSockets(tagOf(id)),
})
