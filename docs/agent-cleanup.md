# Agent mail cleanup

Every holder of HUB_AGENT_TOKEN can now request moves. Keep this credential private.
All routes below are relative to /api/agent/v1. Monitoring should continue using GET only.

GET /messages?mailbox=hello-360&folder=trash&q=flyer&page=1 lists summaries.
Use inbox, sent, archive, trash or junk. Check errors per mailbox, the actual folder
on each item, hasMore and truncated. Query individual mailboxes for large inventories.
Ouner has Inbox and Archive threads only. The Hub search uses the selected folder.

POST /cleanup with application/json and the same bearer. Example with synthetic data

~~~json
{
  "action": "archive",
  "before": "2026-11-24",
  "dryRun": true,
  "items": [{
    "id": "demo:INBOX:123",
    "mailbox": "demo",
    "folder": "INBOX",
    "from": "offers@example.org",
    "date": "2026-11-23T18:00:00Z"
  }]
}
~~~

Copy 1–10 distinct items from a fresh listing, using from.address for from.
Archive requires an exclusive Colombia calendar date no later than 2026-11-24.
Other actions omit before. Only archive and trash start in Inbox.
Unarchive and restore start in Archive and Trash respectively and return to Inbox.
Use lowercase action names. Ouner archives whole threads and cannot trash.
Review eligible results before explicitly setting dryRun to false.
Do not select vendor or transactional mail for Trash. The server rejects known
vendor patterns but cannot recognize every business message. Trash retention is
provider-controlled. No expunge or send operation is available here.

After moved, verify the destination by listing it. For undo use the new destination
ID, folder and metadata. If unknown_relist or unavailable_relist occurs, inspect
both folders before retrying. Never substitute a matching subject for an ID.
Hostinger checks metadata before moving, not atomically. Avoid concurrent changes.
Do not page forward while moving items out of the same result set.
