// Lend the calls an app's store owes (@yaks/connector/store-calls) the tools
// that wait on this Worker's inference, uploads and sandboxes.
import { shellTool } from '@yaks/builders/shell'
import { storeCalls } from '@yaks/connector/store-calls'
import { runs as faceRuns } from '@yaks/face/tools'
import { writes as mayWrite } from '@yaks/member'
import { shellLend } from '@yaks/sandbox/shell'
import { commandAt } from './app-command.ts'
import type { Env } from './env.ts'
import { storeWorkspace } from './sandbox.ts'

// The face tools that wait on inference, thumbnails or uploads. The others
// match by the index, which stays in the store.
let FACES = ['face_detect', 'face_scan_photo', 'face_crop', 'face_embed']

export let calling = storeCalls<Env>({
  commandAt,
  outside: (name, { caller, report, ...at }) => {
    if (FACES.includes(name)) {
      return async (call) => {
        let { facesAt } = await import('./faces.ts')
        let { access, graph } = facesAt(at)
        return await faceRuns(null, { access })[name](call, graph)
      }
    }
    if (name == 'builder_shell') {
      return shellTool(
        shellLend(async (actor) => {
          let { level } = await caller(actor)
          return {
            edits: mayWrite(level as Parameters<typeof mayWrite>[0]),
            use: (run) => storeWorkspace(at.env, at.space, at.app.eid, run),
          }
        }),
        { report },
      ).run
    }
  },
})
