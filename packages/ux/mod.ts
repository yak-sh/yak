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
export { Text, type TextProps } from './Text.ts'
export { Save, type SaveFieldProps, type SaveProps } from './Save.ts'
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
export {
  useAnswered,
  useObserved,
  useRows,
  useStoreEdit,
  useWatch,
} from './rows.ts'
export {
  Answer,
  type Answered,
  type AnswerProps,
  Refused,
  type RefusedProps,
} from './Answer.ts'
export { Fields, type FieldSpec, type FieldsProps } from './Fields.ts'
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
export {
  among,
  landed,
  landing,
  Order,
  orderAt,
  type OrderProps,
  placing,
} from './Order.ts'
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

export {
  type Chat,
  type ChatInput,
  conversation,
  type ConversationClient,
  type ConversationOptions,
  type ConversationState,
  useConversation,
} from './useConversation.ts'
