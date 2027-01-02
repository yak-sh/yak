/**
 * @yaks/connections — the outside services a yaks graph can reach, and the
 * links between a space or a person and one.
 *
 * An **integration** is an outside service as data: where a person signs in to
 * it and where its codes are exchanged, for one reached by OAuth, the hosts
 * its credential may be sent to, and how a page shows it. Every one is an
 * `integration` entity in the graph: the built ones ship with this package as
 * seed data, which a host installs at start-up ({@link install}), and a custom
 * one is owned by the space or person that made it.
 *
 * A **connection** is one link through an integration, owned by a space or a
 * person, and is also the secret its credential is kept as
 * ({@link https://jsr.io/@yaks/secrets | @yaks/secrets}): the graph holds a
 * handle, the vault holds the key or the tokens, and code that calls out is
 * handed a sentinel. A `uses` link says which app calls out through which
 * connection.
 *
 * ```ts
 * import { need, connect, resolve } from '@yaks/connections'
 *
 * // an app says what it needs; the space sees it as needed
 * // await g.apply(await need(g.read, { owner: space, app, integration: 'twilio' }))
 * // the person pastes the key; it goes to the vault
 * // await connect({ graph: g, vault }, connection, { key })
 * // the app is handed what it calls out with
 * // await resolve({ graph: g, vault }, app, 'twilio') → { connection, link, sentinel }
 * ```
 *
 * An app may instead ask each person who uses it to connect their own
 * (`each`): each person's connection is theirs, and only they call out
 * through it.
 *
 * The verbs: {@link need}, {@link list} (the two tools), {@link attach} and
 * {@link set} for a space owner through its host, {@link carry} for a copy of
 * an app, {@link lend}, {@link recall} and {@link borrowed} for a connection
 * lent to the copies, {@link using},
 * {@link through},
 * {@link begin} and {@link connect}, {@link disconnect}, {@link resolve},
 * {@link used} and {@link envOf}, {@link credential}, {@link refresh}, and
 * {@link call} for a call out by the one who holds the connection.
 *
 * A person's sources of tools (an MCP server, a connection sent requests
 * through, an app service) are named by address, and an app reaches one only
 * where the person granted it: {@link grant}, {@link granted},
 * {@link grantees},
 * {@link grantsOf}, {@link revoke} and {@link grantable}. A connection's own
 * command is {@link requests} and {@link request}. A host
 * that composes this package
 * composes @yaks/secrets, over its vault, and @yaks/edge beside it; the egress
 * that swaps sentinels is @yaks/egress.
 *
 * @module
 */

export { connectionsDoc } from './vocab.ts'
export {
  ABOUT,
  type About,
  approvalAt,
  type Catalog,
  catalogHeld,
  type CatalogKept,
  catalogued,
  connectable,
  FEATURED,
  type Field,
  fieldsOf,
  type HeldCatalog,
  install,
  installed,
  type Integration,
  KEY,
  keyed,
  known,
  knownAll,
  knownIn,
  type Listed,
  listing,
  loginFields,
  type Marked,
  PUBLISHED,
  type Read,
  returnable,
  seeds,
  serves,
  set,
  type Spend,
  spending,
  spendsAt,
  standIn,
  told,
  type VisitorPolicy,
  visitorPolicy,
  visitorsAllowed,
  waitsAt,
  watched,
  withheldFor,
} from './integrations.ts'
export { type Approval, type Free, unapproved } from './approval.ts'
export { namesOf } from './field.ts'
export {
  ANSWERED,
  CONNECTION,
  INTEGRATION,
  integrationEid,
  LIMITED,
  MINTED,
  MINTING,
  REFUSED,
  USES,
} from './identity.ts'
export {
  among,
  hostsOf,
  type Mint,
  narrows,
  onlyReads,
  outside,
  type Permissions,
  permitted,
  waits,
  type Way,
  WITHHELD,
} from './mint.ts'
export {
  callable,
  callsOf,
  limitCalls,
  reachOf,
  toolsEid,
  unlimitCalls,
  vaultEids,
} from './limits.ts'
export {
  allowMinting,
  type Ask,
  bounded,
  type Minting,
  mintToken,
} from './minting.ts'
export { holds, probeOf, type Standing, standing } from './answers.ts'
export { connectionHistory } from './history.ts'
export { through } from './graph.ts'
export { configuredConnections, configuredSignIns } from './sign-in.ts'
export {
  clientOf,
  type Registered,
  registered,
  registration,
} from './clients.ts'
export {
  type Broker,
  BrokerError,
  brokerKey,
  brokerOf,
  BROKERS,
  exampleLogo,
  type Found,
  type Grant,
  type Listing,
  logoSources,
  nango,
} from './brokers.ts'
export {
  adopted,
  catalogKey,
  catalogue,
  find,
  initialLogo,
  isSvg,
  keyGuide,
  keyHelp,
  kind,
  kinds,
  type Offer,
  offerOf,
  stepless,
} from './catalog.ts'
export {
  accountCredential,
  AccountError,
  accountOf,
  approve,
  attach,
  attachInstallation,
  begin,
  bindingOf,
  borrowed,
  botFrom,
  botOf,
  call,
  carry,
  chatConnections,
  connect,
  credential,
  type Ctx,
  decline,
  disconnect,
  envOf,
  type Given,
  heard,
  keysOf,
  lacking,
  lapsedHold,
  lend,
  list,
  loginCredential,
  type Need,
  need,
  type NewSignIn,
  opens,
  type Owners,
  type Path,
  pick,
  probe,
  recall,
  redeemInstallation,
  refresh,
  resolve,
  type Resolved,
  settle,
  signsInWith,
  toAccount,
  used,
  using,
} from './connections.ts'

export {
  type AuthAction,
  type AuthOptions,
  authorize,
  type AuthReply,
  type AuthTarget,
  type Callback,
} from './authorize.ts'
export { REDIRECT, type SignIns, signins } from './signin.ts'

export { codeFor, codeIn, lettersFor } from './signin-mail.ts'

export {
  addressed,
  grant,
  type Grantable,
  grantable,
  granted,
  grantedTo,
  grantees,
  grantOf,
  grantsOf,
  type Kind,
  revoke,
  serviceAt,
} from './sources.ts'
export {
  type Answer,
  awaits,
  request,
  requestable,
  requests,
  sendable,
  type SourceCommand,
} from './requests.ts'

export {
  grantService,
  publishService,
  type ServiceAuthority,
  serviceAuthority,
  serviceName,
} from './services.ts'
