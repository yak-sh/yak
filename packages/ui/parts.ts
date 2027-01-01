// @ask Combobox "Let staff type part of a supplier’s name, then pick a matching suggestion with the keyboard."
export { Combobox, comboboxAttrs, type Suggestion } from './Combobox.ts'
/**
 * @yaks/ui/parts: every part, without the looks. A host that draws parts and
 * serves its look from elsewhere, as a Worker rendering pages to HTML does,
 * and every package of components built on the parts (@yaks/ux), import from
 * here. The package's root is these and the looks. `beside` names a kit's
 * stylesheets lazily (theme.ts `Stylesheet`).
 *
 * @module
 */

// @ask Surround "Wrap the content in the same surrounding layout and appearance as the rest of the page."
export {
  block,
  checked,
  type El,
  el,
  type Part,
  type Props,
  Surround,
} from './el.ts'
export { beside, type Stylesheet } from './theme.ts'
// @ask Surface "Use a themed background treatment around that block instead of setting a raw color."
export { Surface, tagged } from './Surface.ts'
// @ask Dot "Show a tiny colored presence indicator beside each staff member’s name."
export { Dot, shapes, tones } from './Dot.ts'
// @ask Id "Show the technical record identifier in a style that is easy to pick out in a list."
export { Id } from './Id.ts'
// @ask Menu "Put the order’s secondary actions in a list that opens from a trigger."
export { Menu } from './Menu.ts'
// @ask Reveal "Keep the extra details out of the way until I choose to see them."
export { Reveal } from './Reveal.ts'
// @ask Stamp "Show a compact byline with who made the change and when."
export { Stamp } from './Stamp.ts'
// @ask State "Show each task’s current condition consistently beside its title."
export { State } from './State.ts'
export { day, pretty, relative } from './relative.ts'
export { half, halved } from './halved.ts'
// @ask Tabs "Put a horizontal strip of section choices above the settings panel."
// @ask TabSet "Connect the tab headers and their panels so only the selected panel is shown."
export { Tabs, TabSet } from './Tabs.ts'
// @ask Tip "Show a short explanation when someone hovers over or focuses the unfamiliar icon."
export { heard, type Hint, Tip, tipOn, tipped, tipProps } from './Tip.ts'
// @ask Highlight "In the preview, draw attention to the control that the help text is discussing."
export { Highlight } from './Highlight.ts'
// @ask Field "Show the phone number input with a label, a hint and its validation message."
export { drawField, drawNativeInput, Field, type FieldProps } from './Field.ts'
// @ask Search "Give the order list a search box with a clear control and the usual visual treatment."
export { Search } from './Search.ts'
// @ask Select "Let staff choose exactly one pickup time from the options we offer."
export { Select } from './Select.ts'
// @ask At "Show the fixed units beside the amount field without making them part of what people type."
export { At } from './At.ts'
// @ask Check "Let staff tick a clearly labelled option to include discontinued products."
export { Check } from './Check.ts'
// @ask Pills "Show the compact set of available filters as a row of rounded choices."
export { Pills } from './Pills.ts'
// @ask Drop "Make a target where I can drag the spreadsheet to upload it."
export { Drop } from './Drop.ts'
// @ask DropField "Let people paste their API key or drop the key file they downloaded, whichever they have."
export { DropField, type DropFieldProps } from './DropField.ts'
// @ask Form "Arrange the signup inputs with consistent spacing and place the final action below them."
export { drawFormParts, Form } from './Form.ts'
// @ask More "Keep the less common row actions under an ellipsis control."
export { drawMore, More } from './More.ts'
// @ask Notice "Put an inline information panel above the list while the supplier feed is paused."
export { Notice } from './Notice.ts'
// @ask Toast "Briefly show “Copied” in a corner without moving the page layout."
export { Toast } from './Toast.ts'
// @ask ErrorNotice "Show the reason the order couldn’t be saved in a consistent error panel."
export { ErrorNotice, showError } from './ErrorNotice.ts'
// @ask Choices "Present the three delivery options together so I can compare them and pick one."
export { Choices } from './Choices.ts'
// @ask Body "Render the long handbook text in a readable measure with styled headings and lists."
export { Body, bodyClass } from './Body.ts'
// @ask Doc "Show the saved note's title and formatted text together."
export { Doc } from './Doc.ts'
// @ask Button "Give the checkout form a prominent action to place the order."
export { Button, drawButton } from './Button.ts'
// @ask Close "Put a compact dismiss control in the corner of the pop-up."
// @ask IconButton "Make a compact trash-symbol control that still has an accessible label."
export { Close, IconButton } from './IconButton.ts'
// @ask AppShell "Give the admin screens a consistent frame with navigation and a main working area."
export { AppShell } from './AppShell.ts'
// @ask Card "Put each supplier's summary and its actions in a bordered box with a heading."
export { Card, drawTitleBar } from './Card.ts'
export { withContents, withHeading } from './container.ts'
// @ask Plan "Show the subscribed tier’s price and what it includes in one block."
// @ask Plans "Put the subscription tiers next to one another so I can compare them."
export { Plan, Plans } from './Plan.ts'
// @ask Modal "Ask me to confirm before archiving the order in a focused dialog over the page."
export { Modal } from './Modal.ts'
// @ask Catalog "Show the available templates together with short descriptions and links to them."
export { Catalog } from './Catalog.ts'
// @ask Chip "Show the current status in a small colored lozenge beside the order number."
export { Chip, hues } from './Chip.ts'
// @ask Chips "Show all selected tags inline as small labelled tokens."
export { Chips } from './Chips.ts'
// @ask Cards "Arrange our workshop summaries as tiles that wrap as the screen gets narrower."
// @ask Grid "The photos should fill columns evenly across the available width, then wrap."
export { Cards, Cards as Grid } from './Cards.ts'
// @ask Copy "Let me copy the pickup URL with one click and show that it worked."
export { Copy } from './Copy.ts'
// @ask Address "Print the delivery address in its usual multiline postal format."
export { Address } from './Address.ts'
// @ask Icon "Use the shared symbol for downloading an invoice instead of drawing one from scratch."
export { discord, Icon, type IconProps } from './Icon.ts'
// @ask Glyph "Show the small symbolic mark for our workspace beside its name."
export { Glyph, glyphs, type GlyphWord } from './Glyph.ts'
// @ask Logo "Put the service’s official brand mark in the header."
export { Logo, type LogoProps } from './Logo.ts'
// @ask Edit "Give the profile heading an obvious lightweight way to start editing in place."
export { Edit } from './Edit.ts'
// @ask Empty "When no orders match, explain that and give staff something useful to do next."
export { Empty } from './Empty.ts'
// @ask Gallery "Let visitors browse a collection of pictures and open a larger image."
export { Gallery } from './Gallery.ts'
// @ask Group "Arrange these related controls together under one heading."
export { Group } from './Group.ts'
// @ask Head "Give the section a heading row with the title on one side and its actions on the other."
export { Head } from './Head.ts'
// @ask Index "Give this directory a compact table of links to its entries."
export { Index } from './Index.ts'
// @ask Match "Bold just the words that matched when showing excerpts from the handbook."
export { marked, Match } from './Match.ts'
// @ask Notes "Give the record a visually distinct area for short notes and supporting details."
export { Notes } from './Notes.ts'
// @ask Layer "Put an overlay above the page with a backdrop for the controls that belong to it."
export { Layer, layer } from './Layer.ts'
// @ask Dock "Put the working controls in a strip alongside the main area that stays within reach."
export { Dock } from './Dock.ts'
// @ask Sidecar "Keep the selected order’s supporting details beside the main view."
export { Sidecar } from './Sidecar.ts'
// @ask Setup "Show the steps people still need to do before they can use the app."
export { Setup } from './Setup.ts'
// @ask Overlay "Cover the preview with a temporary layer while the owner makes a selection."
export { Overlay } from './Overlay.ts'
// @ask Float "Keep the suggestion panel anchored to the search input, even near the edge of the window."
// @ask usePlaceAt "When the browser resizes or scrolls, recalculate where the anchored flyout should appear."
export {
  Float,
  type FloatProps,
  place,
  placeAt,
  tips,
  usePlaceAt,
} from './float.ts'
// @ask Pager "Let me go to the previous or next set of orders without loading the whole history at once."
export { Pager } from './Pager.ts'
// @ask Panes "Show the order list beside the selected order with a divider between the two areas."
export { Panes } from './Panes.ts'
// @ask Prop "Show one saved field with its label and a display appropriate to its value."
export { Prop } from './Prop.ts'
// @ask Quote "Indent this excerpt and show that it came from someone else’s words."
export { Quote } from './Quote.ts'
// @ask Diff "Show which lines in the proposed instructions were removed and which were added."
export { Diff } from './Diff.ts'
// @ask Report "Render this diagnostic output with headings and its individual lines preserved."
export { Report } from './Report.ts'
// @ask Table "Lay out the orders in aligned columns with accessible headers and sorting cues."
export { type Col, Table, type TableProps } from './Table.ts'
// @ask Pairs "Present the order details as aligned labels and values."
export { Pairs } from './Pairs.ts'
// @ask Reason "Display a short explanation next to the decision without treating it as an error."
export { Reason } from './Reason.ts'
// @ask Passage "Give this excerpt from a longer text its own readable block."
export { Passage } from './Passage.ts'
// @ask Printed "Render the contents of this tool result as structured, readable values instead of raw JSON."
export { Printed } from './Printed.ts'
// @ask Shares "Show who has access and any sharing links together on the record."
export { Shares } from './Shares.ts'
// @ask Rows "Give the orders a compact vertical list with one aligned item per order."
export { drawRows, Rows } from './Rows.ts'
// @ask Section "Give the related account settings a labelled region of their own."
export { Section } from './Section.ts'
// @ask Stack "Arrange the summary, actions, and notes in a vertical layout with even gaps."
export { Stack } from './Stack.ts'
// @ask Shell "Give our tool a common outer frame with room for navigation and its current view."
export { Shell } from './Shell.ts'
// @ask SideNav "Put links to Orders, Suppliers, and Settings down the side of the admin view."
export { SideNav } from './SideNav.ts'
// @ask Contents "Give the long handbook a navigable outline that follows its section headings."
export { Contents, contents, type Entry } from './Contents.ts'
// @ask Tile "Give each library entry a compact visual block with a picture and label."
export { Tile } from './Tile.ts'
// @ask Timeline "Arrange the incident events in order with a visual line connecting them."
export { Timeline } from './Timeline.ts'
// @ask Turns "Group the conversation by each exchange instead of rendering it as one long block."
export { Turns } from './Turns.ts'
// @ask Value "Display each property in a readable format based on what kind of value it holds."
export { Value } from './Value.ts'
// @ask Meter "Show how much of our storage limit is used and indicate when we cross the limit."
export { Meter } from './Meter.ts'
// @ask Keycap "Show the keyboard shortcut the way the key looks on a keyboard."
export { Keycap } from './Keycap.ts'
// @ask Panel "Put the related settings in their own visually separate region, not a pop-up."
export { Panel } from './Panel.ts'
// @ask Recording "Show the saved call with a way to play its audio."
export { Recording } from './Recording.ts'
// @ask Spark "Show a tiny visual trend next to the weekly visitor count."
export { Spark } from './Spark.ts'
export { bars } from './chart-marks.ts'
// @ask Columns "Show orders for each weekday as vertical bars on the report."
// @ask Sparkline "Use a thin line to show the recent order trend inside one cell of the report."
export { Columns, Sparkline } from './Chart.ts'
// @ask Metrics "Give the report a row of key figures with labels and values at a glance."
export { Metrics } from './Metrics.ts'
// @ask Funnel "Draw how many visitors reached each step from arriving to paying as a narrowing funnel."
export { Funnel } from './Funnel.ts'
// @ask Viewport "Keep the lower controls visible as the phone’s keyboard changes the visible height."
export { installViewport, Viewport, type ViewportProps } from './viewport.ts'
// @ask Loading "Show a quiet placeholder while the order history is coming in."
export { Loading } from './Loading.ts'
// @ask Palette "Show a row of available color swatches so I can choose one for the label."
export { Palette } from './Palette.ts'
// @ask Peek "Let me glance at the selected record in a small floating sheet without leaving the list."
export { Peek } from './Peek.ts'
// @ask Save "Show the current state of saving the editor’s changes."
export { Save } from './Save.ts'
// @ask Time "Show the last edit time in a human-friendly format while keeping the exact timestamp available."
export { Time, time, type TimeProps } from './Time.ts'
export { menus } from './menus.ts'
// @ask Identity "Show who made the note, including their display name and picture."
export { Identity } from './Identity.ts'
// @ask Toolbar "Gather the editing controls into one horizontal strip above the document."
export { type Making, Toolbar } from './Toolbar.ts'
// @ask ChannelBadge "Beside each message, indicate whether it arrived by phone, email, or site chat."
// @ask MessageOrigin "Tell staff where each customer message came from when several sources feed the same conversation."
// @ask MessageQuote "Show the excerpt I’m replying to above my answer in the thread."
// @ask RunLabel "Label the assistant’s background work so I can tell which run a step belongs to."
// @ask Running "Show that the assistant is still working before any reply appears."
// @ask StepLabel "In the assistant chat, display what the current action is doing and what it did when finished."
// @ask Transcript "Display the whole assistant conversation with its messages and tool steps in order."
export {
  ChannelBadge,
  type MessageApp,
  MessageOrigin,
  MessageQuote,
  type ReplyTo,
  RunLabel,
  Running,
  StepLabel,
  Transcript,
  transcriptLook,
} from './Transcript.ts'
// @ask Attachments "Put the PDF and photo that came with the message in a group under it."
export { Attachments, wordsPage } from './Attachments.ts'
// @ask Annotated "Show the transcript with a small note attached to the phrase it explains."
export { Annotated } from './Annotated.ts'
// @ask Preview "Show an inline thumbnail of the attachment before I open it at full size."
export { Preview } from './Preview.ts'
// @ask Composer "At the bottom of the support thread, give staff a place to write a reply and attach files."
export { Composer } from './Composer.ts'
// @ask Popover "Open the date controls in a small panel next to the control that opened them."
export { Popover } from './Popover.ts'
// @ask Skip "Let keyboard users go straight to the main content without tabbing through the navigation."
export { Skip } from './Skip.ts'
// @ask Badge "Put a small status label next to orders that still need packing."
export { Badge } from './Badge.ts'
