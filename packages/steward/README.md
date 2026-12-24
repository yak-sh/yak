# @yaks/steward

Requests for administrative acts, such as rebooting a guest or restarting a
service. An agent without admin access names an act and its arguments, the
arguments are checked against the act's JSON Schema, and the steward answers yes
or no with a reason.

## Terms

- The **steward** is the agent that holds admin access and carries acts out.
- An **act** is one thing the steward can be asked for, configured as
  `{description, input}`. `input` is the JSON Schema of its arguments.
- An act's **rules** are the bounds in its `input`, such as which guests may be
  rebooted.
- An **admin request** is a [task](../task/README.md) carrying
  `admin_request{act, args}`.

## Checking a request

`ready` checks the configured acts and `refusal` says why a request is outside
an act's rules:

```ts
import { ready, refusal } from '@yaks/steward'
import { equal, throws } from '@yaks/testing'

let acts = ready({
  service_restart: {
    description: 'Restart a service.',
    input: {
      type: 'object',
      properties: { unit: { type: 'string', pattern: 'yak-[a-z]+|caddy' } },
      required: ['unit'],
      additionalProperties: false,
    },
  },
})
equal(refusal(acts, 'service_restart', { unit: 'caddy' }), undefined)
equal(typeof refusal(acts, 'service_restart', { unit: 'caddy now' }), 'string')

// A string with no enum, const or pattern would admit free text.
await throws(() =>
  ready({
    note: {
      description: 'Leave a note.',
      input: {
        type: 'object',
        properties: { text: { type: 'string' } },
        additionalProperties: false,
      },
    },
  })
)
```

An `input` schema is an object with `additionalProperties: false`, at every
level. Each string in it has an `enum`, a `const` or a `pattern`, and a pattern
must match the whole string. Keywords outside the supported set, such as `anyOf`
and `$ref`, are refused. A pattern can still be written loosely enough to admit
a sentence, so keep patterns narrow.

## Configuration

Acts are plugin options, not graph data, so a graph write cannot add an act or
widen its rules:

```json
{
  "use": "@yaks/steward",
  "with": {
    "project": "<project eid>",
    "acts": {
      "guest_reboot": {
        "description": "Reboot a guest.",
        "input": {
          "type": "object",
          "properties": { "guest": { "enum": [101, 105] } },
          "required": ["guest"],
          "additionalProperties": false
        }
      }
    }
  }
}
```

| Option    | Meaning                                                             |
| --------- | ------------------------------------------------------------------- |
| `project` | The project admin requests are filed to                             |
| `acts`    | The acts, by name                                                   |
| `notify`  | The project whose operator is knocked for a request; else `project` |

## Tools

| Tool                   | What it does                                                                     |
| ---------------------- | -------------------------------------------------------------------------------- |
| `admin_act_list`       | Lists the acts and the schema of their arguments                                 |
| `admin_request_new`    | Checks a request and files it, or refuses it with the reason and files nothing   |
| `admin_request_list`   | Lists open requests: act, arguments, who asked and the answer, and no free text  |
| `admin_request_answer` | Records the steward's verdict and reason, checking the arguments again for a yes |

Declining a request cancels its task. An approved request's task stays open
until the steward has carried the act out and completes it.

`admin_request` is `wire: false`: clients read it and cannot write it. A task's
title, body and comments are open to other writers, so the steward reads
requests through `admin_request_list`.

## Limits

This package does not carry acts out, and does not restrict who calls
`admin_request_answer`. The verdict records who gave it in `decided{by, via}`.
