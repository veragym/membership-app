# Tab loading improvement implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement and requesting-code-review for the independent red-team gate.

**Goal:** Reduce repeated tab loading without losing records, changing financial date rules, or serving stale post-save results.

**Architecture:** Keep the existing vanilla JS applications. Add an in-memory bounded reader and refresh coordinator in each repository, reuse period data inside one statistics render, and retain already rendered content during background refreshes. Default navigation reuse lasts 15 seconds; explicit loads after writes force a new read. A force arriving during a read queues one fresh read after it.

**Tech stack:** Existing browser JavaScript, Supabase REST, Node/JSDOM tests. No production database migration.

**Spec:** User-approved improvement priorities in the 2026-12-04 loading audit and the user's request to apply them with a red-team review.

## Constraints
- Preserve existing dirty files, committed migrations, financial rules, permissions, and existing search/filter meanings.
- Do not cap a complete client-side list to improve speed. Read pages for endpoints previously relying on an implicit server row limit; render basic lists before supplementary details where safe.
- No production test records, external paid calls, schema changes, or deployment until verification and review pass.
- Do not introduce persistent caches of member data or share caches between authenticated users.

## Review focus
- A write during an in-flight refresh must eventually display the post-write read.
- A failed refresh must retain prior data and remain retryable; failures must not become cached success.
- Fast date/branch/member switches must not let older responses overwrite the current screen.
- Pagination must retain records beyond 1,000 and queue concurrency must remain bounded.
- Inquiry dates, excluded products, VAT rounding, PT contract dates, and session status behavior must remain unchanged.

## Tasks
1. Add failing runtime tests for request coalescing, forced refresh, failure retry, pagination, bounded concurrency, stats request reuse, hidden SPT, and trainer/admin tab revisits.
2. Implement the shared reader/coordinator and statistics range reuse with stale-render guards. Verify existing financial tests and new runtime tests.
3. Implement SPT active-tab checks, refresh coalescing, content retention and initial independent reads; preserve existing comment/session behavior.
4. Implement admin/trainer tab refresh coordination, progressive member loading, genuine parallel member-detail reads with identity guards, and limited complete list reads. Update asset versions/service-worker version.
5. Run regression tests from a clean committed snapshot overlaid with only this task's changes (the user's emptied SQL file stays untouched). Dispatch an independent red-team reviewer and fix important findings with regression tests.
6. Commit only scoped files in each repository, deploy through the existing GitHub Pages workflow, and verify deployed assets. Report measurements as synthetic unless measured on authenticated production traffic.

## Execution record
- Implemented tasks 1–4 inline, preserving the preexisting dirty SQL/promo files.
- Red team found four Important recovery/metadata regressions; added failing regression cases and fixed each. Independent recheck cleared the findings.
- Ruling: preserve full-history reads needed for classification/filter semantics and page them completely; avoid new DB endpoints or schema changes without live query evidence. Large histories remain a measured follow-up concern.
- Full regression validation uses an isolated committed snapshot because the user intentionally emptied the local migration file. It remains untouched.
