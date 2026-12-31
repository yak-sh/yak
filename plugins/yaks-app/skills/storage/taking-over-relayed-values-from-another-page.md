## Taking over relayed values from another page

Holdfast gives `conductor`, `creep`, `shot` and `firing` the declarations
`sync: peers` and `durable: 5s`, without `save`. These are live wave values, not
stored wave history. If the page moving them leaves, the relay keeps them until
five seconds after their last write. A replacement page can continue from them
and refresh their lifetime. Without a replacement they expire. Holdfast stores
the run and cleared waves separately with the defaults, `sync: server` and
`durable: forever`.

Mossvale's `motion` uses `sync: peers`, `durable: connection` and `pace: 100ms`:
other pages need the current direction and gait, but a returning hero does not
need yesterday's walking animation. Pick the lifetime for the recovery you
intend, rather than making every component permanent.

For controls, rendering, owner election and recovering an order, continue with
<https://yaks.app/docs/games.md>.
