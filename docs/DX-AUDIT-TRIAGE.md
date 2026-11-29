# Dx Dash: Nov 26 panel audits checked against the live code (Nov 29, 2026)

The handoff list was verified against the audit snapshot, not against `main`. `main` already carries the fixes merged in PRs #84 to #210 (cloud sync, runner rules, multiplayer, Pro, backend, and the Low batches 171 to 182). This note records what was checked in the live code so far. It is a sample, not a full pass: items not listed here have not been re-checked yet.

## Already fixed in main (checked in the live code)
- Cloud sync H1 (dirty flag persisted in `bd_cloud_meta`), H2 (a large local deck is merged, never replaced; an emptied deck propagates), H3 (a flashcard/exam-only save counts as not fresh), M11 (deck size cached by deck version), equal-headline "adopt" (the comparison now covers streak, studied and items too), all in `js/cloudsync.js`.
- Runner item 10 (slow frames clamp to 0.1, not 0.016) and item 2 (state guard after the death step), `js/game/engine.js`.
- UI H1 (title taps pay out once: `titleTapsUsed`), H2/H3 (Escape on the continue prompt and the multiplayer overlay run their handlers), M1 (study report level is a number), M2/M3 (`self` is defined in `_reviewCard` and `renderExamFilter`).
- SH10 (a failed store start is not cached), SH17 (invites channel rebinds when the user changes), the restore-file input is cleared.
- Pro: `combineStatus` clamps a future `provenAt` and judges freshness per source.

## Not in the code (the claim does not match any live code)
- `normalizeScore` and `getAccount`: no such functions exist, so the supplementary Bundle 1/2 H1 and H2 cite code that is not in the repo. Bundle 3 H1 and Bundle 4 A9 (apostrophe syntax errors in test files) are the known bundle-flattening artifact: the suite parses and passes.
- A7 `getNextSkin` "owns omitted means all owned": the default only affects maps whose unlock is level-based; refuted in the verification as well.

## Fixed in this pass
- Account screen "50 h ago": `timeAgo` in `js/accountui.js` now has a days branch.
- iap SH18: `price()` showed the first non-trial pricing phase, so an intro discount appeared as the regular price. It now takes the repeating phase.
- SH23: `keybinding_changed` was tracked on every validation call, including rejected keys. It is now tracked only when a key is actually set or cleared (`js/keybindings.js`, test added).

## Judged not a defect, or deliberate
- Subject "Deselect All" stores an empty list: the UI reads an empty list as "All subjects" on purpose.
- Quest ids `q_score1500`, `q_jump5`, `q_blink3` differ from their targets: ids are saved in players' data and cannot be renamed; the titles and descriptions match the targets.
- 20 title taps: still pays 100,000 coins once per profile, like the Konami code. Remove it before launch if a free grant is not wanted (the operator's call).

## Still to check (not started)
The rest of the verified list in the handoff, in this order: Pro H2/H3 and Settings H1/H2 (restore and reset against cloud), SH1 to SH9 (multiplayer), the Backend a/b SQL items (scores write path, invites/friends update policies, `restore_backup_save`, group ownership), the 3D/monster items, and the supplementary Bundle 3/4 items (refunds and subscriptions, A2/A3/A4/A5). The Play screenshot findings and the ORION_PICKUP report-back items are for Orion and the capture pipeline.

## Blocked on the operator (not started, per the handoff)
Sandbox purchase policy (backend b item 4, supplementary H4), "Delete my Dx Dash data" and purchases, the "3-Month" pass naming, the store preview video, and the "Real board style questions" / Anki-algorithm wording checks.
