# Tab loading improvements — 2026-12-04

The membership, administrator and trainer screens now reuse short-lived navigation reads, share overlapping requests and keep useful content visible while refreshing. Explicit reloads following writes bypass the 15-second navigation cache; a write during an in-flight read queues a fresh read afterwards. Caches stay in memory, and membership logout reloads the page to discard all tab state.

## Changes

- Trend statistics reuse period rows for daily/monthly/weekly/staff totals. The small-data first-load fixture makes **9 requests instead of 17**, with no more than four coordinated reads in flight. Larger result sets require additional 500-row pages.
- Membership still follows inquiry date; PT still follows contract date. VAT rounding, category splits and product exclusions are covered by regression tests.
- Administrator member lists and trainer schedule/revenue revisits reuse recent data. Query failures remain retryable and are not cached as successful reads. Switching date/branch scope forces a repaint.
- SPT does not refresh a hidden main tab on window focus. It reads complete paginated summaries and comment/session data in bounded member-ID chunks. It retains all rows for filtering but initially renders 100, with a More button.
- PT registration loading overlaps independent metadata reads. Inquiry lists render the current page before historical grouping finishes; stale historical responses cannot replace a newer request.
- Member details start independent token/log reads together and reject responses for a member that is no longer selected.

## Red-team findings and fixes

Independent read-only review found four Important regressions during development; each received a failing regression test and a fix:

1. SPT edit opened before trainer metadata, risking unintended unassignment. Editing now shares/awaits metadata, aborts safely on failure, and preserves an assigned inactive trainer.
2. Failed FC/PT staff-period queries discarded old tables and left a spinner. Old tables now remain with an explicit warning and working inline retry.
3. Failed supplementary PT queries left trainer member counts loading. Counts now complete, unavailable/stale session totals are labelled, prior summaries are retained, and retry restores them.
4. Initial PT metadata failure left Add permanently disabled. The button now becomes usable after initialization, and the form safely retries metadata before exposing editable fields.

The reviewer rechecked recovery, preserving assigned trainers, and preference saves without a reassignment RPC. No remaining Critical/Important findings were reported in the scoped review.

## Verification

- Membership full regression suite: 32 tests, including 9 local SQL tests, run from committed HEAD overlaid only with this task's files.
- Gym administrator/trainer runtime suite: 3 tests.
- Modified browser scripts parse, both helper copies match, and asset versions include the new files.
- No production financial records, database schema or permissions were modified.
- Existing dirty SQL (empty local migration), promo edits and generated files were preserved and excluded from commits.

## Limits and operational checks

These are source/runtime and synthetic-query checks. Authenticated production query latency, query plans, RLS cost and actual member-volume rendering time have not been measured. Complete history/product/comment reads can still dominate very large datasets; pagination prevents silent truncation but is not a replacement for a server-side summary endpoint. Such an endpoint needs a separately verified database change.

Navigation can reuse data for 15 seconds. Changes made on another device become visible on a subsequent refresh/re-entry after expiry; this does not add continuous realtime synchronization. After deployment, hard-refresh both apps and exercise member/PT/SPT lists, date/branch switches and a saved change. No production test data should be created solely for verification.

The user's preexisting empty local SQL file means the dirty checkout's full SQL suite is not an appropriate regression baseline. It was not restored or edited; full checks use its valid committed version in an isolated snapshot.
