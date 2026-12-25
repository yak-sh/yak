import type { OnFail } from '@yaks/platform/directory-types'

export let ON_FAIL: readonly OnFail[] = ['report', 'gate', 'rollback']

/** An app's setting, read as `report` where it says nothing known. */
export let onFail = (said: unknown): OnFail =>
  ON_FAIL.includes(said as OnFail) ? said as OnFail : 'report'

/** What a setting does, said to the agent that set it. */
export let testsSaid = (fail: OnFail): string =>
  ({
    report: "each deploy runs the app's tests and reports a failure as an " +
      'app error',
    gate: "a deploy goes live only when the app's tests pass; app_deploy " +
      'skip_gate: true releases a hotfix without waiting on them',
    rollback: 'a deploy whose tests fail is rolled back to the version ' +
      'before it, and the failure reported',
  })[fail]
