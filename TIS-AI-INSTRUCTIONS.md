# TIS Portal - Standing Instructions (auto-opened)

If you are an AI assistant opening this workspace: READ THESE FILES FIRST, then
continue. They are the source of truth and are kept current automatically.

1. SESSION-NOTES.md  - current verified state, ports, how to resume.
2. HISTORY.md        - dated log of fixes and lessons.
3. HANDOVER.md       - architecture + pending features (body has cosmetic mojibake; still usable).

## Project shape
- Static site (plain HTML + JS, no build). Entry: index.html.
- Live: https://tis-tan.vercel.app/   Repo: github.com/docayo/tis (main)
- Deploy: git push origin main -> Vercel auto-deploy (~30-60s). No build step.
- Offline CBT is a SEPARATE repo (C:\TIS-CBT) on ports 3000 (http) / 3443 (https).
  5500 is free; it conflicts with nothing.

## Editing supabase-client.js - CRITICAL
It has CRLF line endings. Multi-line find/replace with LF anchors fails
SILENTLY. Instead:
  1. Read exact bytes by line number.
  2. Node script: split on \r\n, guard-assert text at the exact index, splice by
     line number, write back joined by \r\n.
  3. node --check supabase-client.js   (must be clean)
  4. VM load test (stub window/document/navigator) -> must print
     [TIS] Supabase client ready with 142 methods.
Do one repair, verify, repeat. Do not batch blind edits.

## On close
When this VS Code window closes, Launch-TIS.ps1 appends a timestamp (+ your note
if given) to SESSION-NOTES.md and auto-commits+pushes, so the record is never lost.

## What still needs building (see HANDOVER.md section 6)
- Chat: ringback tone on caller + end-propagation.
- CBT Collectibles UI (Phase 7).
- Deploy CBT to Server B (Phase 8).
- www.tis.ng domain when DNS/cert ready.
