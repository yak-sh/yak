// DNS over HTTPS in memory (not part of the published package).
import type { Reply, Type } from './doh.ts'

let NUMBER: Partial<Record<Type, number>> = {
  A: 1,
  AAAA: 28,
  CNAME: 5,
  MX: 15,
  NS: 2,
  SRV: 33,
}

/** The DNS server `doh` asks, answering the records a test says each name has
 * and none for any other. */
export let resolver = () => {
  // A name's records of one type, or null where the lookup fails.
  let held = new Map<string, string[] | null>()
  // How every lookup of a name and of those under it fails.
  let failing = new Map<string, 'servfail' | 'resolver'>()
  let says = (type: Type) => (name: string, ...values: string[]) =>
    void held.set(`${type} ${name}`, values)
  let fetch = (req: Request): Response => {
    let { searchParams } = new URL(req.url)
    let name = searchParams.get('name') ?? ''
    let type = (searchParams.get('type') ?? 'TXT') as Type
    let [, how] =
      [...failing].find(([at]) => name == at || name.endsWith(`.${at}`)) ?? []
    if (how == 'resolver') return new Response(null, { status: 502 })
    let own = how ? null : held.get(`${type} ${name}`)
    // An alias answers for every type its name is asked.
    let alias = own === undefined ? held.get(`CNAME ${name}`) : undefined
    let values = alias ?? own
    let as: Type = alias ? 'CNAME' : type
    let reply: Reply = {
      Status: values === null ? 2 : 0,
      Answer: (values ?? []).map((value) => ({
        name,
        type: NUMBER[as] ?? 16,
        data: as == 'TXT' ? JSON.stringify(value) : value,
      })),
    }
    return Response.json(reply)
  }
  return {
    fetch,
    a: says('A'),
    aaaa: says('AAAA'),
    txt: says('TXT'),
    /** The nameservers of the zone `name`. */
    ns: says('NS'),
    cname: says('CNAME'),
    /** Each written as DNS answers one: `10 mx.example.com.`. */
    mx: says('MX'),
    /** The nameserver lookup of `name` fails, until `ns` answers it again. */
    nsDown: (name: string) => void held.set(`NS ${name}`, null),
    /** Every lookup of `name`, and of a name under it, fails: with SERVFAIL,
     * as from nameservers that do not answer, or as the DNS server's own error
     * (`resolver`). `null` mends it. */
    down: (name: string, how: 'servfail' | 'resolver' | null = 'servfail') => {
      if (how) failing.set(name, how)
      else failing.delete(name)
    },
  }
}
