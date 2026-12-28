// The names of the directory's work (./work.ts), apart from the work so that a
// store waking loads none of it.
import { BINDING_EFFECTS, VAULT_EFFECTS } from './connections-effects.ts'

/** The effects ./work.ts `directoryWork` handles where a host lends each part. */
export let working = (
  lent: { artwork: boolean; stores: boolean; carries: boolean },
): string[] => [
  'sign_up',
  'operator_funds',
  'issue_plan_invoice',
  ...lent.artwork ? ['app_icon_draw', 'app_splash_draw'] : [],
  ...lent.stores
    ? [
      'make_sample',
      'clear_sample',
      'clear_face_templates',
      ...BINDING_EFFECTS,
      ...VAULT_EFFECTS,
    ]
    : [],
  'sweep_install',
  'remind_gallery',
  'push_receipts',
  ...lent.carries
    ? [
      'badge_referral_update',
      'chat_dm_arrived',
      'chat_linked',
      'app_feedback',
      'support_reply',
    ]
    : [],
  'support_title',
  'reward_referral',
]
