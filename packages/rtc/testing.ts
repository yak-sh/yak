// Cloudflare Realtime's SFU in memory (not part of the published package).

/** A track a session at the stand-in holds. */
export type Track = {
  mid: string
  trackName?: string
  location?: string
  sessionId?: string
  status?: string
}

/** Realtime's SFU API (`/apps/…/sessions/…`): sessions and the tracks each
 * holds, answered with a mid and an empty description, since nothing here
 * carries media. `GET` a session reads its tracks back, which is how a test
 * sees what the door opened and closed. */
export let sfu = () => {
  let calls = new Map<string, Track[]>()
  let fetch = async (req: Request): Promise<Response> => {
    let [, id = '', rest = ''] =
      /^\/apps\/[^/]+\/sessions\/([^/]+)\/?(.*)$/.exec(
        new URL(req.url).pathname,
      ) ?? []
    if (id == 'new') {
      let made = crypto.randomUUID()
      calls.set(made, [])
      return Response.json({ sessionId: made }, { status: 201 })
    }
    let tracks = calls.get(id)
    if (!tracks) {
      return Response.json({ errorCode: 'no session' }, { status: 404 })
    }
    if (req.method == 'GET') return Response.json({ tracks })
    let asked = (await req.json()).tracks as Track[] ?? []
    if (rest == 'tracks/new') {
      let made = asked.map((t, i) => ({
        ...t,
        mid: String(tracks.length + i),
        status: 'active',
      }))
      tracks.push(...made)
      return Response.json({
        tracks: made.map(({ mid, trackName }) => ({ mid, trackName })),
        sessionDescription: { type: 'answer', sdp: '' },
      })
    }
    if (rest == 'tracks/close') {
      for (let t of tracks) {
        if (asked.some((c) => c.mid == t.mid)) t.status = 'inactive'
      }
    }
    return Response.json({})
  }
  return { fetch }
}
