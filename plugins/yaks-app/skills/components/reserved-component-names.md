## Reserved component names

A `vocab.json` may not declare any of the platform's own component names, so
that `doc` means `doc` in every store on the platform. A manifest that declares
one is refused entirely:

    vocab.json: comment, email are components the platform already declares
      — pick another name

The complete list of reserved names:

    _asked _change _pace _privacy _tx about access account_alert
    account_usage acts_for ad_report admin_action agent_step alias answer
    answered anthropic app app_ability app_draft app_friend app_friends
    app_icon app_icon_draw app_permission app_proposal app_proposal_prepared
    app_proposal_published app_proposal_referred app_proposal_returned
    app_role app_role_review app_splash app_splash_draw app_transfer
    app_transfer_answer approving archetype archived arrived artifact ask
    asks attachment attempt attribute_writes authorship backup_erasure
    backup_erasure_head badge_hidden bcc belief bind_connections binding
    blob bounced browser browser_clock browser_login browser_run
    browser_session budget build build_of build_slot builder builder_answer
    builder_dep builder_edit builder_model_answer builder_open builder_ring
    builder_shell_cut built byline call call_ready call_woken called calls
    cancel cancelled charge_number_month chat_account chat_hears
    chat_message chat_post chat_private chat_room chat_serves check_alarms
    checkout chosen cites clear_face_templates cli_grant code_review
    collect_trash comment commit comp compat complained completed
    compute_allowance connection connection_binding connection_given
    connection_gone connection_hold_lapse connection_holds
    connection_limited connection_linked connection_owner_gone
    connection_sealed contains content conversation cost counted created
    credential_purge credential_purged credit_reading decided decision
    decision_ask delegates delete_upload deliver delivered demo deploy
    desk_aside desk_sidebar desk_sidecar desk_skin directions
    directory_indexed directory_order dismissed_suggestions dispatch
    dns_applied doc document_extract document_page document_text
    domain_choice domain_courtesy domain_credit_used domain_dns_busy
    domain_dns_change domain_order domain_refunded domain_refused
    domain_registered domain_renewal domain_renewal_failing
    domain_renewal_paid domain_renewal_refused domain_renewals_due
    domain_transfer domain_transfer_answer domain_unplaced domain_zone
    donation_loan done draft draft_rows draft_writer drops
    durable_retirement edge effect effect_hour email embed_texts entity
    entry erasure error event exception execution exit face face_copy
    face_embed_request face_embed_work face_embedded face_group face_import
    face_index_batch face_index_expand face_index_request face_index_work
    face_merged face_name_request face_name_suggestion face_note
    face_recognition face_rejection face_review face_scan_request
    face_scan_work faces_set_aside failed favorite featured fee feed
    feedback feedback_page fetch file file_retirement filed files_extra
    finding finish_phone_release fired forget_replays form form_guest
    form_held form_mail form_phone form_post former forms free_ai_budget
    free_spaces friend_invite fund fund_receipt fundraiser_confirmed
    fundraiser_offer fundraiser_page fundraiser_published
    fundraiser_purchase fundraiser_released fundraiser_revision gallery
    geocode gift git_retirement gitobj gmail_cursor gmail_mailbox
    gmail_outbox gmail_poll grant grants_listed handoff_spent heard
    heard_turn hearing held history_pruned holds home hook hostname
    identified image inference install installed integration
    integration_install interrupted invite invite_link invite_used inviting
    invoice_attempt issue_plan_invoice keep_domain_zones keep_toolkit
    keep_trials key keyword_replies knock last_deploy lease lent lent_turn
    limited limits_told lines listed_price located machine_link made mail
    mail_answered mail_bounced mail_copy mail_dismissed mail_domain
    mail_post mail_task mcp_list mcp_server member member_letter
    member_letter_proof member_letter_prove member_letter_send
    member_letter_sent memory mentions metadata metadata_extract meter
    minted minting miss model model_estimate model_prices_refresh
    model_prices_seed model_reservation model_result need newcomer
    newcomer_builds notice notice_confirmed notice_letter notice_posted
    notice_subscription notified notify_deaths notify_trash oauth_grant
    occupancy occurrence offer openai opened openrouter operator
    operator_alerts operator_funds operator_reach order output output_of
    outreach_batch outreach_letter outreach_read outreach_trial
    outreach_write outreach_written overage own_number owner_network
    page_purge parent pass passkey path_landed path_watch payment_counted
    pending pending_upload pending_upload_failed person person_name persona
    phone phone_line phone_login phone_release phone_slow photo_copy
    photo_indexed photo_scanned photo_signature place_domains plan
    plan_invoice plan_payment platform_news play_invite pool_pair portrait
    preview price price_refresh pro_grant process product profile_picture
    project proposed provider provisional public_file published purge_pages
    push_device push_loss push_receipts push_subscription push_ticket
    quarantined question questions rating read read_meter reads recalled
    recipient reconnecting recovery recovery_next redirect_certificate ref
    referenced refund_failed refund_request refund_retry refund_sale
    refund_sent refusal refusal_report refused register_domain
    register_writes registration relationship release_remake release_view
    remake_release renew_domain_order renew_domains renew_transferred_domain
    replay replay_click report report_kills report_refusals repository
    representation requires restored result resurfaced retired returned
    revision revoke_softphones role_free_spaces rtc rtc_lapse run_backup
    runtime sale_access sale_artifact satisfies screen screenshot
    search_choices secret seeded seller send_erasures sender sending sent
    serves service_checkout service_quote session session_access
    session_input session_result session_resume session_run sessions_ended
    sfu shared shell shell_job sign_up signed_in signed_up signin
    signin_email signin_miss signin_page signin_removed signup_source skill
    sms_consent snoozed softphone_revocation space space_logo
    space_name_public speech speech_hear spend staged standing_link started
    starter step step_due step_fire step_run stop stream_item submitted
    subscribed subscription supersedes supervises support support_contract
    support_contract_billing support_contract_pending support_contract_time
    sweep sweep_live_domains sweep_waiting_domains switched task
    tell_lexicon tell_seats tend_numbers test text text_post theme told tool
    tool_refusal topic trashed tree_entry trend tunnel tunnel_trashed typed
    unchecked unreached unsubscribed untrashed updated upstream usage uses
    using verified visit visitor_build visitor_calls visitor_share volume
    wait waitlisted wake wake_brief wake_run wants watch web whereabouts why
    withdrawn withholds words_cited work_review_send work_spend worked
    workflow workflow_case workspace worktree wrap_scripts write written
    yaks_account

A reserved name listed under Platform components above is in your store already,
and the refusal names its properties: when it means what you meant, such as
`event` for a calendar event, use it as it is and leave it out of `vocab.json`.
Otherwise name the component for its specific purpose: the reserved name is the
general one, and yours is the specific one. Not `comment` but `review`, not
`plan` but `menu`, not `gallery` but `album`, not `home` but `listing`. A prefix
such as `book_note` also works, but a distinct name reads better in a query,
which is where you use it most.
