# Dx Dash architecture brief

Written Dec 4, 2026 for AI agents that review or change this repository in slices and never see the whole codebase at once. It records what a reviewer cannot infer from one file: how the pieces fit, why they are where they are, which rules must not be broken, and which traps have already cost time.

How to use it:

- Read sections 1 to 3 once. Then jump to the section for the slice you are touching, and always read section 11 (contracts) and section 13 (gotchas) before changing anything that persists data, touches money, or touches the database.
- This file describes the code as of the date above. File names, function names and field names are given so you can verify them with a search. If something here disagrees with the code, the code wins; fix this file in the same change.
- `architecture.md` in the repository root is an older document (version 1.0.0, written to coordinate parallel implementation agents). Its principles in sections 2.x still hold and are summarised in section 11, but its file ownership rules, "Agent N" notes and phase plans are history. Treat `docs/architecture-brief.md` as the current map and `architecture.md` as background.

---

## 1. What the app is

Dx Dash is an exam-prep game for US medical licensing (USMLE and COMLEX). A player runs down a 3D track; each "gate" is a clinical case, three answers are three lanes, and running through a lane answers it. The same card database also drives flashcards, a timed exam simulation, a daily set, shared challenges and head-to-head multiplayer.

- Operator and brand in repository files: **PathoMnemonic** only. Never put a personal name in any repo file.
- Stack: plain JavaScript (ES modules), no UI framework, Three.js for the 3D scene, Vite build, Vitest (jsdom) for unit tests, Playwright for end-to-end tests. About 60,000 lines in `js/`, about 200 unit test files, about 1,800 unit tests.
- Targets: the website (GitHub Pages, also installable and offline-capable), an Android app and an iOS app (Capacitor wrappers around the same web build).
- Backend: one Supabase project (Postgres with row level security, Auth, Edge Functions) plus Stripe for web payments, and Google Play Billing / Apple StoreKit for phone payments. The Supabase project and its sign-in are **shared with other apps** (see 6.1). The game works fully with no backend (guest play, no account, no network).
- App id: `com.pathomnemonic.dxdash` (also the deep-link scheme `com.pathomnemonic.dxdash://auth`).
- The `old_game` schema and the older `buzzword-dash` repository belong to another, frozen codebase. Nothing in this repo may touch them.

### Coding style that is deliberate

- `var`, function expressions, and `function` declarations everywhere (the ESLint config says so: `no-var` and `prefer-const` are off on purpose). Do not convert files to `let`/`const`/arrow style "while you are there": it creates large diffs and hoisting risk.
- ESLint runs with `--max-warnings 0` (a warning fails CI). Unused variables must be removed or prefixed with `_`.
- `npm run typecheck` runs `tsc --noEmit` and a second pass over a short list of files in `tsconfig.checked.json` with `checkJs: true`. Files on that list (`errors.js`, `cloudsync.js`, `ranked.js`, `progress.js`, `leagues.js`, `challenge.js`, `rules.js` and a few more) must keep their JSDoc types accurate; everything else is untyped JavaScript.

---

## 2. Repository map

Top level:

| Path | What it is |
| --- | --- |
| `index.html` | The single page. Holds every screen's skeleton (`#screenHome`, `#screenStats`, `#screenShop`, `#screenQuests`, `#screenProfile`, `#screenSettings`, `#screenCardBrowser`, `#screenMyCards`, `#screenCardEditor`, `#screenImportExport`, `#screenPostRun`, `#screenLeaderboard`, `#screenExam`, `#screenFlashcard`, `#screenCohorts`) and the overlays. The build injects the Content-Security-Policy meta tag into its `<head>` (see 10.2). |
| `js/` | All application code (section 2.1). |
| `css/` | `style.css` (variables, base, components) and `arcade.css` (the themed look, tablet and landscape layouts). Fonts in `css/fonts`. |
| `public/` | Copied as-is into the build: `sw.js` (service worker), `remote-config.json`, `privacy.html`, `terms.html`, `delete-account.html`, `manifest.webmanifest`, `decks/` (open decks), `models/` (GLB files), `portraits/`, `landing/`. |
| `database/` | The Postgres scripts, run by hand in the Supabase SQL editor (section 5.2). |
| `supabase/functions/` | Three Edge Functions (`pro-checkout`, `stripe-webhook`, `iap-verify`) and `_shared/` modules they import. These are Deno, not browser code. |
| `tests/unit`, `tests/e2e`, `tests/fixtures` | See section 10.5. |
| `tools/` | Node scripts: card validation and leak audits, CSP builder (`csp.mjs`), preflight, asset generators, screenshot and capture helpers, Stripe reconcile tools, soak/chaos/fuzz tools. |
| `android/`, `ios/`, `ios-config/`, `codemagic.yaml`, `capacitor.config.json` | Native shells. The iOS project is generated in CI (`codemagic.yaml`, `.github/workflows/ios.yml`); `ios-config/` holds the privacy manifest and entitlements it copies in. |
| `store/`, `assets/store`, `social/` | Store listing text, screenshots and social content. Not code. |
| `docs/` | Operating documents (see section 15). |

### 2.1 `js/` module map

Group by responsibility. A file's own header comment (the first lines, "name.js — what it is") is the quickest way to confirm a role.

**Composition and screens**
- `main.js` — the composition root. Owns the one animation loop, game start/finish wiring, engine event routing, boot order, deep links, Pro/account wiring, multiplayer and ranked screens' glue. Almost every cross-module flow ends up here.
- `ui.js` — the main UI controller (`ui` singleton, `UI` class): `show(screenId)`, `goBack()`, Home rendering, toasts, overlays, the daily login reward. Large parts of it live in companion files that attach to `UI.prototype` (see 3.3): `uihome.js`, `uipostrun.js`, `uisettings.js`, `uistudy.js`, `uibrowse.js`, `uiprofile.js`, plus `uihelpers.js` (focus traps, `confirmDialog`, `promptDialog`, `debounce`, `localDateKey`).
- `dom.js` — the safe DOM toolkit (`createElement`, `setText`, `clearElement`). The only sanctioned way to build UI from data.
- `tutorial.js`, `tutorialrun.js`, `tutorialexit.js`, `tour.js`, `tourdata.js`, `lessons.js`, `firstweek.js` — onboarding.
- `statsview.js`, `streakcalendar.js`, `rewardsui.js`, `attentiondots.js`, `discoverydots.js`, `lockerdots.js`, `profilecorner.js`, `profileicons.js`, `tabswipe.js`, `fitscreen.js` — screens and small UI systems.

**Game (3D runner), under `js/game/`**
- `engine.js` (the `game` singleton, class `GameEngine`) with companions `enginedefs.js` (enums and constants: `GAME_STATES`, `GAME_MODES`, `RUN_END_REASONS`), `engineencounter.js`, `enginerunend.js`, `engineexam.js`, `enginevisuals.js`.
- `gates.js` (card selection `getCardPool`, `pickCard`, `createDailyOrder`, gate meshes), `flashcardmode.js` (flashcard sessions), `input.js`, `player.js`, `homecharacter.js`, `preview.js` (Locker preview, its own renderer), `track.js`, `scenery.js`, `obstacles.js`, `hazards.js`, `monsters.js`, `exammonster.js`, `powerupfx.js`, `trails.js`, `skins.js` (maps), `maps/*.js` (one file per map), `shopdata.js` (Locker items, quests, achievements), `modelcatalog.js` (the 3D characters and monsters, GLB file names), `quality.js` (adaptive graphics tiers), `postfx.js`, `mapkit.js`, `props.js` and other scene helpers.

**Data and persistence**
- `storage.js` — the save (`storage` singleton). Section 4.
- `sanity.js` (shape checks), `backup.js` (backup file build/restore), `nativebackup.js` (second copy in phone file storage), `cloudsync.js` (account sync), `cardstore.js` + `customcards.js` (the player's own cards, IndexedDB), `deckcache.js` (offline copies of shared decks).
- Cards: `cardmeta.js` (constants, `SUBJECTS`, `CONTENT_VERSION`), `cardhub.js` (the app's live view: `CARDS`, `CARD_BY_ID`, `loadCards`, `setLibraryUnlocked`, `seededPool`), `cards.js` (loads and validates `js/cards/*.js`, computes `BUILT_IN_CARD_POOL_HASH`), `cards/<subject>.js` (about 3,000 built-in cards, one chunk per subject), `freecards.js` (the 300 free card ids, **frozen**), `cardschema.js` (validation and normalisation), `cardleaks.js` (answer-leak checks), `cardsarchive.js` (an old archive, not imported by the app and excluded from lint).
- Study logic: `fsrs.js` (spaced repetition), `studystreak.js`, `studyplan.js`, `readiness.js`, `interleave.js`, `exam.js`, `explain.js`, `progress.js` (levels, XP, daily reward track), `rules.js` (custom run rules and what makes a run "ranked").
- Importers: `ankiimport.js`, `ankinotes.js`, `ankitags.js`, `ankifilterui.js`, `apkg*.js` (Anki package reading in a Web Worker), `importguide.js`, `opendecks.js`, `opendecksui.js`.

**Accounts, money, social**
- `leaderboard.js` — the Supabase client wrapper and almost every server call (`leaderboard` singleton). `leaderboardui.js`, `accountui.js`, `friendsdom.js`, `feedui.js`, `sharing.js` are its screens.
- `authproviders.js`, `applenative.js` — sign-in options and the native Apple sheet.
- `pro.js`, `proconfig.js`, `proui.js`, `iap.js`, `premium.js`, `tipjar.js`, `tips.js`, `tipui.js`, `tipconfig.js` — Pro, purchases, tips.
- `multiplayer.js` (PeerJS transport and match protocol), `ranked.js` + `rankedui.js`, `leagues.js`, `challenge.js` (link-based challenges), `cohorts.js` + `cohortsui.js` and `discoveryui.js` (built, hidden by flags), `referral.js`, `pushshare.js`, `pushshareui.js` and `pushshare/` (push, share cards, local notifications: a shared "foundation" client reused by sibling apps).

**Platform, telemetry, plumbing**
- `native.js` (`isNative`, `getNativePlatform`, deep links, back button), `platform.js` (copy, share, save-file that work in browser and app), `publicurl.js` (links to put in front of friends), `tts.js`, `reminders.js`, `review.js`, `battery.js`, `offline.js`, `offlinepack.js`, `swregister.js`, `chunkrecovery.js`.
- `errors.js` (central error reporting), `monitoring.js` (optional Sentry and PostHog, consent gated), `analytics/` (first-party analytics, section 9), `remoteconfig.js` (kill switch and Pro/analytics config), `features.js` (build flags).
- `audio.js`, `theme.js`, `flavor.js` (copy lines), `charactervoices.js`, `companions.js`/`palui.js` (shelved study buddy), `capture.js` (screenshot mode, never in shipped builds).

---

## 3. Runtime architecture

### 3.1 Boot order (`js/main.js`)

`start()` runs `init()` after `customCards.init()` (so every screen can read the player's own cards synchronously). In `init()` the order matters:

1. `loadCards()` starts in the background (the built-in cards are about 2.6 MB; `CARDS` is empty until `buzzword:cards-ready` fires, so anything needing cards calls `loadCards()` or checks `areCardsReady()`).
2. `storage.load()` (migrations, invariants, recovery offers), native backup check, `loadRemoteConfig()`, `storage.checkDailyReset()`, theme refresh.
3. WebGL probe and engine setup (the app must keep working without WebGL), `installGlobalErrorHandlers()`.
4. Pro: `registerProProducts()` runs **before** the store starts (the tip jar and Pro share one store connection), then `refreshPro()`, `probeSellable()`, `probeTipJar()`.
5. `ui.init()`, then optional monitoring (`monitoring.js`, production only, consent gated).
6. Boot splash is removed in a `finally`, so a failing init never leaves it up.

Cards are not ready at step 1's end. Several bugs came from code that ran at init and assumed `CARDS` was filled (challenge links hashing an empty pool, the Gauntlet button). Always guard with `areCardsReady()` and the pattern `loadCards().then(function () { retry(); })`.

### 3.2 One render loop, one engine, events out

- `main.js` owns the single animation loop and calls `game.update(dt, now)` and `game.render()`. The engine and the Home scene never start their own loops. The Locker preview (`game/preview.js`) is the one exception: it has its own renderer and canvas.
- `game` (`engine.js`) is a state machine: `GAME_STATES` = idle, preparing, countdown, playing, paused, dying, continue_prompt, finishing, ended, disposed. Transitions go through `_transition()`, which refuses illegal ones.
- The engine **emits semantic events** through `_emit(type, payload)` to one sink: `encounter_started`, `encounter_resolved`, `answer_locked`, `coin_collected`, `damage_taken`, `death_started`, `continue_requested`, `continue_applied`, `run_started`, `run_ended`, `powerup_collected`, `monster_caught`, and so on. It does not play sounds, vibrate, edit the DOM, count quests, submit scores or send network messages. `main.js` receives each event and dispatches it to audio, UI, multiplayer and storage.
- Game modes (`GAME_MODES`): endless, study, weakness, daily, challenge, tournament (the weekly Gauntlet), versus, mp_highscore, mp_suddendeath, mp_race, timed_practice. Run end reasons are `RUN_END_REASONS`.
- A run starts with `game.start(options)` (called from `launchRun` in `main.js`): `PREPARING`, `_buildRules()` (rules first, because `_resetRunState()` reads the pace from them), `_resetRunState()`, environment build, `beginCountdown()`, then `go()` to PLAYING.
- A run ends in `enginerunend.js` `_endRun(reason)` (idempotent through `_runEnded`), which builds a canonical summary and emits `run_ended` once. `main.js` calls `storage.finalizeRun(summary)` exactly once (section 4.4).

### 3.3 UI controller and companion files

`ui.js` is large. Method groups were moved into companion files (`uihome.js`, `uipostrun.js`, `uisettings.js`, `uistudy.js`, `uibrowse.js`, `uiprofile.js`) that export an object of methods and are attached with `Object.assign(UI.prototype, ...)`, so `this` is the same instance. Rules:

- Companions import from `uihelpers.js`, `dom.js`, storage and other modules, never from `ui.js` (import cycle). The same holds for engine companions: they import `enginedefs.js`, never `engine.js`.
- A method defined in a companion is called as `this.method()`; a bare `self` that is never assigned is the classic bug in this layout (several `self is undefined` bugs were fixed; ESLint cannot see them). When you move or add a method, re-check every `self`/`this` it uses.

### 3.4 Navigation

- Screens are `<div class="screen" id="screenX">` elements; exactly one has class `active`. `ui.show(id)` removes `active` from all and sets it on one; it also runs side effects for the screen being left (clearing Locker red dots and marking badges seen) and gates (`requireGate('browse_cards')` etc. for Pro features) before showing.
- `ui.goBack()` returns `false` on Home (so the Android back button can leave the app). `_parentScreen(id)` decides the parent. Inside Settings, `_settingsSection` makes back return to the section list first.
- The bottom bar and `tabswipe.js` move between Stats, Locker, Home, Quests and Profile. Other screens get a Back button added by `_addBackButtons()`.
- Overlays and sheets (`.sheet-overlay.active`, `#multiplayerOverlay`, `#reviewOverlay`, `#dailyReward`, `#tourOverlay`, `#tutorialOverlay`) are not screens. Many things (daily reward, prompts, tab swipe) check for them before acting; when you add an overlay, add it to those checks (`tabswipe.js`, the daily reward `show()` in `ui.js`).
- Android back (`handleNativeBack` in `main.js`) closes things in a fixed order and only leaves the app from Home. Escape does the same job on the web (`_bindGlobalEscapeKey` in `ui.js`); the continue prompt treats Escape as "No", and the multiplayer overlay runs its close handler (which cancels a ranked search).
- Destructive choices use the in-app `confirmDialog`/`promptDialog` from `uihelpers.js`, never `window.confirm`/`prompt` (browsers and web views can suppress them). A few native dialogs remain in `main.js` (a `window.prompt` fallback to copy a challenge link, and the `confirm` for an incoming match invite); do not add new ones, and convert those if you touch them.

### 3.5 Cross-module signalling

Modules decouple through DOM `CustomEvent`s on `document` (or `window` for cards): `dx:coins-changed`, `dx:pro-changed`, `dx:library-changed`, `dx:items-granted`, `dx:items-revoked`, `dx:profile-changed`, `dx:profile-opened`, `dx:theme-changed`, `dx:home-shown`, `dx:controls-changed`, `dx:reminders-changed`, `dx:keys-changed`, `dx:diagnostics-changed`, `dx:attention-changed`, `dx:pro-gate`, `dx:ranked-updated`, `dx:exam-finished`, `dx:data-refreshed`, `buzzword:cards-ready`. Single-slot callbacks also exist and are a trap: `storage.onChange` (cloud sync) and `storage.onSaved` (native backup) hold exactly one function each. A second consumer silently replaces the first.

### 3.6 Errors

- `errors.js`: `reportError(error, { system, operation, recoverable })` is the one entry point. It logs, notifies listeners (`addReportListener`, used by `monitoring.js`), shows a friendly message when `recoverable` is false, and forwards a capped, de-duplicated, anonymous report only when the player opted into diagnostics (`setDiagnosticsSink`). `showUserError` shows toasts/banners. `requireSupabaseSuccess` turns a Supabase `{ error }` result into a thrown error.
- Never swallow with an empty `catch` unless the comment says why it is safe (storage quota, optional plugin). Promise chains in click handlers need a `.catch` that restores the button state (several buttons stuck on "Downloading…" before).
- `installChunkRecovery` handles a stale cached app (a dynamic import failing after a deploy) by telling the player to reload.

### 3.7 Theming and look

- Colours are CSS custom properties on `:root` in `css/style.css` (`--bg-*`, `--accent-*`, `--text-*`). `theme.js` computes the palette per 3D world and time of day (`paletteFor`, `pickTheme`) and `main.js` `refreshTheme()` writes it and `data-theme-name` on `<html>`. Setting `uiTheme` = `surprise` rerolls the world every run or four minutes; `dx:theme-changed` forces a refresh.
- Accessibility switches are real code paths, not cosmetics: `colorblindMode`, `reducedMotion` (the in-app setting wins over the OS setting in `prefersReducedMotion()`), `dyslexiaFont`, `handedness`, `relaxedPace`, `nightMode`. When you add a visual signal, check it against `colorblindMode` and `reducedMotion`.
- Tablet and landscape layouts live in `css/arcade.css` media queries; `tests/e2e/devices.spec.js` covers a list of phone, foldable, tablet and desktop sizes.

---

## 4. Data model

### 4.1 The save (`js/storage.js`)

One JSON document in `localStorage`, owned by the `storage` singleton.

- Key: `buzzword_dash_v1@<slug>` where the slug comes from the build base path (`storageKeyFor(import.meta.env.BASE_URL)`; `/` gives plain `buzzword_dash_v1`). Every site on one host (`github.io`) shares browser storage, so each deployment files its save under its own path. `LASTGOOD_KEY` (`<key>_lastgood`) is a second copy of the fullest save this device has had; `<key>_newer` and `<key>_damaged` hold saves kept aside from a newer schema or a corrupt parse.
- `SCHEMA_VERSION = 2`. `DEFAULTS` is the canonical shape. Top-level sections: `settings`, `progression`, `cards`, `profile`, `social`, `history`, `idempotency`, plus legacy top-level booleans (`firstRunComplete`, `konamiUsed`, `titleTapsUsed`).
  - `settings`: filters (`selectedSubjects`, `selectedExams`, `selectedQuestionTypes`, `selectedSources`, `selectedYears`, `highYieldOnly`), audio levels, accessibility, graphics (`quality`, `batterySaver`), `uiTheme`, `keyBindings` (only changed actions), `disabledPowerups`, `speedRamp`, `hazardsOff`, `monsterOff`, `relaxedPace`, `preferredMap`, `dailyGoal`, `reminders`, `sendDiagnostics` (opt-in crash reports), `shareRuns`, `scoreBests`, `promptState`, `explored`, `lockerSeen`, `avatarColors`, `modelColors`.
  - `progression`: `coins`, `totalCoinsEarned`, `xp`, lifetime counters (`totalEncounters`, `totalCorrect`, `totalWrong`, `totalCardsStudied`, `bestScore`, `bestStreak`, `perfectRuns`, `continuesUsed`, `totalPlayTimeMs`), streaks (`studyStreak`, `bestStudyStreak`, `lastStudyDate`, `dailyStreak`, `loginStreak`, `lastLoginDate`, `streakShields`), `ownedItems`, `equipped` (slots: monster, skin, hat, trail, gear, clothing, pal), `achievements`, `questState`, `questPicks`, `questCompleteDays`, `paidItems` (`{ uid, ids, missing }`: premium items the server says were bought), `proGiftItem`, and one-time migration flags (`premiumKept`, `monsterDefaultSeen`, `modelIntroSeen`).
  - `cards`: `cardStats` (per card, includes FSRS memory), `subjectStats`, `disabledCardIds`, `cardReports`.
  - `history`: `completedRunIds`, `completedFlashcardSessionIds`, `completedExamIds`, `recentRuns`, `examResults`, `calendarData`, `dailyCounts`, `dailyCorrect`, `dailyGoals`, `weeklyClaims`.
  - `idempotency.progressionEventIds`.
- Access is through `storage.get(key)` and `storage.set(key, value)`, which resolve a **flat key** by searching `settings`, then `progression`, then `cards`, `profile`, `history`, then a list of compatibility cases (`coins`, `dailyDone`, `loginStreak`, ...). Consequences:
  - Flat key names must be unique across sections. A new key that collides with an existing one in an earlier section silently reads and writes the wrong thing.
  - `set()` of an unknown key is **ignored** (it returns without saving). To add persisted state you must add it to `DEFAULTS` (and, if it is not a settings or progression field, add `get`/`set` cases).
- `load()` runs `deepMerge(stored, DEFAULTS)`: keys not in `DEFAULTS` are **dropped** on load, and a stored value of the wrong type falls back to the default. A default of `{}` is a free-form map and keeps everything stored in it. So: every new field, and every one-time migration flag, must be listed in `DEFAULTS` or it is forgotten at the next load (the `DEFAULTS.progression` comment says this).
- `_ensureInvariants()` runs after every load: it repairs shapes, grants the always-owned items (the study pals and `avatar_classic`), moves archived equipped items to defaults, applies one-time migrations, and re-derives achievements. Anything granted here is granted on every load, including loads of a hand-edited backup, so grants here must never convert an attacker-controlled field into a paid item (see 11.9).
- `save()` is synchronous (`JSON.stringify` into `localStorage`). It refuses to overwrite a save written by a newer schema (`_protectNewer`), keeps the previous fuller save aside before an empty save replaces it (`hasProgress`, `richness`, `keepAsideIfFuller`), snapshots a lived-in save at most every 10 minutes, then calls `onSaved` and `onChange`. A quota failure is recorded with `_problem('quota')`, not thrown.
- Reset: `storage.reset(scope)` with scopes `progress`, `settings`, `custom_cards`, `identity`, `all_local`. A progress reset deliberately keeps `proGiftItem` (the one-time Pro gift) and `settings.firstRunAt`.

### 4.2 Cards

A card is a plain object, for example:

```
{ id:"ne001", subj:"Nephrology", bw:["Child","Periorbital edema","Hypoalbuminemia","Foot process effacement on EM"],
  ans:"Minimal Change Disease", d:["Membranous Nephropathy","FSGS"], tp:"…teaching point…",
  ww:{"Membranous Nephropathy":"why wrong","FSGS":"why wrong"}, exams:["step1",…], baseDifficulty:1,
  questionType:"buzzword_dx", source:"pathology", tags:[…], pearls:[…] }
```

- `bw` are the clues ("buzzwords"), `ans` the answer, `d` exactly the two distractors, `ww` is keyed by the **exact distractor text**, `tp` the teaching point. Custom and imported cards also carry `ak` (an import key for de-duplication), `deck`, `attr`, `sref`, `source`, `enabledModes` (`['flashcard']` for cards with placeholder distractors).
- Rules enforced by tests and tools (`npm run validate:cards`, `tools/audit-leaks.mjs`, `tests/unit/cardcount*`, `cardquality*`): at least 3 clues; total clue text at most 260 characters per card; no fragment-style clues; **no clue may leak the answer** (a strict rule: distinctive answer words, including generic ones, may not appear in clues); the ww keys must match the distractors; subject must be one of `SUBJECTS` in `cardmeta.js`. Changing clue text can break the leak audit in surprising ways ("advanced", "hand" words have tripped it).
- `js/freecards.js` (the 300 free ids) is generated and **frozen**: never edit or regenerate it. Free-tier fairness and the shared Daily/Challenge pools depend on it. `cardhub.seededPool()` returns the free cards only, so every player (free or Pro) gets the same cards in shared, seeded modes.
- `cards.js` validates and normalises each card at load without mutating the originals, drops invalid cards with a console warning, and computes `BUILT_IN_CARD_POOL_HASH` (used to make sure two multiplayer peers hold the same content) and `CONTENT_VERSION` (`cardmeta.js`).
- Custom cards (`customcards.js` + `cardstore.js`): the player's own and imported cards live in IndexedDB (up to about 100,000), mirrored in memory so reads are synchronous; localStorage is the fallback. Ids look like `custom_<stamp>_<n>_<i>`. `customCards.update()` keeps stored fields the editor does not render (`ak`, tags, deck, attr, sref, source, enabledModes). Custom cards stay on the device unless the player shares them, ride along with the cloud save only below a size cap (`MAX_CARDS_SYNC_BYTES`, 450 KB), and are never part of seeded shared pools.

### 4.3 Progress, rewards, items

- Level and XP: `progress.js` (`levelFromXp` returns an object `{ level, ... }`, not a number). Daily login reward: `ui.checkDailyLoginReward()` credits coins first, then shows the dialog; the login streak (`loginStreak`) is separate from the study streak (`studyStreak`, any day with one card answered).
- Locker items: `shopdata.js` defines `SHOP_ITEMS`, `LOCKER_ITEMS` (what the Locker may sell: archived and delisted items filtered out), quests (`QUESTS`, `QUEST_IDS`) and achievements. Quest ids are stored in saves and cannot be renamed even if a title and target change. The old blocky characters are archived (`ARCHIVE_CLASSIC = true`, `isArchivedItem`): hidden from the Locker, still owned.
- Money items: `premium.js` lists items sold for real money. With the backend on (`FEATURES.backend`), each such item's coin `price` is set to 0 at module load (`coinValue` keeps the old value), so coin-based code (red dots, affordability) never picks them up. `supabase/functions/_shared/premium.js` is the server's copy of the same list; **the two must be kept in step by hand**.
- Spaced repetition: `fsrs.js` with `cards.cardStats[id]` holding memory; `targetRetention` and a freshness weight (`cardFreshnessWeight`) shape what the next run shows.

### 4.4 Finalisation transactions (the only writers)

- `storage.finalizeRun(summary)` is the only API allowed to persist a finished or abandoned runner session (play time, cards studied, encounters, correct/wrong, best score and streak, daily completion, streaks, quests, achievements, multiplayer totals, per-card stats). It is idempotent by `summary.runId` (`history.completedRunIds`). It first passes the summary through `cleanRunSummary`.
- `storage.finalizeFlashcardSession(summary)` (idempotent by session id) and `finalizeExamSession(summary)` (by exam id) do the same for those modes.
- Nothing else (engine, UI, multiplayer) may write those totals. A completed primary flashcard session must be finalised before a missed-card review replaces its result set.

### 4.5 Browser storage outside the save

Not part of the save document (do not move them into it without a migration): `bd_cloud_meta` (cloud sync record, section 6.3), `dx_pro` (cached Pro status), `dx_pro_lib` (Full Library ownership cache, tied to the user id), `dx_pro_use`, trial and pending-payment markers, `dx_remote_config` (last good remote config), `dx_an_*` (analytics id, consent, queue, sessions), `dx_referral_claimed`, `dx_pro_debug` (honoured only in dev/CI builds), plus IndexedDB for custom cards and deck caches. The service worker uses Cache Storage names starting `dx-`.

### 4.6 Backups

- Backup file: `backup.js` `buildBackup(storage, customCards)` (JSON with `app: 'buzzword-dash'` and `data`). Restore goes through `storage.importBackup(text)`, which, with the backend on, **strips premium items the device did not already own**, resets `paidItems`, sets `premiumKept = true` (so the load-time migration cannot grant premium maps from a file), then writes and reloads. A restore calls `onChange`, so cloud sync marks the result dirty and pushes it rather than pulling over it.
- `applyRemoteData(data)` (cloud pull) writes the cloud copy after `_keepAside()`.
- `nativebackup.js` keeps a second copy in the phone's file storage (via `storage.onSaved`), never writes a lighter save over the heaviest it has seen, and forgets on a deliberate progress reset.

---

## 5. Backend

### 5.1 Shape

- One Supabase project. The browser talks to it with the **public anon key** through `leaderboard.js` (`supabase-js` loaded lazily via `loadSupabaseLib`). Everything a player may do is either a row-level-security-protected table access or, for anything with rules, a `SECURITY DEFINER` Postgres function called with `.rpc(...)`.
- `leaderboard._client` is created once (`init()` shares one `_initPromise`; callers that need the user id must await it). A signed-out player is given an anonymous Supabase session (a "guest"); `isGuest()` is true for anonymous or email-less users.
- Edge Functions (Deno): `pro-checkout` (web checkout, billing portal, trial/sync/delete flows, item purchase, Apple token handling), `stripe-webhook` (signature-verified events grant or revoke Pro and items), `iap-verify` (checks Apple/Google purchase proofs with the stores). `verify_jwt = false` in `supabase/config.toml`: each function authenticates itself.
- `pro-checkout` actions: `prices`, `portal`, `apple_token`, `apple_code`, `delete_account`, `delete_everywhere`, `subscription`, `sync`, `capabilities`, `item`, `checkout`. Client side: `leaderboard.proFunction(action, extra)`.

### 5.2 The SQL scripts (`database/`), run by hand, in this order

`schema.sql`, `policies.sql`, then the ones in use (`cohorts.sql`, `discovery.sql`, `pro.sql`, `referral.sql`, `analytics.sql`, `analytics_views.sql`, `pushshare.sql` which also needs the shared push foundation migration run first), then **`lockdown.sql` last**, then `audit.sql`, which **must return no rows**. All scripts are idempotent ("safe to run again"). Re-running them is a manual step: merging a change to a `.sql` file does not change the live database. A function whose return type changes needs `DROP FUNCTION IF EXISTS` first. Where a function is redefined in two files (`claim_referral` in `referral.sql` and `pushshare.sql`; `pro_forget_user`), keep both copies in step; the later file is the live shape.

Tables, by file: `schema.sql` (`player_profiles`, `scores`, `friends`, `friend_blocks`, `match_invites`, `user_reports`, `card_reports`, `study_groups`, `group_members`, `shared_decks`, `activity_events`, `activity_kudos`, `weekly_study`, `content_reports`, `player_saves`, `player_saves_backup`, ranked tables `player_trophies`, `ranked_queue`, `ranked_matches`, `ranked_reports`, feedback and diagnostics tables), `pro.sql` (`pro_entitlements`, `pro_grants`, `pro_items`, `pro_codes`, `pro_redemptions`, `pro_attempts`, `pro_library`, `pro_trials`, `pro_stripe_customers`, `pro_stripe_events`, `apple_tokens`, `pro_store_purchases`), `analytics.sql` (installs, sessions, events, limits, consent counts), `cohorts.sql`, `discovery.sql`, `referral.sql`, `pushshare.sql` (`app_inbox`, `dx_challenges`).

### 5.3 The security model (what must stay true)

- Supabase grants new tables and functions to `anon` and `authenticated` by default. `lockdown.sql` revokes everything and re-opens only short allow-lists; `audit.sql` verifies that. A new function or table is closed until it is added to `lockdown.sql`'s lists. Forgetting this either leaves a payment-granting function callable from the browser console, or makes the feature mysteriously 403.
- Row level security is on for every table. Columns are restricted as well: `friends` and `match_invites` allow `UPDATE (status)` only; `player_profiles` has no direct insert or update (writes go through `upsert_player_profile`); `player_saves` cannot be deleted from the app; scores are written **only** through `submit_score` (the direct insert policy was dropped).
- Policy details that were tightened and must not regress: only a pending invite can be answered or cancelled; a friend request can only be answered `accepted` or `declined`, never reset to `pending`; `submit_score` applies range limits and a 20 second flood limit **per player and mode** (the same rule as the `scores_sanity` trigger).
- Server-side authority: Pro, premium items, trials, codes and Apple tokens are written only by service-role code (Edge Functions and `SECURITY DEFINER` functions reachable only by `service_role`). The client can read its own entitlement through `get_my_pro` and similar, never write it. Prices charged are the server's (`pro-checkout` builds the Stripe session from server-side price ids), never the page's.
- Saves: `push_save` is compare-and-set on the cloud timestamp (a stale write is refused and reports a conflict), `force_save` is the explicit "my copy wins" path, `restore_backup_save` brings back the richest earlier save (`player_saves_backup`, keep-richest by `run_count`). A smaller save must never replace a fuller one silently, on the device or on the server.
- Scores, streaks and counts are **client trusted** apart from range limits. Anything competitive that matters is mitigated, not proven (ranked settlement cross-checks both reports). Do not build features that treat a client-reported number as proof.

### 5.4 Deletion (shared project!)

Because the project and its sign-in are shared with other apps, there are two deletions and they must never be confused:

- **Delete my Dx Dash data**: `delete_my_dxdash_data()` (older names `delete_my_account()` and `pro-checkout` `delete_account`): removes Dx Dash rows, cancels any billing Stripe subscription first, keeps the `auth.users` login.
- **Delete my login everywhere**: `delete_my_login_everywhere()` / `pro-checkout` `delete_everywhere`: the same, then deletes the login (and so every app's access). Requires a typed `DELETE`. This path revokes Sign in with Apple first and refuses to delete if Apple cannot be reached. Subscriptions in `active`, `trialing`, `past_due`, `unpaid`, `incomplete` are cancelled; if cancelling fails nothing is deleted.
- Old app builds send `delete_account` meaning "data only"; the function must keep that meaning. Deployment order is documented in `docs/SECURITY.md` (SQL first, then redeploy `pro-checkout`, then ship the app).

---

## 6. Accounts and sync

### 6.1 Identity

- Everyone starts as an anonymous guest (private to Dx Dash). Guests cannot buy, redeem codes, get a trial or sync. "I am new" upgrades the guest **in place** (`linkIdentity`/`updateUser`), so scores, friends and groups stay; "I have an account" signs in to an existing one.
- Providers (`authproviders.js`): Google, Apple, Microsoft by default (`VITE_AUTH_PROVIDERS`), shown only if switched on in Supabase (`onlyAvailable`). Only providers that always return a verified email are offered (an email-less login is treated as a guest). Email links (confirm, reset) and OAuth return through the app link `com.pathomnemonic.dxdash://auth` on phones (`native.js` `getAuthRedirectUrl`, `parseAuthLink`).
- iOS: `leaderboard.signInWithProvider('apple')` uses the native sheet (`applenative.js`, `signInWithIdToken` with a hashed nonce) for an existing account; guest linking, the web and Android use the browser OAuth flow. The Apple one-time code is sent at once to `pro-checkout` `apple_code`, which exchanges it (client id = the bundle id) and stores a revocable refresh token marked `ios:`; web logins store theirs through `apple_token` (client id = the Services ID). Revocation at deletion picks the client id by that marker (`revokeTarget` in `supabase/functions/_shared/applesignin.js`).
- Auth state changes arrive through `leaderboard.onAuthEvent`; listeners are deferred with `setTimeout` so they never run inside the Supabase auth lock.

### 6.2 What an account holds

`player_profiles` (name, picture, badges, visibility), `scores` (best per mode and season), `player_saves` (the cloud copy of the save), friends, groups, feed activity, Pro entitlement and purchases, analytics are **not** linked to the account (an install id only).

### 6.3 Cloud sync (`js/cloudsync.js`)

- Guests are never synced. A signed-in non-guest has a `CloudSync` that pushes shortly after changes (`PUSH_DELAY_MS = 15 s`, and when the page is hidden) and reconciles on sign-in.
- The pure function `decideSync({ local, remote, meta, userId, dirty, localCards })` returns `noop | push | pull | adopt | conflict`. The decision uses `summarize()` (answered, coins, best, streak, studied, items), `isFresh()` (a save with no real activity, counting flashcard/exam study, purchases beyond the starter set and own cards), and `isPoorer()` (never swap a bigger save for a smaller one without asking).
- The sync record `bd_cloud_meta` stores `userId`, `remoteUpdatedAt` (the cloud timestamp this device last synced), `cardsSynced` and `localDirty`. `localDirty` is persisted so a relaunch after offline play still knows it holds unsynced changes (without it, the next sync could pull the cloud copy over offline progress).
- Conflicts open a "which save?" dialog (`askConflict`); dismissing defers. `pushSave` sends the last seen cloud timestamp; the server refuses stale writes; the client re-reads and re-decides.
- Large decks: custom cards are included in the sync payload only under 450 KB; a bigger local deck is never replaced by the cloud list (cards merged by id or `ak`); an emptied deck propagates as an empty list once it has been synced before.
- `storage.onChange` is the single hook that marks dirty and schedules a push (see 3.5).

---

## 7. Pro, purchases and gating

- Pro is a subscription (Yearly, 3-Month, Monthly), a one-time Lifetime, or a one-time Full Library (cards only). Free players get the 300 `FREE_CARD_IDS` plus the core game. Prices and plan ids live in `proconfig.js`, `pro.js` (`PRO_PLAN_INFO`) and the stores/Stripe; the server validates Stripe price shape (a lifetime price must be one-time; a pass price must recur at its period).
- `proLive()` is the master test: Pro limits things only when there is a way to pay (the phone store answered with products, or a web payment link exists). A build with no way to pay limits nothing and shows no Pro screens.
- Sources of Pro: the store (read from the store itself via `iap.js`), the server (Stripe, promo codes, school seats, referral credit, granted to the account). `refreshPro()` asks each source and `combineStatus(found, cached, options)` merges them. Rules inside it: the longest `until` wins; freshness is judged **per source** (an answering source never revokes another source's cached Pro); a store answer is not taken back on one "not owned" reply (`STORE_DOUBT_MS`); an unanswered source keeps its last good answer while its paid period runs plus a short grace (`GRACE_MS`, 3 days); a `provenAt` in the future is clamped to now.
- The result is cached in `dx_pro` so Pro works offline; `isPro()` reads the cache. `dx_pro_lib` caches Full Library ownership and is cleared with the server Pro on sign-out or account change (`forgetServerPro`).
- Gates: `GATE_FEATURES` in `proconfig.js`, enforced by `requireGate(feature, { record, passive })` / `checkGate`. A gate is `open`, `locked`, or `{ limit, per: 'day'|'week'|'total' }`. The remote config can change them. `requireGate('explanations', …)` (8 a day free) is called in one place only (`ui.showFeedback`); Flashcards and the end-of-run review show explanations ungated.
- Phone purchases: `iap.js` wraps `capacitor-plugin-cdv-purchase`. `order()` gives up on a pending purchase after two minutes (a late finish still reaches `onFinished` listeners that grant it). Receipts are verified by `iap-verify` (`VITE_IAP_VERIFY=1` turns the check on in a build). Web purchases go through Stripe Checkout; the app polls for a pending payment (`waitForWebPayment`, `markPaymentPending`).
- Premium items (heroes, maps, trails, a monster) are one-time purchases gated by `FEATURES.lockerItems` and `itemsAvailable()`; ownership is the server's `paidItems` list reconciled into `ownedItems` (`storage.notePaidItems`, `reconcilePaidItems`, `_takeBack` for refunds). The client never decides a premium item is owned from a file or a favourite setting.
- Stripe webhook events handled: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `charge.refunded`, `charge.dispute.*`. Refunds and lost disputes revoke (`chargeReturned` in `_shared/billing.js`; a dispute must arrive **expanded**, an id alone counts as returned). Grants never shorten an existing period.
- Dormant by flag: `FEATURES.pro` ("on in the build") or `"pro": {"enabled": true}` in `public/remote-config.json`. Today the remote file turns it on.

---

## 8. Multiplayer, ranked, challenges, social

- Versus and the mp_* modes use PeerJS (WebRTC through the public PeerJS signaling server) from `multiplayer.js`. `MP_PROTOCOL_VERSION = 3`; every message and config carries it and a mismatch is rejected. The host's accepted config is authoritative: both peers must agree on the content version and card-pool hash (`hashCardPool`) or the match does not start; the encounter plan (`buildEncounterPlan`) is built from a seed, not `Math.random`. Inbound messages are validated (`validateMatchConfig`) and invalid ones are ignored and reported. A signalling drop reconnects (`peer.reconnect()`) rather than ending the match. Pause is disabled in competitive modes (solo only).
- Rooms are 5-character codes on a public server and the peer's reported result is trusted by the other peer: Versus is for friendly play, not for anything with stakes.
- Ranked (`ranked.js`, `rankedui.js`, `leagues.js`, SQL `ranked_*`): random opponents, trophies, leagues. Matchmaking, reports and settlement are server functions; results are client-reported and cross-checked. Hidden unless `FEATURES.rankedMatches`.
- Challenges: link challenges (`challenge.js`, hash in the URL, signed-out and offline friendly: seed + card ids + sender score); server-held friend challenges (`pushshare.js`, `dx_challenges`: an unguessable token resolves to seed and card ids only; the creator's result is revealed after the recipient plays). A challenge's embedded score is client asserted and must never feed a leaderboard. The weekly Gauntlet (`tournament` mode, `isoWeekKey`, `tournamentSeed`) deals the same seeded cards to everyone.
- Social: friends, groups, kudos and a Strava-style feed (`feedui.js`, `sharing.js`, `activity_events`), reports and blocking, shared decks (`publish_deck`, `get_shared_deck`, `deckcache.js`). Hidden behind flags: `cohorts`, `discovery`, `globalLeaderboard`, `studyBuddies`.
- `pushshare.js` and `js/pushshare/*`: push preferences (two opt-in categories, off by default), a spoiler-free result grid and cards that name only the player's pick, referral links (`referral.js`, `?r=<12 hex>`), and a local study-digest reminder (at most one a day). Banned by design and absent: streak-guilt pushes, new-case blasts, Pro-discount pushes, rank-drop alerts.

---

## 9. Analytics, monitoring and privacy

- **First-party analytics** (`js/analytics/`): `index.js` exposes `track` and friends and is safe to call anytime; `core.js` is the engine (consent, queue in `localStorage`, batching, backoff, session rules); `catalog.js` is the **allow-list of every event and property**; `context.js` and `attribution.js` build per-session context and campaign attribution; `instrument.js` hooks the app's storage and runs (`user_snapshot`, run trackers); `backend.js` is the endpoint (`ingest_analytics`); `experiments.js` and the remote config can sample or kill events.
- Nothing is recorded until the player consents (Do Not Track / Global Privacy Control count as no). Only the allow-listed events and properties survive (`cleanEvent`), strings are scrubbed of links and emails. `docs/ANALYTICS.md` is generated from the catalog (`npm run analytics:docs`) and a test keeps them in step. Adding an event means adding it to `catalog.js`, regenerating the doc, and adding the SQL view/consumer if needed.
- **Diagnostics**: `settings.sendDiagnostics` (default false) gates anonymous crash and slow-frame reports to Supabase (`report_diagnostic`) and to Sentry. `js/monitoring.js` (Sentry, PostHog) is lazy-loaded, production only, never in the capture build, tags everything `app=dx-dash` and `platform`, drops user, breadcrumbs and URL query/hash (`scrubUrl`), and re-checks consent inside `beforeSend`/`before_send` so turning consent off stops events immediately. Sentry is on for `sendDiagnostics`; PostHog is on for analytics consent. The Sentry project setting "prevent storing of IP addresses" is on.
- Privacy and legal text lives in `public/privacy.html` and `public/terms.html`. They state what the code does (consent-gated Sentry and PostHog, deletion options, contributions). If you change what data leaves the device, change both pages and `store/` data-safety answers in the same change.

---

## 10. Build, deploy, CI, tests

### 10.1 Build flags (`js/features.js`, `VITE_*` environment)

`FEATURES.backend` (false with `VITE_NO_BACKEND=1`: no Supabase/Stripe, no Pro, premium items become coin items), `pro`, `lockerItems`, `cohorts`, `globalLeaderboard`, `discovery`, `rankedMatches`, `studyBuddies`, `characterVoices`, `capture`. Other build variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_BASE_PATH` (Pages sub-path), `VITE_PRO_WEB_URL`, `VITE_AUTH_PROVIDERS`, `VITE_IAP_VERIFY`, `VITE_FEATURE_DEBUG` (CI only), `VITE_FEATURE_CAPTURE`, `VITE_APPSTORE_ID`, `VITE_SUPPORT_EMAIL`.

Rules for flags:
- Branches that must not ship are written with the build variable **inline** (`import.meta.env.VITE_FEATURE_CAPTURE === '1'`) so Vite removes the branch and does not even emit the module. Hiding it behind `FEATURES.capture` is not enough (the property is not statically foldable). The `window.__game` debug hooks and `dx_pro_debug` rely on the same trick (`import.meta.env.DEV` or `VITE_FEATURE_DEBUG`).
- Unit tests run with `VITE_FEATURE_LOCKER_ITEMS=1` (the shipping configuration); `npm run test:flags-off` runs them with it off. Both must pass.

### 10.2 Vite (`vite.config.js`)

- Plugins: `injectCsp` (builds the Content-Security-Policy from `tools/csp.mjs` and inserts it into `<head>`; it throws if `index.html` has no plain `<head>`, so do not add attributes to that tag), `stampServiceWorker` (replaces `__BUILD_ID__` in `sw.js`), `offlineManifest` (writes `offline-manifest.json` listing `assets/`, `models/`, `portraits/` for the "play offline" download).
- `BUILD_ID` is the commit SHA prefix (or a time stamp locally): it names the service worker cache, so each deploy starts a fresh cache.
- Chunks: Three.js in `three`; each subject's cards in `cards-<subject>`; `cardsarchive` as `cards-archive`. The CSP must allow any new host a feature connects to (Supabase URL, PeerJS, Sentry, PostHog, Stripe); `tests/e2e/csp.spec.js` runs the real policy and `consoleclean.spec.js` fails on console errors.
- Sourcemaps are `hidden` in production (generated, not referenced).
- `__APP_VERSION__` (build id) and `__APP_SEMVER__` (package.json version) are injected defines.

### 10.3 Service worker (`public/sw.js`)

Cache name `dx-dash-<BUILD_ID>`; on activate it deletes only caches that start with `dx-` (other games on the same host keep theirs). Strategy: navigations and the remote config network-first with `no-cache`; open decks network-first, never precached; hashed assets cache-first. The store apps bundle their files and do not register it (`!isNative()`). A new version raises an "update available" banner.

### 10.4 CI (`.github/workflows/`)

- `ci.yml` (gate): install, lint, typecheck, unit tests with a coverage floor, `validate:cards`, build, then `e2e-smoke` (Chromium, one worker, a few specs). `cancel-in-progress` is on: **a new push cancels the run in progress**, so pushing again while CI runs throws away the result. Wait for green.
- `e2e-nightly.yml`: the full Playwright suite across three browsers in four shards. `deploy.yml`: GitHub Pages deploy. `android.yml`, `ios.yml` (iOS project build proof), `keepalive.yml`, `weekly-report.yml`.
- iOS release builds are made by Codemagic (`codemagic.yaml`): it creates the iOS project, installs `@capacitor-community/apple-sign-in`, copies `ios-config/PrivacyInfo.xcprivacy` and `App.entitlements`, sets orientations (iPhone portrait, iPad any) and targets iPhone and iPad.

### 10.5 Tests

- Unit (`tests/unit/*.test.js`, jsdom, `tests/unit/setup.js`): behaviour tests per module plus **contract tests that read source text**. Know these before you "simplify" code:
  - `platformaudit.test.js` fails if a screen uses `navigator.share`, `navigator.clipboard`, `execCommand`, `URL.createObjectURL`, `window.open`, `speechSynthesis`, `new Notification` or `location.origin/href` outside the wrapper files that own them (`platform.js`, `tts.js`, `publicurl.js`, `native.js`, `reminders.js`, `multiplayer.js`). Use the wrapper (`platform.copyText`, `saveFile`, `shareText`, `publicurl.appPublicUrl()`); the phone app is served from `https://localhost` and many web APIs are missing in its web view.
  - Database tests run the real SQL against PGlite (`@electric-sql/pglite`): `database.test.js`, `dbprivileges.test.js` (the allow-lists in `lockdown.sql`), analytics SQL tests. A SQL change needs these to pass.
  - `edgefunctions.test.js`, `paymentflow.test.js` (400 random event orders), `billing.test.js`, `proweb.test.js`, `syncsimulation.test.js` (thousands of random device lives), `storagesafety.test.js`, `hostilebackup.test.js`, `savetorture.test.js`, `fuzz.test.js` guard money and data safety.
  - Card tests (`cardcount`, `cardquality`, leak audits) and `staffmodels.test.js` (every character model a staffed obstacle can request exists in `public/models`; other `.glb` references are not covered by a test).
  - Any test that mocks `window.confirm` is obsolete for flows that now use `confirmDialog`.
- E2E (`tests/e2e/*.spec.js`, Playwright 1.52): app boot, gameplay, layout at many device sizes (`devices.spec.js`), a11y/axe, security/CSP, premium/pro, importer, tutorial. The 3D game renders in software on hosted runners, so timing is generous and heavy specs are in the nightly run, not the gate. `?debug=1` exposes `window.__game` / `__ui` only in dev and CI builds; some specs fail against a plain production build for that reason.
- Commands: `npm test`, `npm run lint`, `npm run typecheck`, `npm run validate:cards`, `npm run test:e2e:smoke`, `npm run preflight` (a pre-release checklist script).

---

## 11. Key contracts and invariants (do not break)

1. **One finaliser per kind of session.** Only `finalizeRun`, `finalizeFlashcardSession`, `finalizeExamSession` persist session results; each is idempotent by its id. A run's summary is built once in the engine and handed over once by `main.js`.
2. **The engine emits events and nothing else.** No audio, haptics, DOM, quests, leaderboard or network inside `js/game/engine*.js`.
3. **One animation loop**, owned by `main.js` (plus the Locker preview's own).
4. **Persisted state must be in `DEFAULTS`.** A key missing from `DEFAULTS` is dropped at load; a flat key must be unique across `settings`, `progression`, `cards`, `profile`, `history`.
5. **Untrusted text never goes through `innerHTML`.** Card text, imported fields, profile and friend names, leaderboard rows, remote error messages, search input: use `createElement`/`setText` (`dom.js`) or `textContent`. No inline event attributes, no `window.UI_*` globals.
6. **No silent filter fallback.** If filters match no cards, `getCardPool` returns a structured error and the run does not start. Disabled and mode-ineligible cards never appear.
7. **Seeded modes are deterministic.** Daily (`createDailyOrder`), challenges, the Gauntlet and multiplayer deal from a seed and an ordered id list; a seeded run cycles through the list instead of falling back to random. The Daily key is the **local** date (`localDateKey`), not UTC. Everyone gets cards from the free pool (`seededPool`) in shared modes.
8. **Competitive config is the host's.** Both peers verify protocol version, content version and card-pool hash before a match starts; local filters do not change a competitive pool; a match result is finalised once.
9. **Money and ownership are server truth.** The client may show and cache entitlements, but never grants itself a paid item or Pro from a file, a setting or a hand-edited save. `importBackup` strips premium items not already owned; `paidItems` is reconciled from the server; `premiumKept` and the favourite-map migration must not grant premium maps. Premium lists (client `premium.js` and server `_shared/premium.js`) must agree.
10. **Fail closed.** No auth means no score submission; invalid remote messages are ignored and reported; imported cards that fail validation are not playable; a quest already claimed cannot pay twice; a deletion that cannot cancel billing or revoke Apple deletes nothing.
11. **A smaller save never silently replaces a fuller one.** On the device (`keepAsideIfFuller`, `_protectNewer`), in the native file backup, in cloud sync (`isPoorer`, conflict dialog) and on the server (`push_save`, keep-richest backups).
12. **Cloud sync sees every change.** Any path that changes the save (restore, import, reset) must go through `storage.save()` or call `onChange`, or the next sync can pull the cloud copy over it.
13. **Deletion of data and deletion of the login are separate**, and the login belongs to other apps too (5.4).
14. **Analytics and monitoring are consent-gated and allow-listed.** No new event or property without a catalog entry; no new third-party SDK without consent gating, CSP, privacy text and store disclosures.
15. **Feature flags that must not ship are removed at build time** (inline `import.meta.env` checks), not hidden at run time.
16. **Platform access goes through the wrappers** (`platform.js`, `tts.js`, `native.js`, `publicurl.js`, `reminders.js`).
17. **Pro only limits what can be bought.** If there is no way to pay, `proLive()` is false and nothing is gated.
18. **Do not edit `js/freecards.js`** and do not regenerate it. Do not rename quest ids, item ids, event names or card ids that exist in saves or analytics.
19. **Every new database object is closed by default** (add it to `lockdown.sql`, then run `audit.sql`), and every SQL change keeps the PGlite tests green.
20. **Native app links are fixed**: scheme `com.pathomnemonic.dxdash://auth`, bundle id `com.pathomnemonic.dxdash`. Changing either needs coordinated changes in `native.js`, the Android manifest, `codemagic.yaml`, Supabase redirect URLs and the Apple/Google consoles.

---

## 12. Cross-cutting patterns (how things are usually done here)

- **State**: there is no store library. Persistent state is `storage`; run state is fields on `game`; screen state is fields on `ui` (`_settingsSection`, `_fcPick`, `_lockerFresh`) or module-level `var`s in a screen file. Derived views are recomputed on a `dx:*` event.
- **Async**: Promises, not async/await, in most app code (ES5 style); `async` appears in newer files. Always handle rejection in UI handlers.
- **Dependency injection for testability**: modules that talk to the network or the store accept dependencies (`CloudSync({ storage, leaderboard, toast, askConflict, onPulled, customCards })`, `refreshPro(deps)`, `downloadPack({ loadCards, onProgress })`, `createAnalytics(...)`), and pure decision functions are exported separately (`decideSync`, `combineStatus`, `getRunRules`, `levelFromXp`). Prefer adding a pure function and testing it.
- **Lazy loading**: anything big or optional is a dynamic `import()` (`leaderboard.js`, `challenge.js`, `multiplayer.js`, `monitoring.js`, `pushshare`, plugins). A dynamic import can fail after a deploy (chunk recovery) or offline; catch it.
- **Wrappers over browser APIs**: `platform.js` for copy/share/save, `tts.js` for speech, `native.js` for phone-only behaviour, `publicurl.js` for outward links, `offline.js` for connection state.
- **Copy and tone**: player-facing strings are plain language and live next to their logic; reusable lines are in `flavor.js`. Educational disclaimers appear in the Terms and in onboarding; medical content is "educational only, not medical advice".
- **Feature gating pattern**: flag (`FEATURES`) for a release decision, remote config (`isKilled`, `proConfig`) for a runtime kill switch (`KILLABLE` = hazards, monster, powerups, mapChanges, rush, onlineFeatures), Pro gate (`requireGate`) for paywalling.
- **Documentation sits beside code**: a header comment in each file says what the file is and what it must not do. Keep it true.

---

## 13. Gotchas and traps

**Storage and data**
- `deepMerge` drops unknown keys and replaces wrong-typed values; `storage.set` ignores unknown keys. "My new setting does not persist" almost always means it is not in `DEFAULTS`.
- `get`/`set` search sections in a fixed order. A name used in two sections reads the first.
- `storage.save()` is synchronous and fires `onChange` every time; per-answer saves are expensive on a phone with a big save. Prefer batching; several per-card saves already exist (`updateCardStat`, `updateSubjectStat`).
- `levelFromXp()` returns an object. Code that stores or prints it directly shows "[object Object]".
- `hasProgress()`/`richness()` are what decide "fresh" and "fuller". If you add a new kind of progress (a new study mode), add it to both, or a player whose only progress is that will be treated as a beginner by recovery and cloud flows.
- A "reset" is a deliberate wipe: it clears `lastgood`'s protection and marks the save dirty; the sync then asks "which save?" instead of pulling over it. Do not "fix" that prompt away.
- Storage key depends on the build base path; a test site and the live site on one host never share saves. Do not hard-code `buzzword_dash_v1`.
- Custom cards are asynchronous to load (IndexedDB) but synchronous to read; `customCards.init()` must finish before the first render, which `start()` ensures.

**Cards and content**
- Clue edits can fail the leak audit through words you did not expect, or exceed the 260-character limit. Run `npm run validate:cards` and `node tools/audit-leaks.mjs` after any card change.
- `ww` keys must equal the distractor strings exactly; renaming a distractor without its `ww` key silently drops the explanation (the loader remaps by exact text, not position).
- Free-set membership is by id in `freecards.js`; moving or deleting a free card breaks Daily consistency between free and Pro players.
- The library is "unlocked" through `setLibraryUnlocked` after the entitlement check resolves; until then only free cards are playable. A feature that reads `CARDS` at boot sees a partial or empty list.
- `CARD_BY_ID` always holds every built-in card (old results and challenge links must still resolve), while `CARDS` is only what this player can play.

**Game and engine**
- The unit of "now" in the engine is `performance.now()`; a paused run must shift `encounterStartTime` by the paused time (`resume`). New timers need the same treatment.
- `_buildRules()` must run before `_resetRunState()`; reading rules in `go()` is one run late (a bug that existed).
- The correct lane is chosen with `Math.random()` even in seeded runs; card order is seeded, lane placement is not. Do not claim lane determinism in multiplayer.
- A fatal wrong answer on the last card of a fixed-length run must still count the run complete (Daily, Challenge, plan); this is handled in `engineencounter.js` before `_triggerDeath()`.
- Frame time is clamped to 0.1 s; slower frames slow the game rather than skipping physics.
- `engine.js` and `ui.js` companions attach to prototypes; a method defined in two companions, or a companion method that forgets to be exported in the object, fails at runtime, not import time.
- Shared geometry and cached materials are not disposed per run (powerup effects, caches); disposing a shared asset breaks later runs. Dispose only what the run created.
- The 3D scene must degrade: no WebGL means Home and non-3D modes still work (`webglOk`); the adaptive quality tiers step down on slow frames and back up when frames hold the target rate.

**Accounts, money, server**
- `leaderboard.init()` shares one promise; code that subscribes to invites or syncs must wait for it, because the user id exists only after the session is read.
- Several flows depend on `ctx.json()` of a failed Supabase function response to surface a server message; `proFunction` already unwraps it. Do not return raw database error text to the client from Edge Functions.
- `chargeReturned` treats a dispute id that is not expanded as "returned": always request `expand[]=...dispute` where you evaluate charges. The reconcile tool and the sync both do.
- A grant never shortens an entitlement; `pro_grant_until` keeps the later date. A failed Stripe lookup must produce an error response, never a partial revoke.
- iOS tokens (`ios:` prefix) and web tokens revoke with different client ids. A single "Apple client id" assumption will make revocation fail for native logins.
- Supabase's Apple provider must list **both** the Services ID and the bundle id as client ids; native sign-in fails otherwise, and that is a console setting, not code.
- SQL files are not deployed by CI. A merged change to `database/*.sql` does nothing until someone runs it, and `lockdown.sql`/`audit.sql` after it.
- `verify_jwt = false` means each Edge Function authenticates the caller itself; a new action must check the user (and refuse guests for money) before touching anything.

**Platform**
- Phone apps are served from `https://localhost` (Android) / `capacitor://localhost` (iOS): `location.origin` is wrong for any link a friend opens (use `publicurl`), the web view lacks clipboard/share/blob download/speech, and `window.confirm` may be suppressed.
- Capacitor plugins are imported lazily and must tolerate being absent (web, or a platform without the plugin). The iOS-only Apple sign-in plugin is registered by name in `applenative.js` and installed only in the iOS CI build, so Android and web bundles do not contain it.
- `window.location.pathname` is the safe thing to send to monitoring; the full URL can carry a challenge payload (names and scores in the hash).
- The service worker is registered only in production, non-native builds. After a deploy, an old tab may fetch chunks that no longer exist; `chunkrecovery.js` shows the "reload" message.

**Testing and CI**
- A push during a running CI job cancels it. Push once, then wait.
- Tests that read source text will fail on refactors that rename a wrapper or move a call; fix the test's allow-list deliberately, do not delete the rule.
- The e2e suite needs a build that exposes `__game`/`__ui` for some specs; plain `vite build` output may not (and a shipped build must not).
- E2E click timeouts on hosted runners usually mean software 3D rendering (slow frames) or an overlay (tutorial, daily reward, consent) covering the target; check for overlays before blaming the control.

**Process**
- Do not rewrite shared git history from a stale clone. The repository history was rewritten once to remove personal data; pushing from an old clone would bring that data back. Re-clone before pushing after any announced rewrite.
- No secrets in the repository or in chat. The Sentry DSN and PostHog key in `monitoring.js` are public client keys by design; nothing else of that kind belongs in code.
- No personal names in repo files (use the brand), and no model identifiers in code, comments, commit messages or documents.

---

## 14. How to make common changes safely

**Add a setting**: add it to `DEFAULTS.settings`; read with `storage.get`, write with `storage.set` (no extra `get`/`set` cases needed for settings); expose it in `uisettings.js`; dispatch a `dx:*` event if other modules must react; if it matters for backups or sync, nothing more (it rides in the save); add a test next to `storage.test.js`.

**Add progress that persists**: put it in `DEFAULTS.progression` (or `history`), include it in `hasProgress`/`richness` if it is "real progress", write it only inside a finaliser or a documented storage method, and make `sanity.js` aware if the shape is fragile.

**Add a card or change card text**: edit the subject file under `js/cards/`; keep `ww` keys exact; run `npm run validate:cards` and the leak audit and the card tests; never touch `freecards.js`.

**Add an analytics event**: add to `analytics/catalog.js` with typed props, call `track('name', {...})` from `analytics/index.js`, run `npm run analytics:docs`, keep the doc test green. Never put free text in properties.

**Add a Pro-gated feature**: add the feature to `GATE_FEATURES` and `proconfig.js` defaults and `PRO_FEATURES` (copy), call `requireGate` at the entry point (not only in the UI), keep `proLive()` semantics, and test the gated and ungated paths.

**Add a database function or table**: write it in the right `database/*.sql` (idempotent), enable RLS and policies, add it to the allow-lists in `lockdown.sql`, run `audit.sql` (no rows), extend `dbprivileges.test.js`/PGlite tests, and tell the owner the script must be re-run in Supabase (and the Edge Function redeployed if one changed).

**Add an Edge Function action**: authenticate the user first, refuse guests for money, validate input sizes, return generic error messages, add a case to `edgefunctions.test.js`.

**Add a screen or overlay**: add its skeleton to `index.html`, register parent navigation (`_parentScreen`), add it to the overlay checks that must not be interrupted (`tabswipe.js`, the daily reward `show()`), make focus and Escape behave (use the helpers in `uihelpers.js`), cover phone and tablet layouts, and check axe in `tests/e2e/axe.spec.js`.

**Touch the build or CSP**: new network hosts need a CSP entry in `tools/csp.mjs`; run the CSP and console-clean specs; do not add attributes to `<head>`.

---

## 15. Known limits and design decisions that look like bugs

- Scores, streaks and counts are client trusted by design (range-checked on the server only). Competitive fairness is best-effort.
- Ranked results are reported to the server as only `win`/`loss`/`draw` (`ranked_report`); the server never sees the rules or the score, so it cannot reject a custom-rule run. Defences: competitive modes ignore personal rules and speed on the client; `ranked_find_match` refuses guests (anonymous sign-ins); `ranked_try_settle` pays nothing from the sixth settled match between one pair of accounts inside 24 hours (win trading); both reports are cross-checked and a lone report settles after 90 seconds. Revisit the lone-report rule before releasing `rankedMatches`.
- Versus rooms are public-server codes with peer-trusted results (friendly play only). Ranked, cohorts, discovery, the global leaderboard, the study buddy and character voices are built but hidden behind flags.
- The 20-title-tap coin secret is an intentional easter egg (100,000 coins once per profile, like the Konami code). Do not remove it.
- Deselecting every subject stores an empty list that the UI reads as "all subjects". Quest ids that no longer match their targets (`q_score1500`, `q_jump5`, `q_blink3`) are kept because saves refer to them.
- Obstacles are placed in any lane on purpose and carry no information about the answer.
- The archived blocky heroes stay owned but hidden while `ARCHIVE_CLASSIC` is on.
- A guest upgrading in place on iOS uses the web Apple flow rather than the native sheet (Supabase can link an identity only through OAuth).
- Account-less play is first class: never make a core feature depend on sign-in.
- The older `architecture.md` and `docs/DX-AUDIT-TRIAGE.md` are history and an audit log; `docs/DX-AUDIT-TRIAGE.md` records which findings from the late-November panel audits were already fixed, refuted or fixed in that pass, which is useful when someone re-reports an old finding.

---

## 16. Where to read next

| Topic | File |
| --- | --- |
| Account safety, Supabase and Stripe settings, deletion order | `docs/SECURITY.md` |
| Sign-in setup (Google, Apple, Microsoft), native Apple | `docs/SIGNIN.md` |
| Pro, plans, store products, backend steps | `docs/PRO.md`, `docs/PAYMENT-CHECKS.md` |
| Phone apps, release steps, store text | `docs/APP.md`, `docs/RELEASE_GUIDE.md`, `docs/STORE_LISTING.md`, `store/` |
| Analytics events (generated) and how to read them | `docs/ANALYTICS.md`, `docs/ANALYTICS-GUIDE.md` |
| Card rules and quality | `docs/CARD-QUALITY.md`, `docs/CONTENT-AUDIT.md` |
| Capture mode (screenshots for social posts) | `docs/CAPTURE.md` |
| Feature flags in more detail | `docs/COHORTS.md`, `docs/DISCOVERY.md`, `js/features.js` |
| Testing approach and device matrix | `docs/TESTING.md`, `docs/DEVICE-TESTING.md` |
| Older contract (history) | `architecture.md` |
