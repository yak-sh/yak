// Catch boundaries share the reporting filter declared by @yaks/tools.

/**
 * Whether a failure is worth reporting: anything but a known transient.
 *
 * ```ts
 * import { actionable } from '@yaks/heal'
 *
 * actionable('fetch timed out') // false
 * actionable('no such table: bug') // true
 * ```
 */
export { actionable } from '@yaks/tools/fault'

/**
 * Whether a bug is blocking: a person met it or waited on it (`waited`, an
 * Operator's platform_bug report), an Operator's turn failed on it, or it is
 * ongoing (hit today and on one of the two days before). A
 * blocking bug's fixer is realtime work and may start over weekly pace,
 * never past a limit or into credits.
 *
 * ```ts
 * import { blocking } from '@yaks/heal'
 *
 * let today = '2026-12-17T15:00:00Z'
 * blocking({ people: 1 }, today) // true
 * blocking({ waited: 1 }, today) // true
 * blocking({ fault: 'operator turn|tool app_files' }, today) // true
 * blocking({ days: ['2026-12-16', '2026-12-17'] }, today) // true
 * blocking({ days: ['2026-12-12', '2026-12-17'] }, today) // false
 * blocking({ fault: 'scan|120', days: { '2026-12-17': 1 } }, today) // false
 * ```
 */
export let blocking = (
  bug:
    | { people?: unknown; waited?: unknown; fault?: unknown; days?: unknown }
    | undefined,
  now: string | number,
): boolean => {
  if (!bug) return false
  if (Number(bug.people ?? 0) > 0) return true
  if (Number(bug.waited ?? 0) > 0) return true
  if (String(bug.fault ?? '').startsWith('operator turn')) return true
  let days = Array.isArray(bug.days)
    ? bug.days.map(String)
    : Object.keys(bug.days ?? {})
  let day = (back: number) =>
    new Date(new Date(now).getTime() - back * 86_400_000)
      .toISOString().slice(0, 10)
  return days.includes(day(0)) &&
    (days.includes(day(1)) || days.includes(day(2)))
}
