## Write rate limits: `pace`

**`pace`** is the minimum interval at which a writer's value is taken. What
happens inside that interval depends on `sync`:

- With `peers`, the writing page still updates every frame. The client sends the
  first write immediately, folds subsequent patches into one, and sends the
  latest patch at the end of the interval. A removal goes immediately and
  cancels a waiting patch. Pace is per entity and component, not one limit for
  the whole page.
- With `server`, the store refuses a changed value written too soon. It does not
  fold writes or promise to send them later. The limit is per entity, component
  and vouched writing browser or client, even for an owner. An unchanged retry
  is not another write. See the refusal and writer identity details in
  <https://yaks.app/docs/components.md>.

Don't put `pace` on `sync: none`: no other page or store receives that value,
and the declaration is refused. A peer pace reduces traffic, not the number of
local simulation steps. It is not an anti-cheat rule or a server-side permission
check.
