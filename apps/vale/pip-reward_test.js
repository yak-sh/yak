const slime = '71c04e7f-1ab3-8036-a8bc-ab61ae9d3721'
const rows = async (who, q) => (await who.store.query(q)).result
const check = (yes, message) => {
  if (!yes) throw Error(message)
}

test('Pip awards coins, tonics and XP only on the first valid turn-in', async ({ as }) => {
  const player = crypto.randomUUID()
  const owner = await as({ role: 'owner' })
  const another = await as({ role: 'owner' })
  const claim = (who = owner) =>
    who.fetch('/quest/pip', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ player }),
    })
  const put = (...rows) =>
    owner.store.apply(
      rows.map((r) => ({ entity: { eid: crypto.randomUUID() }, ...r })),
    )
  await owner.store.apply([{
    entity: { eid: player },
    player: { name: 'Quest Check' },
  }])
  let r = await claim()
  check(
    r.status === 409,
    'unstarted quest: ' + r.status + ' ' + await r.text() + ' ' +
      JSON.stringify(
        await owner.store.query(`.entity.eid=${player}&.player&*`),
      ),
  )
  await put({
    journal: { player, quest: 'pip-slimes', step: 'taken', at: 500 },
  })
  r = await claim(another)
  check(r.status === 403, 'other player: ' + r.status + ' ' + await r.text())
  const kill = (creature, at) => ({
    slain: { creature, by: player, beast: slime, at, xp: 1 },
  })
  const duplicate = crypto.randomUUID()
  await put(
    kill(crypto.randomUUID(), 100),
    kill(duplicate, 600),
    kill(duplicate, 600),
    ...[601, 602, 603].map((at) => kill(crypto.randomUUID(), at)),
  )
  r = await claim()
  check(
    r.status === 409,
    'four valid kills: ' + r.status + ' ' + await r.text(),
  )
  await put(kill(crypto.randomUUID(), 604))
  const calls = await Promise.all([claim(), claim()])
  const results = await Promise.all(
    calls.map(async (r) => [r.status, await r.json()]),
  )
  const paid = results.filter(([s]) => s === 200)
  check(paid.length === 1, 'one successful claim: ' + JSON.stringify(results))
  const award = paid[0][1]
  check(
    award.xp > 0 &&
      JSON.stringify(award.goods) ===
        JSON.stringify([{ kind: 'coin', n: 20 }, { kind: 'tonic', n: 2 }]),
    'receipt: ' + JSON.stringify(award),
  )
  r = await claim()
  check(r.status === 409, 'replay: ' + r.status + ' ' + await r.text())
  const items = await rows(owner, `.item.owner=${player}`)
  check(
    items.length === 3 &&
      items.some((i) => i.item.kind === 'coin' && i.item.n === 20) &&
      items.filter((i) => i.item.kind === 'tonic' && i.item.n === 1).length ===
        2,
    'inventory: ' + JSON.stringify(items),
  )
  const done = await rows(owner, `.journal.player=${player}&.journal.step=done`)
  check(
    done.length === 1 && done[0].journal.xp === award.xp,
    'journal: ' + JSON.stringify(done),
  )
})

test('An old XP-only completion stays complete without new items', async ({ as }) => {
  const owner = await as({ role: 'owner' })
  const player = crypto.randomUUID()
  await owner.store.apply([{ entity: { eid: player }, player: {} }, {
    entity: { eid: crypto.randomUUID() },
    journal: { player, quest: 'pip-slimes', step: 'done', at: 123, xp: 70 },
  }])
  const r = await owner.fetch('/quest/pip', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ player }),
  })
  check(r.status === 409, 'old completion: ' + r.status + ' ' + await r.text())
  const items = await rows(owner, `.item.owner=${player}`)
  check(items.length === 0, 'old completion received new items')
})
