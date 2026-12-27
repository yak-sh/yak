/** What a host lends the services one app offers another's people
 * (./service-call.ts, ./service-consent.ts, ./service-api.ts): the directory,
 * what each app declares, who is asking, and the running of a command. */
import type { ServiceAuthority } from '@yaks/connections'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Meta } from '@yaks/store/meta'
import type { ToolDef } from '@yaks/tools/declared'
import type { ReactNode } from 'react'

/** An app with the space it stands in. */
export type Source = { space: Space; app: App }

export type ServiceHost = {
  env: Host & { SESSION_SECRET?: string }
  directory: () => Directory
  /** the directory's own graph, which keeps the connections */
  graph: () => Pick<Meta, 'query' | 'apply'>
  tools: (space: Space, app: App) => Promise<Record<string, ToolDef>>
  /** a person's role in an app, by their seat or a grant */
  role: (
    dir: Pick<Directory, 'role' | 'appGrants'>,
    source: Source,
    person: string,
  ) => Promise<Role | null>
  /** run an app's command as `who`, from what `source` says */
  run: (
    target: Source,
    who: Who,
    name: string,
    tool: ToolDef,
    args: Record<string, unknown>,
    source: string,
  ) => Promise<{ text: string; value: Record<string, unknown> }>
  /** the browser session asking, never an agent's bearer */
  whoIs: (req: Request) => Promise<Who>
  /** whether the caller is the app's own worker */
  itsApp: (who: Who, app: App) => boolean
  /** a page of the platform's own */
  page: (
    about: { title: string; lead: string; headers: Record<string, string> },
    ...children: ReactNode[]
  ) => Response | Promise<Response>
}

export type { ServiceAuthority }
