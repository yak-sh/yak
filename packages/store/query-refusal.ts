// Platform-specific advice for refused queries from app pages and agents.
import type { VocabDoc } from '@yaks/vocab'
import {
  type Clause,
  map,
  parse,
  type Pred,
  selects,
  stringify,
  tokens,
} from '@yaks/query/core'
import type { Correction } from '@yaks/query/corrections'
import { missingComponent, type Vocab } from '@yaks/vocab'
import { REFUSAL_READ } from '@yaks/tracker/refusals'
import {
  commandRef as call,
  type RefusalText,
  refusalWords as words,
} from '@yaks/tools/errors'
import { PLATFORM_STORE } from '@yaks/platform/names'

export let QUERY_GUIDE = '/docs/querying'

let PRIVATE_APPS = '.app.access=private&.fields=app.slug,app.access&.limit=20'

export let DIRECTORY_QUERY =
  'In yak/platform, read app addresses with app.slug and app.space.space.slug. ' +
  'Filter app visibility with .app.access=private. Row visibility is applied automatically. ' +
  `${REFUSAL_READ} Read the schema for yak/platform for directory fields.`

type Advice = {
  message: string
  detail: RefusalText
  code?: string
  corrections?: false
}
let advise = (message: string | RefusalText): Advice => {
  let detail = words(message)
  return { message: detail.text, detail }
}
let accessMode = (line: string) => /(?<![\w.])access\.mode\b/.test(line)

type PropertyAdvice = Correction & {
  message: string
  detail?: RefusalText
  from?: string
}

/** Common paths whose intended property lives in the platform's vocabulary. */
export let queryProperty = (
  vocab: Vocab,
  path: string,
  line: string,
  at?: string,
): PropertyAdvice | undefined => {
  if (at == PLATFORM_STORE && path == 'app.release') {
    return {
      path: ['app', 'version'],
      ...advise(words(
        'The version currently served is app.version and its Git commit is app.commit. For release history, use ',
        call('app_versions', { space: '<space slug>', app: '<app slug>' }),
        ' or query .deploy.app=<app-eid>&.fields=deploy.version,deploy.commit,created.at.',
      )),
    }
  }
  if (at == PLATFORM_STORE && path == 'app.path') {
    return {
      path: ['app', 'slug'],
      ...advise(
        words(
          'The app path on its space host is /<app.slug>/. Use app.space.space.slug ' +
            'for the space slug, or ',
          call('app_list'),
          ' for the served URL.',
        ),
      ),
    }
  }
  if (at == PLATFORM_STORE && path == 'access' && accessMode(line)) {
    return {
      from: 'access.mode',
      path: ['app', 'access'],
      message: 'App visibility is stored in app.access.',
    }
  }
  if (at == PLATFORM_STORE && path == 'person.email') {
    return {
      path: ['email', 'address'],
      alongside: 'person',
      message:
        'A person’s email address is email.address on the same entity as person.',
    }
  }
  if (at == PLATFORM_STORE && path == 'person.name') {
    return {
      path: ['doc', 'title'],
      alongside: 'person',
      message: 'A person’s name is doc.title on the same entity as person.',
    }
  }
  if (at == PLATFORM_STORE && path == 'tool_refusal.code') {
    return {
      path: ['refusal', 'code'],
      alongside: 'tool_refusal',
      message: 'The code is refusal.code on the same entity as tool_refusal.',
    }
  }
  if (
    at == PLATFORM_STORE &&
    (path == 'tool_refusal.call' ||
      path == 'tool.call' && refusalRows(vocab, line))
  ) {
    return {
      path: ['tool_refusal', 'source'],
      message: 'The refused call’s eid is tool_refusal.source.',
    }
  }
  if (at == PLATFORM_STORE && path == 'tool.call') {
    return {
      path: ['call', 'to'],
      message:
        'Recorded invocations are call rows. Use .call.to=<tool-eid> for calls to a tool by eid, ' +
        'or .call.to.tool.name=graph_query by name.',
    }
  }
  if (at == PLATFORM_STORE && path == 'service_connection') {
    let id = eidFilter(line)?.value
    let service = id?.kind == 'scalar'
      ? JSON.stringify(`app-${id.raw}`)
      : 'app-<service-app-eid>'
    return {
      path: ['connection'],
      message:
        'App service grants are connection rows. Read the connection by its eid with .fields=connection. ' +
        'If the eid names the service app, find its grants with ' +
        `.connection.integration=${service}&.fields=connection.scopes. A grant connects the operations its scopes name.`,
    }
  }
  if (
    (path == 'coloring_runtime.binding' || path == 'coloring_service') &&
    vocab.prop('coloring_runtime', 'printer')
  ) {
    return {
      path: ['coloring_runtime', 'printer'],
      message: 'The print service app’s eid is coloring_runtime.printer. ' +
        'For approvals to use that service, query .connection.integration=app-<service-app-eid> in yak/platform.',
    }
  }
  if (
    path == 'draft.app' && at == PLATFORM_STORE &&
    vocab.prop('app_draft', 'app')
  ) {
    return {
      path: ['app_draft', 'app'],
      message:
        'Use .app_draft.app for the app eid on an open file draft, or .app_draft.app.app.slug to filter by slug.',
    }
  }
  if (
    path == 'group' && vocab.comp('face_group') &&
    parse(line).clauses.filter((c) =>
      c.kind == 'pred' || c.kind == 'or' || c.kind == 'and'
    ).every((c) => namesPresence(c, 'group'))
  ) {
    return {
      path: ['face_group'],
      message:
        'Use .face_group to list face groups. On a naming request, face_name_request.group references the group.',
    }
  }
  if (path == 'ref.updated' && vocab.prop('updated', 'at')) {
    return {
      path: ['updated', 'at'],
      alongside: 'ref',
      message:
        'Use .ref&.updated.at for a ref’s update time, or .ref&.updated.by for who updated it.',
    }
  }
  if (path == 'space.title' && at == PLATFORM_STORE) {
    return {
      path: ['doc', 'title'],
      alongside: 'space',
      message:
        'A space’s display title is doc.title on the same entity as space. ' +
        'Use .space&.fields=space.slug,doc.title to read titles and slugs.',
    }
  }
  if (path == 'face.subject' && vocab.prop('identified', 'person')) {
    return {
      path: ['identified', 'person'],
      alongside: 'face',
      message:
        'Use .face&.identified.person to find faces tagged with a person.',
    }
  }
}

let refusalRows = (vocab: Vocab, line: string): boolean => {
  let query = parse(line)
  return selects(vocab, query, 'counted') ||
    selects(vocab, query, 'tool_refusal')
}

let equality = (line: string, path: string) =>
  parse(line).clauses.find((c): c is Pred =>
    c.kind == 'pred' && c.path.join('.') == path && c.op == '=' &&
    !c.not && !c.where
  )

let eidFilter = (line: string) => equality(line, 'entity.eid')

let refusalSession = (line: string): string | undefined => {
  let lookup = eidFilter(line)
  if (lookup) {
    return stringify({ ...lookup, path: ['tool_refusal', 'session'] }) +
      '&.fields=tool_refusal.session,tool_refusal.tool&.limit=20'
  }
}

let appList = (space?: string) => call('app_list', space ? { space } : {})
let operatorRead = () => call('operator_read', { space: '<space slug>' })
let inspectRow = (space = '<space slug>') =>
  call('store_inspect', { space, app: '<app slug>', eid: '<row eid>' })
let trashList = (space?: string) =>
  words(
    appList(space),
    ' lists retained apps and their eids in the Trash section. To restore one, call ',
    call('app_restore', { ...space && { space }, app: '<eid>' }),
    '.',
  )

/** A store's deleted data is separate from the app's own trash. */
let storeTrash = (space?: string): RefusalText =>
  words(
    'An app’s store has no trashed component, and a query reads its live rows only. ' +
      'A deleted row is in the store’s trash. For its state, send ',
    inspectRow(space),
    '. ',
    call('store_restore', {
      app: '<app slug>',
      at: '<moment before the deletion>',
    }),
    ' puts the store back to that moment. ',
    call('graph_restore', { ids: ['<eid>'] }),
    ' restores a deleted entity.',
  )

let trashQuery = '.app .trashed ?doc ?former'

/** How to list app trash from the connector or the platform directory. */
export let TRASH_QUERY: string =
  `${trashList('<space slug>').text} Platform admins can query the directory ` +
  `with '${trashQuery} .in=${PLATFORM_STORE}'. Apps in the trash carry ` +
  'trashed{at, by} alongside app.'

let namesPresence = (c: Clause, name: string): boolean =>
  c.kind == 'pred' && c.path.length == 1 && c.path[0] == name &&
  c.op == '!' && !c.value && !c.not && !c.where

let testsPresence = (line: string, name: string): boolean => {
  let found = false
  map(parse(line), (c) => {
    found ||= namesPresence(c, name)
    return c
  })
  return found
}

let ordersBy = (line: string, name: string): boolean =>
  parse(line).clauses.some((c) =>
    c.kind == 'order' && c.value.replace(/^-/, '') == name
  )

// Whether a query names one of the components a refusal offered for a property
// written alone, so the property is that component's.
let namesOffered = (line: string, message: string, prop: string): boolean => {
  let offered = [...message.matchAll(/\.(\w+)\.(\w+)/g)]
    .filter((m) => m[2] == prop).map((m) => m[1])
  let found = false
  map(parse(line), (c) => {
    found ||= c.kind == 'pred' && offered.includes(c.path[0])
    return c
  })
  return found
}

/** Add platform-specific guidance to an unknown-name refusal. The Operator
 * store and platform directory are outside the app's query scope. */
export let queryRefusal = (
  error: unknown,
  line: string,
  at?: string,
  page = false,
  /** the words of a space's Operator store, for a host that has one */
  operatorWords?: VocabDoc,
): Advice | undefined => {
  if (!(error instanceof Error)) return
  let message = error.message
  let explain = (message: string | RefusalText): Advice => ({
    ...advise(message),
    code: error.name,
  })
  let word = missingComponent(message)
  let space = at?.split('/')[0]
  if (word == '_privacy') {
    let read = '._privacy is internal row visibility metadata. ' +
      'Queries already apply your read permissions. '
    let report = at == PLATFORM_STORE && equality(line, 'counted.report')
    if (report) {
      let retry = `${
        stringify(report)
      }&.fields=tool_refusal,refusal.code,content.body&.limit=20`
      return explain(
        `${read}To read the report’s occurrences, send q: ${
          JSON.stringify(retry)
        }.`,
      )
    }
    return explain(
      read +
        (at == PLATFORM_STORE
          ? `To list private apps in yak/platform, send q: "${PRIVATE_APPS}".`
          : 'To read a row you can see, send q: ".entity.eid=<row-eid>" in its app.'),
    )
  }
  if (
    at == PLATFORM_STORE && /^\.access is a property,/.test(message) &&
    accessMode(line) && !testsPresence(line, 'app')
  ) {
    let space = equality(line, 'space.slug')
    if (space) {
      let app = stringify({
        ...space,
        path: ['app', 'space', 'space', 'slug'],
      })
      let retry = `${app}&.fields=app.slug,app.access&.limit=20`
      return {
        ...explain(
          'Visibility is set on each app. To read app slugs and visibility in that space, ' +
            `send q: ${JSON.stringify(retry)}.`,
        ),
        corrections: false,
      }
    }
  }
  if (
    !page &&
    (word == 'chat' || /^\.chat is a property,/.test(message)) &&
    testsPresence(line, 'chat') && !testsPresence(line, 'integration')
  ) {
    return {
      ...explain(words(
        'Use ',
        operatorRead(),
        ' to list recent Operator conversations. ' +
          'In that space’s Operator, query with self: true and q: ".entry&?content" for conversation entries, ' +
          'or q: ".chat_message&?doc" for messages from connected chat rooms.',
      )),
      corrections: false,
    }
  }
  // What a chat connection hears is kept where it is heard.
  if (
    at == PLATFORM_STORE &&
    /^chat_(account|message|private|room)$/.test(word ?? '')
  ) {
    return explain(
      `.${word} rows are in the store of each app that uses a chat connection, ` +
        `and in the space's Operator store, not in ${PLATFORM_STORE}. ` +
        `For an app, send q: ".${word}" with app: "<space slug>/<app slug>". ` +
        'For the Operator, add self: true in that space’s Operator. Platform ' +
        `admins can use yak admin query <space slug> '.${word}' --operator.`,
    )
  }
  if (at == PLATFORM_STORE && word == 'bug') {
    return explain(words(
      `.bug rows are in yaks.app's trackers, the platform's and each space's, ` +
        `not in ${PLATFORM_STORE}. A platform admin lists the unresolved ones with `,
      call('admin_errors'),
      ', adding resolved for those resolved lately, and reads one with ',
      call('bug_show'),
      '. ',
      call('app_errors', { space: '<space>', app: '<app>' }),
      " lists one app's.",
    ))
  }
  if (at == PLATFORM_STORE && word == 'app_role') {
    return explain(words(
      `.app_role rows are in each app's own store, not in ${PLATFORM_STORE}. `,
      'List an app’s roles with ',
      call('app_roles', { space: '<space>', app: '<app>' }),
      ' (app_roles, the tool that reads them).',
    ))
  }
  if (word == 'expand') {
    let fields = at == PLATFORM_STORE
      ? '.member&.fields=member.space.space.slug'
      : '.doc&.fields=doc.title'
    return explain(
      'Use .fields= to return selected properties, including paths through references. ' +
        `For example, send q: "${fields}". ` +
        'Use * to return every component on each matching row.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    (word == 'name' || /^\.name is a property, not a component/.test(message))
  ) {
    return explain(
      'To find a space by its slug, use .space.slug, for example ' +
        'q: ".space.slug=yak&.in=yak/platform". For display titles, use .doc.title. ' +
        'To sort, use .order=space.slug or .order=doc.title.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bapp\.title\b/.test(message)
  ) {
    return explain(
      'An app’s display title is doc.title on the same entity as app. ' +
        'Use .app&.doc.title~=Recipes to filter, .app&.fields=app.slug,doc.title ' +
        'to return the title and slug, or .app&.order=doc.title to sort.',
    )
  }
  if (at == PLATFORM_STORE && /^\.version is a property,/.test(message)) {
    return explain(
      'Use .app.version for the version currently served, .deploy.version for a release in the app’s history, or .published.version for the version offered to install.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bapp\.live\b/.test(message)
  ) {
    return explain(
      'Use .app.version to read the version currently served. To find apps with a live release, send q: ".app.version>0&!trashed".',
    )
  }
  if (/unknown propert(?:y|ies): [^—]*\beffect\.done\b/.test(message)) {
    return explain(
      'Use .effect.state=done to find completed effects, or effect.state in .fields to read the status.',
    )
  }
  if (/unknown propert(?:y|ies): [^—]*\beffect\.name\b/.test(message)) {
    return explain(
      'An effect run names its effect in effect.handler. Send q: ' +
        '".effect .fields=effect.handler,effect.state,effect.at".',
    )
  }
  if (at == PLATFORM_STORE) {
    if (
      /unknown propert(?:y|ies): [^—]*\bconnection\.status\b/.test(message)
    ) {
      return explain(words(
        'A connection stores no status. The answered mark says its service ' +
          'last took its credential, and the refused mark says it last refused ' +
          'it, with the reason. Send q: ".connection ?answered ?refused ' +
          '.fields=connection.integration,answered.at,refused.at,refused.reason". ' +
          'To read how each one stands, call ',
        call('connection_list', { space: '<space slug>' }),
        '.',
      ))
    }
    if (/unknown propert(?:y|ies): [^—]*\btunnel\.by\b/.test(message)) {
      return explain(
        'A tunnel is attached to its space. To find owners of spaces with tunnels, use ' +
          'q: ".member.role=owner&.member.space.tunnel&.fields=member.person,member.space". ' +
          'To read the tunnel identifier, use tunnel.id.',
      )
    }
    if (/unknown propert(?:y|ies): [^—]*\bemail\.person\b/.test(message)) {
      return explain(
        'The email address is email.address on the same entity as person. ' +
          'Use .person&.email.address to find people with an address, or .person&.fields=entity.eid,email.address to return both.',
      )
    }
  }
  if (at == PLATFORM_STORE && word == 'listed') {
    return explain(
      'Use .app&.published&.gallery.listed_at&!trashed for gallery listings. Use .app&.published&!trashed for apps offered for installation.',
    )
  }
  if (/unknown property: deploy\.at\b/.test(message)) {
    return explain(
      'Release time is created.at on the same entity as deploy. Replace deploy.at ' +
        'with created.at in filters, .fields, and .order. For example, send ' +
        'q: ".deploy .fields=deploy.version,created.at .order=-created.at .limit=10".',
    )
  }
  if (/unknown propert(?:y|ies): [^—]*\beffect\.updated\b/.test(message)) {
    return explain(
      'Use effect.at for when the run was recorded and effect.state for its ' +
        'current status. For recent runs, send q: ' +
        '".effect .fields=effect.handler,effect.state,effect.at .order=-effect.at .limit=20".',
    )
  }
  if (
    at == PLATFORM_STORE && /unknown property: app\.screenshot\b/.test(message)
  ) {
    return explain(
      'For release screenshots, send q: ".deploy.screenshot". ' +
        'For the image chosen to represent an app, send q: ".app&.screenshot.blob".',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bspace\.owners?\b/.test(message)
  ) {
    return explain(
      'Space owners are member rows with member.role=owner. Query yak/platform with ' +
        'q: ".member.space=<space-eid> .member.role=owner .fields=member.person" ' +
        'or filter by slug with .member.space.space.slug=<space-slug>.',
    )
  }
  if (word == 'face_index_batch') {
    return explain(
      'Read .face_index_batch in the same app where the photo indexing call queued the batch. ' +
        'Read the batch eid from that call to see scheduling progress. ' +
        'Query .face_index_request.batch=<batch-eid> ?completed ?failed to see individual photo jobs.',
    )
  }
  let optionalResults = error.name == 'Unsupported' &&
    message.includes('.results? is neither a count nor a child filter')
  if (
    optionalResults ||
    word == 'results' && message.includes('closest declared: .result')
  ) {
    return explain(
      'Tool calls and their results are separate rows. Use .results to select ' +
        'calls with a result, or !results for calls without one. To read the results, ' +
        'send q: ".result.call=<call-eid>&.fields=result" with the call’s full eid. ' +
        'To list result rows, send q: ".result&.fields=result&.limit=20".',
    )
  }
  if (word == 'in' && !page) {
    return advise(
      '.in= chooses which app to query. Include a filter for its rows, ' +
        `for example q: ".doc&.in=${at ?? 'recipes'}".`,
    )
  }
  if (word == 'connection' && at && at != PLATFORM_STORE) {
    let here = space ?? '<space slug>'
    return explain(words(
      'Connections belong to a space or a person, not to an app’s store. ' +
        `To list the connections ${here} holds and the apps that use each, call `,
      call('connection_list', { space: here }),
      ', or ',
      call('store_connection_list', { space: here }),
      ' to read them as rows.',
    ))
  }
  let sessionProp = /^\.session is a property, not a component/.test(message)
  let operator = sessionProp ? 'session' : word
  if (operator == 'session' && at == PLATFORM_STORE) {
    let retry = refusalSession(line)
    if (retry) {
      return explain(words(
        `For a connector instrument ID from a refusal, send q: ${
          JSON.stringify(retry)
        }. For an Operator conversation, use the conversation eid returned by `,
        operatorRead(),
        '.',
      ))
    }
  }
  if (
    operator == 'session' || !page && operator &&
      (operator == 'claim' || operatorWords?.$defs?.[operator]?.component)
  ) {
    let here = space ?? '<space>'
    let hint = `.${operator} is a component in the space's Operator store. ` +
      `In that space’s Operator, query with self: true and q: '.${operator}'. ` +
      `Platform admins can use yak admin query ${here} '.${operator}' --operator.`
    if (!sessionProp) return advise(hint)
    let ids = at == PLATFORM_STORE
      ? words(
        '\nFor a refusal’s session identifier, use .tool_refusal.session. A connector instrument ID identifies the caller. ' +
          'For an Operator conversation ID, list conversations with ',
        operatorRead(),
        '.',
      )
      : ''
    return explain(words(hint, ids, '\n', message))
  }
  let tombstone = word == 'tombstone'
  let property = /unknown property: app\.trashed\b/.test(message)
  let trash = word == 'trashed' || property || word == 'app' &&
      tokens(line).some((part) =>
        /^\.app\.trashed\b|^\.(?:trashed|tombstone)$/.test(part)
      )
  if (at == PLATFORM_STORE && (tombstone || trash)) {
    return advise(words(
      property ? `${message}. ` : '',
      tombstone
        ? 'A query reads live entities only, and there is no tombstone component. '
        : '',
      trashList(),
      ` For a directory-wide query in ${PLATFORM_STORE}, send q: '${trashQuery}'. Apps in the trash carry trashed{at, by} alongside app.`,
    ))
  }
  if (word == 'trashed' && at && at != PLATFORM_STORE) {
    return advise(storeTrash(space))
  }
  if (trash) return advise(trashList(space))
  if (tombstone) {
    return advise(words(
      'App queries read live entities. ',
      trashList(space),
      ' For a deleted data row, send ',
      inspectRow(space),
      '. Use since and until to count deletions in a time window. ',
      call('store_restore'),
      ' puts the store back to a moment before the deletion.',
    ))
  }
  if (word == 'app') {
    return explain(words(
      'This space has no component named app. To list the space’s apps, call ',
      appList(space),
      '. The schema lists the components and properties you can query.',
    ))
  }
  if (word == 'is' && testsPresence(line, word)) {
    return explain(
      '.is names no component or kind in this graph. Read the schema to ' +
        'list its components and kinds. Filter by the kind name, for example ' +
        '.recipe if the schema lists recipe.',
    )
  }
  if (word == 'id' || /^\.id is a property, not a component/.test(message)) {
    return explain(
      'To find an entity by its id, query .entity.eid=<eid> or read it by id. ' +
        'The schema lists the declared ' +
        `components and properties. ${message}`,
    )
  }
  let name = word ??
    /^\.(\w+) is a property, not a component/.exec(message)?.[1]
  if (name && ordersBy(line, name)) {
    return explain(
      `${message}\nTo sort by a property, give its full component.property ` +
        'name, for example .order=-created.at for newest first.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    (name == 'deployed' ||
      name == 'release' && !namesOffered(line, message, name))
  ) {
    return {
      ...explain(
        `No component is named ${name}. Each release is a deploy row, and its ` +
          'time is created.at. For the latest releases, send q: ' +
          '".deploy .fields=deploy.app,deploy.version,created.at .order=-created.at .limit=10".',
      ),
      // The components with a property of this name hold no releases.
      corrections: false,
    }
  }
}
