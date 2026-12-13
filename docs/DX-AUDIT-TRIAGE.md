# Dx Dash: Nov 26 panel audits checked against the live code (Nov 29, 2026)

The handoff list was verified against the audit snapshot, not against `main`. `main` already carries the fixes merged in PRs #84 to #210 (cloud sync, runner rules, multiplayer, Pro, backend, and the Low batches 171 to 182). This note records what was checked in the live code so far. It is a sample, not a full pass: items not listed here have not been re-checked yet.

## Already fixed in main (checked in the live code)
- Cloud sync H1 (dirty flag persisted in `bd_cloud_meta`), H2 (a large local deck is merged, never replaced; an emptied deck propagates), H3 (a flashcard/exam-only save counts as not fresh), M11 (deck size cached by deck version), equal-headline "adopt" (the comparison now covers streak, studied and items too), all in `js/cloudsync.js`.
- Runner item 10 (slow frames clamp to 0.1, not 0.016) and item 2 (state guard after the death step), `js/game/engine.js`.
- UI H1 (title taps pay out once: `titleTapsUsed`), H2/H3 (Escape on the continue prompt and the multiplayer overlay run their handlers), M1 (study report level is a number), M2/M3 (`self` is defined in `_reviewCard` and `renderExamFilter`).
- SH10 (a failed store start is not cached), SH17 (invites channel rebinds when the user changes), the restore-file input is cleared.
- Pro: `combineStatus` clamps a future `provenAt` and judges freshness per source.

## High items checked in the second pass (Nov 29)
Already fixed in main: runner 1 (`_buildRules` runs before `_resetRunState`), runner 3 (a fatal answer on the last card still completes the run), B1 (the Classic Intern copy sets `isModel:false`), B3 (try-on restores storage in a `finally`), SH1 (forfeit flag kept), SH2 (signaling drops reconnect), SH3 (one shared init promise), Pro H1/H2/H3 (grace uses the paid-through date, per source freshness, `dx_pro_lib` cleared with the account and keyed to the user), UI H2/H3, Backend a10 (direct score inserts are closed; `submit_score` applies the limits; the values themselves stay client trusted, a design limit), Bundle 3 H3 (deletion cancels active, trialing, past_due, unpaid and incomplete subscriptions), Bundle 4 A3 take-back path, Bundle 2 H5 (a corrupt save is kept aside as `_damaged` and the player is offered the last good copy), the lifetime "failed Stripe lookup" (sync returns an error without granting, and a grant never shortens).
Fixed here: Settings H1 / Bundle 4 A1 (a backup with `premiumKept:false` and high XP was granted every premium map by the load-time migration; a restore now sets the flag), Bundle 4 A2 (a favourite map written into a file made that map owned, premium ones included; premium maps are now excluded), Bundle 4 A4 (one key could be bound to two actions from a saved map; the first action in the list keeps it), Bundle 3 H5 (the Apple one-time code was sent after a 500 ms timer; it is now sent at once with one retry). Tests added for each.
Left as is: Bundle 2 H3 (a restore with missing progress fills defaults, but the previous save is kept aside by `_keepAside` first).

## Medium items checked (third pass, Nov 29)
Already fixed in main: Part 1 M1 to M11 (ww remap, malformed `bw`, editor keeps `ak`/tags/deck/attr/source/modes, save failures reported, the import gate and its message, exam unmounted on any screen change, user snapshot, cached deck size), runner 6, 7, 9, 10 (seeded order cycles, continue counts run coins, pause is solo only, frame clamp), 3D items 2 and 3 (model monster names, `spawnOffset` type check), B4 (quality step up works at the refresh rate), SH5 to SH7, SH17, Pro M2/M5/M6/M7/M8/M9/M10 (reminders repeat and always cancel, resets keep the gift, ranked connect timeout), UI M1 to M6, Backend b8 (a leaving owner hands the group over) and b12/a10 (score limits).
Fixed here:
- SH8: the Weekly Gauntlet button ignored `areCardsReady`; it now waits for the cards like the other modes.
- SH11: `iap.order()` stayed "busy" for the whole session on a purchase the store left pending; it now gives up after two minutes (a late finish still reaches the listeners that grant it).
- SH12: keybindings saved the full materialised map, so a default added later never reached players who changed one key; only changed actions are stored now.
- UI M9: native `confirm`/`prompt` in destructive flows (delete data, delete login everywhere with the type-DELETE step, leave group, remove friend, block, delete post, leave cohort, end exam) replaced by the in-app dialogs (`confirmDialog`/`promptDialog`); the player report prompt too.
- Backend a8 and a9: only a pending invite can be answered or cancelled; a friend request can only be answered `accepted` or `declined`, never put back to pending.
- Backend b12 follow-up: `submit_score` applied its 20 second flood rule per player; it is now per player and mode, like the trigger.
Left as is: B9 and Settings M5 (the archived Classic heroes and vehicles are hidden by design while `ARCHIVE_CLASSIC` is on; owners keep them), UI M7 (deselect all reads as all subjects on purpose), Settings M6 (the offline manifest is generated by the build; not re-checked), 3D mediums on shared geometry and materials (items 20 to 22), B5/B11 (dead code and shared-asset disposal, no production caller), SH13 to SH16, SH19 to SH23 and the Lows.

## Fourth pass (Nov 29, after the approval rule was lifted)
Fixed: Part 2b item 4 sub claim (`characters/surgeon.glb` was in the staffed gurney list but is not shipped; removed, and a test now checks every staff model file exists), Settings M3/M4 (a rejected checkout call or offline pack download no longer leaves the button dead; the checkout button resets when a browser Back restores the page).
Checked and already fine: Bundle 4 A5 (obstacles are placed in any lane on purpose and carry no answer information), A8 (the reconcile tool expands the dispute), the Orion pickup item 2 (the streak chip and goal names already start with the visible text), SH13, SH16, the FSRS missing-difficulty case, the Anki and import Lows, the single master volume use.

## Pickup note report-backs (Nov 29)
- F2 daily reward: coins are credited (`storage.addCoins`) before the dialog is scheduled; the dialog shows the login streak (`loginStreak`, a separate counter from the study streak), not the study streak. Matches the design.
- F8 locker dots: `newlyAffordable` over `LOCKER_ITEMS` flags nothing at 0 or 100 coins and 9 items at 500 (hats, trails, gear, clothing, a buddy), all unowned coin items. Archived, delisted and money-only items (price set to 0) are never flagged. No offending item id found; a wrong dot would come from the saved `lockerSeen` list, not the logic.
- F14 report export: a report is stored in `cardReports` (`addCardReport`, covered by a new test) before the server send, and the export reads that list. The export gave no feedback after saving; it now toasts like the backup does.
- Q16: the `explanations` gate (8 a day) is called in one place, `UI.showFeedback` (ui.js), for a miss in Study mode and the tutorial. Flashcards (`uistudy.js`) and the end-of-run review show the teaching point and the why text with no gate call, so the free cap does not apply there. The gate decision is the owner's.

## Unverified items settled against the code (Dec 13)
- Part 2b item 13 (a jump plus slide pair at obstacle spacing): the engine spaces obstacles that come together by `max(OBSTACLE_SPACING, min(17, jumpArcLength(speed) + 3))` (`engine.js` `_transitionToNextEncounter`). The jump arc is under 14 units until the run is going faster than about 12 units a second, which the default speed ramp only reaches after hundreds of questions; the speed is capped at 18.75, and a slide pressed in the air drops the runner at once. The only way to pass the cap is a custom speed ramp (an unranked run). No change.
- Part 4a M10 sub item (ranked guest flow calls `hostGame` then `joinGame` on one client): `joinGame` begins with `this.disconnect()`, which closes the room that was opened for the search, so the two never stack. No change.
- Part 5 Design 1/2 (does the ranked backend reject custom-rule or implausible runs): no. `ranked_report(p_match, p_outcome)` takes only `win`, `loss` or `draw`; the server never sees the rules or the score. Both sides' reports are cross-checked in `ranked_try_settle`, and a match where only one side reported is settled on that one report after 90 seconds (`ranked_settle_stale`). That is the known design limit of client-reported ranked results. Ranked is hidden behind `FEATURES.rankedMatches`, so it is not live. Revisit before release.

## Last three unverified items, and the ranked decision (Dec 14)
- L-Tip3 (tip jar "You have not been charged" for a pending store purchase): real. `iap.order()` now gives up on a pending purchase with `error: 'pending'`, and the tip sheet and the Pro paywall said "not charged" for it. Both now say the store is still processing it (`js/tipui.js`, `js/proui.js`); a plain failure keeps the old line. Test: `tests/unit/tipui.test.js`.
- The tip sheet also said "Dx Dash is free and always will be", a promise of perpetual availability the Terms deliberately avoid. It now says "Dx Dash is free to play."
- L-Tut3 (Skip tap racing the tutorial account form's 600 ms advance): not a defect. `next()` returns when `closed` is set and `finish()` clears the timers; at worst the page advances under the "are you sure" box.
- Design 3 (restored backup against cloud sync): settled earlier by `importBackup` calling `onChange`: the restore is dirty, so `decideSync` either pushes it or, if it is poorer than the cloud copy (`isPoorer`), asks which save to keep.
- Ranked custom-rule decision. The server cannot verify rules, because it never sees a run. The real defences are (1) the client: competitive modes ignore personal rules (`CUSTOMIZABLE_MODES` excludes them) and multiplayer starts at speed 1 (`launchRun`), now pinned by tests in `rules.test.js`; and (2) the server making cheating pay nothing: `ranked_find_match` now refuses a guest (an anonymous sign-in is free and unlimited, so it was the farming route), and `ranked_try_settle` stops moving trophies from the sixth settled match between the same two accounts inside 24 hours (win trading; the match is still recorded). The ranked button shows guests a "needs a free account" message instead of opening a room. SQL tests in `database.test.js`. The one-report stale settlement (90 seconds) is kept: it is how a player whose opponent walks away still wins.
  Deployment: re-run `database/schema.sql` (then `lockdown.sql`, then `audit.sql`, which must return no rows) in Supabase. Nothing changes for players until that is done; ranked itself stays hidden behind `FEATURES.rankedMatches`.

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
- 20 title taps: closed. the operator ruled it stays as an easter egg (100,000 coins, once per profile, like the Konami code). No change.

## Still to check (not started)
The rest of the verified list in the handoff, in this order: Pro H2/H3 and Settings H1/H2 (restore and reset against cloud), SH1 to SH9 (multiplayer), the Backend a/b SQL items (scores write path, invites/friends update policies, `restore_backup_save`, group ownership), the 3D/monster items, and the supplementary Bundle 3/4 items (refunds and subscriptions, A2/A3/A4/A5). The Play screenshot findings and the ORION_PICKUP report-back items are for Orion and the capture pipeline.

## Blocked on the operator (not started, per the handoff)
Sandbox purchase policy (backend b item 4, supplementary H4), "Delete my Dx Dash data" and purchases, the "3-Month" pass naming, the store preview video, and the "Real board style questions" / Anki-algorithm wording checks.
