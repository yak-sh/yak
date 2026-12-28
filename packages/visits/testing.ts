// Meta's Conversions API in memory (not part of the published package).

type Sent = { data: Record<string, unknown>[]; access_token: string }

/** Meta's Conversions API (meta-ads.ts), taking every event it is sent. */
export let conversions = () => {
  let sent: Sent[] = []
  return {
    fetch: async (req: Request): Promise<Response> => {
      sent.push(await req.json())
      return Response.json({ events_received: 1 })
    },
    /** Every event it was sent, each with the token it came with. */
    told: () =>
      structuredClone(sent).flatMap(({ data, access_token }) =>
        data.map((event) => ({ token: access_token, event }))
      ),
  }
}
