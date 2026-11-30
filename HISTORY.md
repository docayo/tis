
---

### 2026-11-01 — Online ↔ Offline Integration Complete

**Scope:** CBT (offline LAN server) extended into full bidirectional mirror of online portal. School can operate without internet; one-click pull/push syncs to cloud.

**CBT commits:** 4d736ac (baseline) → fe1501c (Phase 2 pull) → 1c4d03e (Phase 3 push) → e782d5f (Phase 4.5-6 learners/prospects/fees)

**Portal commits:** 5ddf504 (attendance filter) → 548f277 (Show Inactive attendance) → 1a7710d (remove reload) → 9b33653 (global toggle) → b48184e (ID card layout)

**Features delivered:**
1. Learner modal — click row, operator password, Profile A/B/C gated, Payment tab, 80mm print
2. Prospect flow — auto TIS### PIN, exam-capable immediately, Section B fees, per-sitting A4 print, Add to Class
3. Fee Schedule notice board — 26 classes → 11 grouped bills, A4 print, bank footer
4. Chat ringtone presets — beep/chime/pulse, per-device localStorage, bell button, vibration
5. Exited learners global filter — yellow toggle, applies to all panes
6. ID card — banner/passport overlap, QR bottom margin regained (confirmed on 2 devices)
7. Upload regex fix — Excel bulk question upload works

**Testing:** 12 features confirmed end-to-end. Payment record → push → verified in Supabase. Prospect created → sat CBT exam → admitted → appeared in Learners pane. Fee schedule printed with correct groups.

**Pending:** chat ringback + end propagation (helpers added), Collectibles pane (Phase 7), Server B deploy (Phase 8), www.tis.ng domain + push notifications for closed browser.

---

### 2026-11-26 - supabase-client.js corruption repaired (commit 171664a)

**Symptom:** portal JS threw SyntaxError on load; window.TIS never defined.

**Root cause of the mess (IMPORTANT for future edits):**
- supabase-client.js uses CRLF line endings (4041 CRLF, 0 LF).
- Multi-line find/replace anchors written with bare LF do NOT match, so edits silently no-op or half-apply even when the tool reports success.

**What was actually broken and fixed:**
1. ensureLearnerTerm: lost its return + catch, and used bare supabase -> restored tail, uses const sb = await loadSdk().
2. feeRecalculateFromSchedule: mangled tail -> repaired (it was the second Missing-catch error).
3. createLearner: referenced undeclared __termRow/__termErr -> now declared and populated from ensureLearnerTerm.
4. revokeLearnerPaymentSlot: defined twice -> duplicate removed.
5. EOF: duplicate })(); + trailer -> removed.
6. Moved const TIS = {} to top of IIFE; added use strict.

**Verification method that worked (use this pattern again):**
- node --check supabase-client.js   (must print nothing / SYNTAX OK)
- VM load test with stubbed window/document/navigator -> expect: [TIS] Supabase client ready with 142 methods.
- For edits: line-number splice via Node script, with guard assertions (assert expected bytes at exact index before writing), then node --check.

**Do NOT** use multi-line single_find_and_replace on this file with LF anchors.

**Deploy:** git push origin main -> Vercel auto-deploy (static site, no build). Fallback: npx vercel --prod.

**Known-open (cosmetic only):** HANDOVER.md body contains mojibake (checkmarks/arrows/dashes corrupted). File still parses; needs a byte-clean rewrite when convenient.

**CBT ports (corrected):** offline CBT listens on 3000 (http) and 3443 (https). NOT 5500. 5500 is free for portal preview if ever needed.
