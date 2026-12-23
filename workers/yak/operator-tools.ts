import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import type { Args, Ctx, Tool } from './tool.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Who } from './session.ts'
import { inSpace, SPACE } from './tool.ts'
import { refuse, rejected, str } from '@yaks/tools/arguments'
import { operatorRetry, retryOf } from '@yaks/platform/operator-retry'
import { operatorStop } from '@yaks/platform/operator-stop'
import { operatorDoor, storeApply } from './build-door.ts'
import { writes } from '@yaks/member'

let ask = async (
  ctx: Ctx,
  args: Args,
  path: string,
  write = path != '/operator/read',
  door = (space: Space, who: Who): Promise<unknown> =>
    operatorDoor(ctx.env, space, who, path.slice('/operator/'.length), args),
) => {
  if (write && ctx.remote === false) {
    throw refuse(
      'access',
      'A reply cannot start an authenticated Operator conversation.',
    )
  }
  let { space, who } = await inSpace(ctx, args, write, true)
  if (!writes(who.role)) {
    throw refuse('access', 'only a member who writes can read operator work')
  }
  // The Operator's refusal of the caller's arguments stays a refusal. A
  // read naming a task and no space means the one of the caller's spaces
  // whose Operator holds it, when the space it defaulted to does not.
  let value = await door(space, who).catch(async (error) => {
    let { status = 500, message, summary, detail } = error as Error & {
      status?: number
      summary?: string
      detail?: string
    }
    if (status == 404 && !write && args.space == null && args.task) {
      let found = await elsewhere(ctx, args, space, door)
      if (found) return ({ space } = found).value
    }
    if (status == 404 && !write && summary && detail) {
      let looked = args.space == null && args.task
        ? `Looked in ${space.slug}, the space this call defaulted to, and ` +
          'in every other space you write in. '
        : `Looked in ${space.slug}. `
      throw new CallError('missing', summary, looked + detail)
    }
    throw status < 500 ? rejected(status, message) : error
  }) as Record<string, unknown>
  if (ctx.call && (path == '/operator/run' || path == '/operator/talk')) {
    ctx.activityLink?.(ctx.call, space.eid, value.task ?? value.session)
  }
  // A request's answer is words, said once beside the rest of its value; a
  // conversation's read is its value alone.
  let { text, ...rest } = value
  return typeof text == 'string'
    ? { space, text, value: rest }
    : { space, text: '', value }
}

// The caller's other spaces whose Operator answers `door`, asked at once: the
// one that does, or none. Two answering is a question only the caller can
// settle, so the refusal names them.
let elsewhere = async (
  ctx: Ctx,
  args: Args,
  tried: Space,
  door: (space: Space, who: Who) => Promise<unknown>,
) => {
  let seats = (await ctx.dir.seats(ctx.person))
    .filter((s) => s.space.eid != tried.eid && writes(s.role))
  let found = (await Promise.all(
    seats.map(async ({ space }) => {
      let { who } = await inSpace(
        ctx,
        { ...args, space: space.slug },
        false,
        true,
      )
      return { space, value: await door(space, who) }
    }).map((p) => p.catch(() => null)),
  )).filter((f) => f != null)
  if (found.length > 1) {
    throw refuse(
      'arguments',
      `space: name one of ${found.map((f) => f.space.slug).join(', ')} — ` +
        `each has ${args.task}`,
    )
  }
  return found[0]
}

/** A tool on the space's tasks and goals, run in its Operator's store
 * (operator-tasks.ts `working`), answering the bundles it applied there. */
export let operatorWork = async (
  ctx: Ctx,
  name: string,
  { space, ...args }: Args,
  write: boolean,
): Promise<Bundle[]> =>
  (await ask(ctx, { space, tool: name, args }, '/operator/tool', write))
    .value as unknown as Bundle[]

let chat: Omit<Tool, 'title' | 'description'> = {
  name: 'operator_chat',
  destructive: true,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      say: str(
        'What you want done in this space, or the design your agent prepared.',
      ),
      task: str(
        'The id of an existing operator task to continue. Omit for a new request.',
      ),
      provider: str(
        'The configured provider for this run. Use machine-only to work on your own machine with this space’s context. Hosted Astra design work uses the space’s model budget.',
      ),
      model: str('The model the selected provider lists for this run.'),
      effort: {
        type: 'string',
        enum: ['low', 'medium', 'high', 'xhigh', 'max'],
        description:
          "How much the model reasons before it answers in this run. Omit for the model's default.",
      },
      attachments: {
        type: 'array',
        items: { type: 'string' },
        description:
          'SHA-256 addresses of files already sent to your Operator, as attachment.artifact names them.',
      },
    },
  },
  run: (ctx, args) => ask(ctx, args, '/operator/run'),
}

// What words given to a conversation name of themselves (@yaks/harness
// `conversation_start`, `conversation_send`).
let PROJECT = {
  ...str(
    'The space to talk with. Use its slug, as in <space>.yaks.app, or the UUID returned by conversation_projects.',
  ),
  minLength: 1,
}
let SESSION = {
  ...str(
    'The conversation: the session id conversation_start answered, or one conversation_recent lists. Never empty; with none yet, call conversation_start or conversation_recent first.',
  ),
  minLength: 1,
}
let given = {
  request: str(
    'Your own id for these words. Sending them again under it does nothing, so a retry never says them twice.',
  ),
  provider: str(
    "The provider whose model answers these words. Omit for the Operator's own.",
  ),
  model: str(
    "The model that answers these words. Omit for the Operator's own.",
  ),
  effort: {
    type: 'string',
    enum: ['low', 'medium', 'high', 'xhigh', 'max'],
    description:
      "How much that model reasons before it answers. Omit for the model's default.",
  },
  attachments: {
    type: 'array',
    items: { type: 'string' },
    description:
      'SHA-256 addresses of files already sent to your Operator, as attachment.artifact names them.',
  },
}

let conversationSpaces = async (ctx: Ctx) =>
  (await ctx.dir.seats(ctx.person))
    .filter((s) => writes(s.role) && !s.space.trashed)
    .map((s) => s.space)

let conversationProject = async (ctx: Ctx, project: unknown) => {
  if (typeof project == 'string' && /^P-\d+$/.test(project)) {
    let slugs = (await conversationSpaces(ctx)).map((s) => s.slug).sort()
    throw refuse(
      'arguments',
      `${project} is a numbered project ID. Pass a space UUID from ` +
        'conversation_projects as project' +
        (slugs.length
          ? `, or use one of your space slugs (${slugs.join(', ')}).`
          : '.'),
    )
  }
  return project
}

// A conversation tool of @yaks/harness's, run in the space's Operator store
// as the person (operator-conversations.ts `converse`).
let conversing = (
  name: string,
  properties: Record<string, unknown>,
  required: string[],
  readOnly = false,
): Omit<Tool, 'title' | 'description'> => ({
  name,
  ...readOnly ? { readOnly } : { destructive: true },
  input: {
    type: 'object',
    properties: { project: PROJECT, ...properties },
    required: ['project', ...required],
  },
  run: async (ctx, { project, ...args }) =>
    ask(
      ctx,
      { space: await conversationProject(ctx, project), tool: name, args },
      '/operator/talk',
      !readOnly,
    ),
})

export let operatorTools: Omit<Tool, 'title' | 'description'>[] = [
  chat,
  { ...chat, name: 'operator_run' },
  {
    name: 'conversation_projects',
    readOnly: true,
    input: { type: 'object', properties: {} },
    // The spaces the person may talk in: each where their seat writes.
    run: async (ctx) => ({
      text: '',
      value: {
        owner: ctx.person,
        projects: (await conversationSpaces(ctx))
          .map((space) => ({
            id: space.eid,
            title: space.title ?? space.slug,
          })),
      },
    }),
  },
  conversing('conversation_start', {
    prompt: str('Your first words.'),
    ...given,
  }, ['prompt']),
  conversing('conversation_send', {
    session: SESSION,
    text: str('Your words.'),
    ...given,
  }, ['session', 'text']),
  conversing(
    'conversation_read',
    {
      session: {
        ...str(
          'The conversation, a helper or fork working under it, a task, or any line of one: the session id conversation_start answered, or one conversation_recent lists. Never empty; with none yet, call conversation_start or conversation_recent first.',
        ),
        minLength: 1,
      },
      limit: { type: 'integer', minimum: 1, maximum: 256 },
      before: {
        type: 'integer',
        minimum: 1,
        description:
          'Read older messages strictly before this entry sequence. Omit to read the newest.',
      },
      lines: {
        type: 'boolean',
        description:
          'Answer every line, tool calls and results included, rather than only the messages.',
      },
      context: {
        type: 'boolean',
        description:
          'With lines, include the model instruction snapshots beside them (omitted by default).',
      },
      beforeLine: str(
        "With lines, a line as an answer's earlier.before names it, to read the lines before it.",
      ),
    },
    ['session'],
    true,
  ),
  conversing(
    'conversation_recent',
    {
      limit: { type: 'integer', minimum: 1, maximum: 256 },
    },
    [],
    true,
  ),
  {
    name: 'helper_spawn',
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        task: str('The private task or session returned by operator_chat.'),
        title: str(
          'A short name for the job, 3 to 6 words, as a person would name it. The chat’s list of helpers shows it.',
        ),
        brief: str('The work for the helper to do, with the context it needs.'),
        model: str('The model to use. Omit for the Operator’s default model.'),
        report: {
          type: 'string',
          enum: ['resume', 'record'],
          description:
            'Resume the chat or record a successful report without starting a turn.',
        },
        machine: str(
          'A space you own whose tunnel goes to your machine, by its slug; omit it to run in yaks.app’s sandbox. Astra design work selected by the space owner or inherited from the parent’s Astra design runs in yaks.app’s sandbox.',
        ),
      },
      required: ['task', 'brief'],
    },
    run: (ctx, args) => ask(ctx, args, '/operator/helper'),
  },
  {
    name: 'operator_read',
    readOnly: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        task: str(
          'The Operator task, conversation session or transcript line ID in the space where it was recorded. Omit task to list recent work, then copy entity.eid from the matching row in tasks or conversations. For an Operator session from a tracker error or turn timing, pass its space eid as space.',
        ),
        context: {
          type: 'boolean',
          description:
            'Include the model instruction snapshots beside transcript entries (omitted by default).',
        },
        before: str(
          "An entry of the conversation, as an answer's earlier.before names it, to read the 64 lines before it.",
        ),
        since: {
          type: 'string',
          format: 'date-time',
          description:
            'Read entries of the task or conversation named in task, which since needs, created at or after this timestamp. On repeat reads, pass the newest entry time and deduplicate by entry id.',
        },
      },
    },
    run: (ctx, args) => {
      if (args.since != null && args.before != null) {
        throw refuse('arguments', 'Choose either since or before.')
      }
      if (args.since != null && !args.task) {
        throw refuse(
          'arguments',
          'since reads one task or conversation: name it in task, by its ' +
            "task id or its conversation's session id, for example " +
            JSON.stringify({ task: 'T-12', since: args.since }) +
            '. Call operator_read without since to list the most recent ' +
            'tasks and conversations.',
        )
      }
      return ask(ctx, args, '/operator/read')
    },
  },
  {
    name: 'operator_remove',
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        ids: {
          type: 'array',
          items: { type: 'string' },
          description:
            "The tasks, conversations' sessions, lines, wake-ups or subscriptions to remove, by eid or short id, as operator_read lists them.",
        },
      },
      required: ['ids'],
    },
    run: (ctx, args) => ask(ctx, args, '/operator/remove'),
  },
  {
    name: 'operator_settle',
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        ids: {
          type: 'array',
          items: { type: 'string' },
          description:
            'What to settle, by eid, as a call without ids lists them. Leave out to list them.',
        },
        note: str(
          'Why each no longer waits, said to whoever opens it. Needed with ids.',
        ),
      },
    },
    run: (ctx, args) => ask(ctx, args, '/operator/settle'),
  },
  {
    name: 'operator_stop',
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        task: str(
          "The operator task, or a conversation's session, to stop, by eid or short id.",
        ),
      },
      required: ['task'],
    },
    run: (ctx, args) =>
      ask(ctx, args, '/operator/stop', true, async (space, who) => {
        let task = String(args.task ?? '')
        let [row] = await storeApply(ctx.env, space, who, [operatorStop(task)])
        return { task, session: row.entity.eid, stopped: !!row.stop }
      }),
  },
  {
    name: 'operator_retry',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        request: str('The id of the operator request that could not finish.'),
      },
      required: ['request'],
    },
    run: (ctx, args) =>
      ask(ctx, args, '/operator/retry', true, async (space, who) =>
        retryOf(
          await storeApply(ctx.env, space, who, [
            operatorRetry(String(args.request ?? '')),
          ]),
        )),
  },
]
