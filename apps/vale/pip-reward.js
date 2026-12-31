import { derivedEid } from '@yaks/graph/identity'
import { maker } from './chat.ts'
import { QUESTS, questXp } from './quests.ts'
import { entriesOf, killsOf } from './rules.ts'

export const pipQuest = 'pip-slimes'
export const pipGoods = [{ kind: 'coin', n: 20 }, { kind: 'tonic', n: 2 }]

export async function claimPip(request, store) {
  const json = (body, status = 200) => Response.json(body, { status })
  const { player } = await request.json().catch(() => ({})) ?? {}
  if (typeof player !== 'string' || !/^[0-9a-f-]{36}$/i.test(player)) {
    return json({ error: 'Choose a hero first.' }, 400)
  }
  const query = async (q) => {
    const r = await store.fetch('query?q=' + encodeURIComponent(q))
    if (!r.ok) throw new Error('Quest records unavailable')
    const data = await r.json()
    return Array.isArray(data) ? data : data.result
  }
  const person = request.headers.get('x-yak-person')
  const [heroes, identity] = await Promise.all([
    query(`.entity.eid=${JSON.stringify(player)}&.player&?created`),
    person ? null : store.fetch('me').then((r) => r.ok ? r.json() : null),
  ])
  const caller = person ?? identity?.via
  if (!caller || maker(heroes[0]) !== caller) {
    return json({ error: 'Choose your own hero.' }, 403)
  }
  const id = JSON.stringify(player)
  const journal = entriesOf(
    await query(`.journal.player=${id}&.journal.quest=${pipQuest}`),
  )
  if (journal.some((e) => e.step === 'done')) {
    return json({ error: 'Pip’s quest is already complete.' }, 409)
  }
  const q = QUESTS.find((q) => q.id === pipQuest)
  const taken = journal.filter((e) => e.step === 'taken').map((e) => e.at)
  const since = taken.length ? Math.max(...taken) : Infinity
  const [target] = await query(
    `.key.value=${JSON.stringify(q.target)}&.limit=1`,
  )
  if (!target?.key?.of) {
    return json({ error: 'Pip’s quest is unavailable.' }, 503)
  }
  const kills = killsOf(
    await query(
      `.slain.by=${id}&.slain.beast=${JSON.stringify(target.key.of)}`,
    ),
  )
  const falls = new Set(
    kills.filter((k) => k.creature && k.at >= since).map((k) =>
      JSON.stringify([k.creature, k.at])
    ),
  )
  if (falls.size < q.count) {
    return json({ error: 'Pip is still waiting for the five slimes.' }, 409)
  }
  const once = `quest-reward|${player}|${pipQuest}`
  const eid = derivedEid(once)
  const at = Date.now(), xp = questXp(q)
  const rows = [
    {
      entity: { eid },
      journal: { player, quest: pipQuest, step: 'done', at, xp },
      $was: { journal: { step: null } },
    },
    ...pipGoods.flatMap(({ kind, n }) => {
      // Spending a tonic consumes its row; only coins stack in one row.
      const stacks = kind === 'tonic' ? Array.from({ length: n }, () => 1) : [n]
      return stacks.map((n, i) => ({
        entity: { eid: derivedEid(`${once}|${kind}|${i}`) },
        item: { kind, n, owner: player, at },
      }))
    }),
  ]
  const saved = await store.fetch('apply', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': crypto.randomUUID(),
    },
    body: JSON.stringify({ entities: rows }),
  })
  const receipt = await saved.json().catch(() => null)
  if (
    !saved.ok || !receipt || receipt.pending || receipt.refusal ||
    receipt.exception || receipt.errors?.length
  ) {
    const [done] = await query(
      `.entity.eid=${JSON.stringify(eid)}&.journal.step=done`,
    )
    if (done) return json({ error: 'Pip’s quest is already complete.' }, 409)
    return json({ error: 'Pip’s reward has not been confirmed.' }, 503)
  }
  const [completed, items] = await Promise.all([
    query(`.entity.eid=${JSON.stringify(eid)}&.journal`),
    query(`.item.owner=${id}&.item.at=${at}`),
  ])
  if (
    !completed.length ||
    !rows.slice(1).every((row) =>
      items.some((i) =>
        i.entity.eid === row.entity.eid && i.item.n === row.item.n
      )
    )
  ) {
    return json({ error: 'Pip’s reward has not been confirmed.' }, 409)
  }
  return json({ goods: pipGoods, xp })
}
