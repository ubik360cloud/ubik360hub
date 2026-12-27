# Permanent deletion of selected Trash messages

Dot must ask Jose for explicit approval every time, after showing the exact selection and irreversible effect. Approval to build this feature grants no permission to use it. Scheduled monitoring must never initiate this workflow. A monitoring bearer alone cannot authorize deletion. The server checks a signed-in Hub session and an exact plan, and cannot verify a conversation or distinguish the person using a session.

## Protocol

Use JSON POST bodies only. Never log or share credentials, approval values, message identifiers or raw plans. The interactive client keeps session cookies in the Hub and the agent keeps the bearer separately. No new user interface is included.

1. Use the agent bearer on /api/agent/v1/trash with action preview and items. Copy one to five current Trash summaries for a single mailbox. Each item has exactly id, mailbox, folder, from (the address string), date and size. No wildcards. A successful preview returns a five-minute plan with nonce, expiry in milliseconds and a signed digest. Preserve the exact item order and metadata.
2. After explicit approval, use the signed-in same-origin Hub session on /api/mail/trash-approval with items, plan and confirm set to the exact string PERMANENTLY DELETE THIS PLAN. This issues a short-lived approval bound to the digest. Do not copy session cookies into the agent.
3. The agent route accepts action delete with items, plan and approval. It checks the whole plan again, claims it once and rechecks each message immediately before the individual provider call. A missing database, failed claim or replay blocks execution. Apply the included migration to the Hub database only after review. Claims store a digest and timestamp only. Expired claims can be pruned after a day.
4. Inspect each result. accepted_relist requires fresh Trash listing verification. unknown_relist means stop and reconcile. unverified and not_attempted have no confirmed deletion. Never replay a write after a timeout. Any retry requires fresh read-only evidence, a new preview and new approval. Provider checks and deletes are separate requests and cannot guarantee atomicity. Do not run concurrent plans.

The route requires a unique provider Trash special-use marker and a conventional matching path, a matching message path, UID, sender, date, size and stable Message-ID. Missing provider metadata blocks the operation. Confirm these assumptions in a read-only preview before release. Existing MCP authorization remains separate.

## Archive reconciliation proposal

The earlier worker held metadata only in process memory. Cleanup returns the original ID and status, while moves can allocate new UIDs. Deep paging repeatedly fetches earlier pages, and a lookup error currently hides whether folder resolution, mailbox lookup or message lookup failed. Empty Archive listings can also mean no mapped destination. The separate diagnostics branch addresses that distinction. Neither provider throttling nor a missing folder is proven by those results.

Before any future write, persist a random operation reference and an encrypted manifest in restricted storage outside Git. Require durable acknowledgement before sending a move. Record mailbox, source path and UID, expected destination role, date, exact sender, size, flags, stable Message-ID when available and a keyed subject fingerprint. Record each outcome against the reference, with pending as the default after crashes. Keep keys separate, expire records after reconciliation, and log only aggregate counts. Reconcile with a targeted sender search and a narrow since date in both folders. Require exact metadata, preserved flags, unique destination and source absence. Treat truncated, missing or ambiguous evidence as unresolved. Never reissue a move to test it. No production journal or real message data is added here.
