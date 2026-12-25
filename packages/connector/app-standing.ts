import type { Comp } from '@yaks/graph'
import { errorSelection } from '@yaks/tracker/app-errors-tool'
import { fileOperation, writesFiles } from './file-operation.ts'

/** The app calls that can use platform-admin standing. The connector's
 * early lookup must ask with the same standing as the tool. */
export let appAdminStanding = (name: string, args: Comp): boolean => {
  if (name == 'app_files') return !writesFiles(fileOperation(args))
  if (name == 'app_errors') return !errorSelection(args)
  if (name == 'app_deploy') return args.clean_page_links != null
  return name == 'app_versions'
}
