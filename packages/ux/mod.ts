/**
 * @yaks/ux: UX components, between UI components (@yaks/ui: a look, no
 * behavior) and domain components (meaning: queries, server data). A UX
 * component prescribes behavior and holds no state of its own in memory: it
 * is controlled by a bundle and emits a bundle of the same shape, the way
 * `<input value onChange>` does, and an event bundle only when it has
 * something to say that is not a new value. Its own state is one component
 * named after it, in CamelCase, on an entity of its own in the page's graph
 * (./vocab.json), so its owner can read it and a remount finds it again.
 *
 * - `Edit`, `Edit.Text`, `Edit.Control`: a property's value changed where it
 *   stands, typed over in place, or its control alone (./Edit.ts, ./Text.ts).
 * - `Disclosure`: the kit's fold, its summary opening what it holds, and
 *   `DisclosureMark`, a second way to open it; `Loading`, what a lazy one
 *   holds until opened; `disclosureAt`, `isOpen`,
 *   `disclosed`, its page eid and bundles, pure (./Disclosure.ts).
 * - `Answer`: a query's rows, or that it is loading, empty or could not
 *   load, from its `Answered` state (`useAnswered`); `Refused`, a read of
 *   one entity that could not load (./Answer.ts).
 * - `Fields`: controlled inputs and repeat groups (./Fields.ts).
 * - `Submit`: loading, durable drafts and submission lifecycle (./Submit.ts).
 * - `Ux`, `useHost`, `Host`: what a page hands down, once per tree
 *   (./host.ts).
 * - `drag`, `drags`, `dragged`: an entity dragged from one place to
 *   another, whoever drew either (./drag.ts).
 * - `Order`: a list put in order by dragging its rows, taking a dragged
 *   entity between two of them; `orderAt`, `landing`, `landed`, `among`,
 *   `placing`, its page eid, bundles and arithmetic, pure (./Order.ts).
 * - `useEdit`, `Editing`: an `Edit`'s state, read and changed by whoever
 *   owns it (./live.ts).
 * - `at`, `place`, `put`, `changed`, `refused`, `valueOf`: the bundles and
 *   names, pure (./state.ts).
 * - `editorViews`, `views`: the editors as registrations (the `/views`
 *   facet); `TimeVal`, `UrlVal`: faces.
 * - `pickLine`, `useHits`, `label`: a picker's candidates, asked of the
 *   graph.
 * - `canEdit`, `formatProp`, `reading`: what a value is, pure.
 *
 * What binds the DOM is a `-browser` module, at a subpath of its own
 * (`./save`, `./sort`) and never here: a server imports this front door, and
 * the Workers program checks what it reaches with the runtime's globals,
 * which have no DOM.
 *
 * @module
 */

// @ask useDraft "Recover the unsent text for this one editor after I close and reopen its screen."
// @ask useDrafts "Give the form’s editors shared access to saved unsent work across its fields."
// @ask useFollowed "Let a component follow the page’s state for the item being focused as it changes."
// @ask useHost "Read the page’s provided graph and UI services from inside a nested control."
// @ask useOwner "Put editor state in the graph under a stable ID tied to this UI owner."
// @ask Ux "Give all the controls in this page one shared source of graph and draft services."
export {
  type Bundle,
  type Drafts,
  type Float,
  type Front,
  heldDrafts,
  type Host,
  useDraft,
  useDrafts,
  useFollowed,
  useHost,
  useOwner,
  Ux,
} from './host.ts'
// @ask Edit "Let staff edit the title where it stands, with its editing state kept in the page graph."
// @ask TimeVal "Display a time value through the editable-field system rather than printing its raw stored value."
// @ask UrlVal "Show web address values as useful links in the row editor."
export {
  type ControlOwnProps,
  type ControlProps,
  Edit,
  type Editor,
  editorViews,
  type EditProps,
  TimeVal,
  UrlVal,
  views,
} from './Edit.ts'
// @ask Text "Let people edit the saved field through a controlled text input that emits changes in the same format."
export { Text, type TextProps } from './Text.ts'
// @ask Save "Let the name field persist its edits and show whether that save was accepted."
export { Save, type SaveFieldProps, type SaveProps } from './Save.ts'
// @ask Disclosure "Give the shipping section a summary that users can expand, and remember whether it is open in the page state."
// @ask DisclosureMark "Give the sidebar heading a second visual toggle for the same expanded section."
// @ask Loading "Show the kit’s waiting state inside a section whose contents load only after opening it."
export {
  type Disclosed,
  disclosed,
  Disclosure,
  disclosureAt,
  DisclosureMark,
  type DisclosureProps,
  isOpen,
  Loading,
} from './Disclosure.ts'
// @ask Conversation "Let me open and fold past exchanges while keeping the conversation state with the page data."
// @ask Fold "In the conversation, put one answer’s extra details behind an expandable summary."
// @ask Folds "Group the conversation’s expandable sections and keep their open states together."
// @ask useFold "From a custom conversation header, read or toggle the expanded state of one exchange."
export {
  type BoxProps,
  Conversation,
  conversationAt,
  type ConversationProps,
  conversed,
  type Conversing,
  conversingOf,
  Fold,
  Folds,
  type Line,
  shown,
  stopped,
  TAKE,
  useFold,
} from './Conversation.ts'
// @ask useAnswered "Drive the orders panel from the query’s current loading, failure, or result state, and keep it updated."
// @ask useObserved "Draw updates to an existing observed result without starting a new independent query."
// @ask useRows "Watch the active orders and redraw the list when the matching records change."
// @ask useStoreEdit "Tie the in-place customer-name editor to the store so the change actually saves there."
// @ask useWatch "Have a component subscribe to graph changes and clean up when it leaves the page."
export {
  useAnswered,
  useObserved,
  useRows,
  useStoreEdit,
  useWatch,
} from './rows.ts'
// @ask Answer "Use one consistent result view for a query that is waiting, empty, failed, or returning rows."
// @ask Refused "Explain why a selected record couldn’t be read without treating it as an empty list."
export {
  Answer,
  type Answered,
  type AnswerProps,
  Refused,
  type RefusedProps,
} from './Answer.ts'
// @ask Fields "Generate controlled signup inputs from our field descriptions, including repeating guest details."
export { Fields, type FieldSpec, type FieldsProps } from './Fields.ts'
// @ask Submit "Keep what people type in the signup between visits and show the result of sending it."
export {
  type Feedback,
  type Read,
  type Send,
  Submit,
  submitAt,
  submitOf,
  type SubmitProps,
  type SubmitState,
  type SubmitView,
  type Upload,
} from './Submit.ts'
export { SENT } from './sent-frame.ts'
export { type Path, put as putValue, type Values } from './field-values.ts'

export { drag, DRAGGED, dragged, drags } from './drag.ts'
// @ask Order "Let people rearrange the saved list by dragging an item between two others."
export {
  among,
  landed,
  landing,
  Order,
  orderAt,
  type OrderProps,
  placing,
} from './Order.ts'
// @ask useEdit "Let a parent component read and update the in-place editor’s graph-backed state."
export { type Editing, useEdit } from './live.ts'
export {
  at,
  changed,
  place,
  put,
  refused,
  type Row,
  source,
  valueOf,
} from './state.ts'
export { emit, type OnChange, reading } from './emit.ts'
export { canEdit, formatProp, isBody, wellOf } from './read.ts'
// @ask useHits "Fill the entity picker with live matches from the graph as someone types."
export { type Find, pickLine, useHits } from './hits.ts'
export { label } from './suggest.ts'

export {
  defineKit,
  type Kit,
  kitDocs,
  type Piece,
  type Specimen,
} from './kit.ts'

export {
  completion,
  type Controller as CompletionController,
  type FieldProps,
} from './completion.ts'

// @ask Sort "Let users change which way a set of records is sorted by using the heading control."
export {
  Sort,
  sortAt,
  sorted,
  sortOf,
  type SortProps,
  type SortRow,
  sortRows,
  type SortState,
  type SortValue,
} from './Sort.ts'

// @ask useConversation "Read and update the UI state for a conversation from the page’s graph."
export {
  type Chat,
  type ChatInput,
  conversation,
  type ConversationClient,
  type ConversationOptions,
  type ConversationState,
  useConversation,
} from './useConversation.ts'

// @ask Part "Draw a part of a reply in place: a stored entity, a query's rows, or a bundle not stored."
export { Part, partEid } from './Part.ts'

// @ask SignIn "Sign a person in where they are: an address, then the code sent to it."
export {
  SignIn,
  signInAt,
  type SignInDoor,
  signInOf,
  type SignInProps,
  type SignInState,
} from './SignIn.ts'
