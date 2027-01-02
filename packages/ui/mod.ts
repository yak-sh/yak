/**
 * @yaks/ui: the UI components. Each is a named part with semantic variants
 * (`Block_Element-modifier`), display only: no state, no graph, no outer
 * layout, and the same look wherever it sits. Each is a Preact component, a
 * CSS file and its terminal sheet entries, so it paints in a browser and in
 * @yaks/tui alike.
 *
 * - `el`, `block`: the builders every part is made from (el.ts).
 * - `Dot`, `Id`, `Stamp`, `Time`, `Tabs`, `Menu`, `Tip`, `Field`, `Select`, `At`, `Check`,
 *   `Form`, `Drop`, `Notice`, `More`, `Choices`, `Button`, `IconButton`,
 *   `Chip`, `Match`, `Value`, `Pairs`, `Tile`, `Rows`, `Section`, `Timeline`,
 *   `Turns`, `Passage`, `Body`, `Doc`, `Quote`, `Diff`, `Printed`, `Shares`, `Edit`, `Prop`, `Overlay`, `Layer`, `Dock`, `Reason`, `Setup`, `Sidecar`, `Peek`, `Table`, `Pager`, `Shell`,
 *   `AppShell`, `Panes`, `Head`, `Metrics`, `Spark`, `Notes`,
 *   `Chips`, `Address`, `Icon`, `Glyph`, `Logo`, `Copy`, `Card`, `Report`, `Group`, `Empty`,
 *   `State`, `Loading`, `Sparkline`, `Columns`,
 *   `Composer`, `Index`, `SideNav`, `Contents`, `Catalog`, `Gallery`, `Cards`: the parts (`TabSet`
 *   is `Tabs` holding their panels); `groups`, the parts by
 *   what they are for, and `kit`, all of them (kit.ts).
 * - `Float`, `place`, `placeAt`, `usePlaceAt`, `tips`: what floats above a
 *   browser's page, clear of every clipping container (float.ts), the
 *   browser's form of the popover primitive a UX component (@yaks/ux) is
 *   handed.
 * - `relative`: a moment in words, what a `Stamp` says.
 * - `themes`: every theme by name, `gouache` (the default), `everforest`,
 *   `rosepine`, `linen` and `clover`; `skins`, `paper` (the default),
 *   `ledger`, `pencil` and `clover`; `composition`, the kits in the
 *   defaults; `stylesheet(composition)` dresses a browser (`sheets`, the
 *   same sheet by what each piece dresses), `sheet(composition)` a terminal
 *   and `native(composition)` a native host (kit.ts).
 * - `Guide`: every part in every variant, the guide `./routes` serves at `/ui`
 *   and @yaks/tui paints as `yak ui`; `Specimens`, one part's entry in it;
 *   `Worn`, the entries of the parts a host wears, for a guide of its own.
 *
 * @module
 */

export * from './parts.ts'
export { clover, cloverLight, cloverSkin } from './clover.ts'
export { everforest } from './everforest.ts'
export { gouache } from './gouache.ts'
export { linen, linenLight } from './linen.ts'
export { rosepine } from './rosepine.ts'
export {
  addresses,
  appControlsStylesheet,
  appGuide,
  appGuideParts,
  buttonStylesheet,
  composition,
  gather,
  groups,
  kit,
  kits,
  native,
  parts,
  rendering,
  sheet,
  sheets,
  skins,
  stylesheet,
  themes,
} from './kit.ts'
export { Guide, Specimens, Worn } from './guide.ts'
export type {
  Behaviours,
  Beside,
  Colors,
  Composition,
  Contributions,
  Kit,
  Native,
  Piece,
  Skin,
  Specimen,
  Style,
  Stylesheet,
  Theme,
} from './theme.ts'
export { beside } from './theme.ts'
export { ledger } from './ledger.ts'
export { paper } from './paper.ts'
export { pencil } from './pencil.ts'
