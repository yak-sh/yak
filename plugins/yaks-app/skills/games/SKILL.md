---
name: games
description: "Multiplayer Games (yaks.app). Design the whole game first. Build it from the toolkit's game components: a lit 3D scene with a following camera, voxel meshes or a 2D surface, and live rooms for multiplayer. Covers fullscreen play, local and stored game state, guest invites, controls, HUD, rendering, fixed-step timing and retrying lost writes."
---

# Multiplayer Games

A game is a yaks app whose page reads the graph, decides what happens next, and
writes bundles back to the graph. The toolkit computes and draws values; it does
not store your graph, world, economy or save rules. Keep those in the app, so
another page can read the same game state and a different renderer can draw it.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Design the whole game first](design-the-whole-game-first.md)
- [Build from the components](build-from-the-components.md): The page's graph
  and the game loop; Live rooms
- [Working examples](working-examples.md)
- [Fullscreen play](fullscreen-play.md)
- [Inviting friends](inviting-friends.md)
- [Platform dependencies and vocabulary](platform-dependencies-and-vocabulary.md)
- [Game state in the graph](game-state-in-the-graph.md)
- [Game rules with @yaks/game](game-rules-with-yaksgame.md): Owner election with
  ownerOf; Shared clock and fixed-step timing
- [Input controls and the HUD](input-controls-and-the-hud.md)
- [Rendering with @yaks/stage and @yaks/voxel](rendering-with-yaksstage-and-yaksvoxel.md):
  Memory on a phone
- [Recovering lost writes without charging twice](recovering-lost-writes-without-charging-twice.md)
- [Testing with two pages](testing-with-two-pages.md)
