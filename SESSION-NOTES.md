# TIS Portal - Session Notes (start here in a new chat)

Last updated: 2026-11-26  |  Branch: main  |  Live: https://tis-tan.vercel.app/

## How to resume in a FRESH chat
Paste this line to the assistant:

  Read SESSION-NOTES.md, HISTORY.md and HANDOVER.md, then <your task>.

Those three files are the source of truth. The code (main branch, commit 171664a)
is already live and verified.

## What this repo is
Static site (plain HTML + JS, no build step). Portal entry = index.html.
No npm install, no build. Serve the folder over HTTP to preview; do NOT open via file://.
Deploys automatically on: git push origin main -> Vercel (30-60s).
Manual fallback: npx vercel --prod

## Ports (IMPORTANT - corrected)
- Offline CBT (separate repo C:\TIS-CBT): http on 3000, https on 3443. NOT 5500.
- 5500 is FREE. Nothing uses it. Safe for a portal preview server if ever wanted.
- Do not assume 5500 conflicts with anything.

## Editing supabase-client.js - READ THIS FIRST
This file has CRLF line endings. Multi-line find/replace with LF anchors
fails SILENTLY (reports success but does not change / half-changes the file).
Use instead:
  1. Read exact bytes by line number (Get-Content + indexed print).
  2. Node script: split on \r\n, guard-assert expected text at exact index,
     splice by line number, write back joined by \r\n.
  3. node --check supabase-client.js   -> must be clean.
  4. VM load test (stub window/document/navigator) -> must print
     [TIS] Supabase client ready with 142 methods.
Do not batch many edits blind. One repair, verify, repeat.

## Verified state of portal client (2026-11-26, commit 171664a)
- node --check: OK
- Loads under use strict; window.TIS exposes 142 methods.
- Repaired this session: ensureLearnerTerm tail, feeRecalculateFromSchedule,
  createLearner __termRow/__termErr, removed duplicate revokeLearnerPaymentSlot,
  removed duplicate EOF })();, moved const TIS to top of IIFE.

## Known-open (cosmetic only)
- HANDOVER.md body has mojibake (checkmarks/arrows/dashes). File still usable;
  rewrite byte-clean when convenient. HISTORY.md and this file are clean UTF-8.

## Still-pending features (from HANDOVER.md, unchanged by this session)
- Chat: ringback tone on caller + end-propagation.
- CBT Collectibles UI (Phase 7).
- Deploy CBT to Server B (Phase 8).
- www.tis.ng domain when ready.
- [2026-12-01 07:44] Session closed. Changed files: ?? .vscode/; ?? Launch-TIS.ps1; ?? Stamp-Session.ps1; ?? TIS-AI-INSTRUCTIONS.md; ?? tis.code-workspace | Note: self-test of stamp script
- [2026-12-01 08:03] Session closed. Changed files: ?? .vscode/; ?? Launch-TIS.ps1; ?? Stamp-Session.ps1; ?? TIS-AI-INSTRUCTIONS.md; ?? tis.code-workspace | Note: verification run after fix
