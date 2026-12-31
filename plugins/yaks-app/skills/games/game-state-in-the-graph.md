## Game state in the graph

Holdfast separates four kinds of component:

| Kind                               | Holdfast components                                                                                               | Declaration                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Authored designs and kept play     | `map_design`, `wave_design`, `enemy_design`, `tower_design`, `run`, `tower`, `raised`, `sold`, `spent`, `cleared` | Defaults: `sync: server`, `durable: forever` |
| Live battle                        | `conductor`, `creep`, `shot`, `firing`                                                                            | `sync: peers`, `durable: 5s`                 |
| Presence and orders                | `defender`, `command`, `reply`                                                                                    | `sync: peers`, `durable: connection`         |
| This page's choices and scheduling | `Build`, `Simulation`, `Presentation`, `Controls`                                                                 | `sync: none`, `durable: connection`          |

A **run** is one shared defense of one map. Its link carries the run entity's id
in `?run=…`. Pages subscribe to that entity and the rows referring to it. The
link selects the run; it grants no permission. Holdfast's access is `open`, so
anyone with the link can build and send waves, and its designs have
`"floor": "editor"`. A visitor may change only rows they wrote, so an upgrade or
a sale is a new row (`raised`, `sold`) beside the tower, whoever built it. See
<https://yaks.app/docs/sharing.md>.

Gold is the map's starting gold plus cleared-wave bounty minus `spent.gold`.
Lives are starting lives minus recorded and current leaks. Don't store a second
balance that can disagree with those rows. A build writes the tower and its
spending receipt together; a sale adds a `sold` row and a negative spend. The
store's atomic batch and compare-and-set guard protect concurrent writes; they
do not protect the animation loop.
