# MTG Draft Timer

[![CI/CD](https://github.com/gaborando/draft-timer/actions/workflows/deploy.yml/badge.svg?branch=release)](https://github.com/gaborando/draft-timer/actions/workflows/deploy.yml)

A single-page booster draft timer for paper Magic. Configure the draft structure on one
screen, run it fullscreen on the other — big clock, phase colors readable across the table,
and audio cues so nobody has to watch the screen.

No build step and no dependencies: `public/` is plain HTML/CSS/JS, served as-is by Firebase
Hosting.

## How a draft runs

Each pick is two phases, repeated for every card in the booster:

1. **Pick** — the configured time for that pick. Warning beeps at **10 and 5 seconds left**,
   then the count-in at **3, 2, 1** (the screen also turns orange), then a **DRAFT** signal at
   0: make your pick.
2. **Pass the booster** — 5 seconds to hand the booster on, ending with a **GO** signal:
   start looking at the new cards.

The 10s and 5s warnings have their own softer sound and only fire on phases that actually run
longer than them — a 5-second pick just gets its 3-2-1, with no beep landing on top of the
previous phase's signal. Both the warning marks and the count-in length are configurable.

After the last pick of a booster comes its **pick lock**, where players review what they
drafted. Every booster has its own time, and one more entry closes the draft after the last
booster — they all live together in the *After each booster* section, so a draft can end with
a pick lock, an end-of-draft phase, both, or neither (set a time to `0` to skip it).

## Default timings — the official ones

The app starts on the **Magic Tournament Rules, Appendix B "Booster Draft Timing"** (effective
November 10, 2025). The official table is keyed by how many cards are left in the pack:

| Cards left | 15 | 14 | 13 | 12 | 11 | 10 | 9 | 8 | 7 | 6 | 5 | 4 | 3 | 2 | 1 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Seconds | 40 | 40 | 35 | 30 | 25 | 25 | 20 | 20 | 15 | 10 | 10 | 5 | 5 | 5 | N/A |

The last card has no timer — you simply take it — so a 15-card pack has 14 timed picks and a
14-card Play Booster has 13. For review: *"The time for review after the first booster pack is
60 seconds. Each subsequent review period increases by 30 seconds"* — 60s, 90s, 120s. MTR
allots deck construction separately (25 minutes for draft), so the end-of-draft entry starts
at `0`; set it if you want the timer to cover deck building too.

The 5-second pass phase is not part of the MTR — it's an addition of this timer, and can be
set to `0`.

## Profiles

The **Profile** card at the top loads, saves, exports and imports whole configurations.

Bundled profiles:

| Profile | Picks | After each booster |
|---|---|---|
| Official MTR — 15-card booster *(default)* | 40 40 35 30 25 25 20 20 15 10 10 5 5 5 | 60s / 90s / 120s |
| Official MTR — 14-card Play Booster | 40 35 30 25 25 20 20 15 10 10 5 5 5 | 60s / 90s / 120s |
| House sheet — 1:55 down to 0:05 | 1:55 1:50 1:45 1:40 1:35 1:30 1:25 1:20 0:50 0:45 0:40 0:30 0:20 0:10 0:05 | 40s / 40s / 40s, then 60s at the end |

- **Save profile** stores the current settings under the name in the box (saved profiles
  appear in the dropdown).
- **Export .json** downloads the current profile — keep it as a backup or hand it to another
  table. **Import .json** reads one back, saves it, and loads it.
- The house sheet also ships as a file: [`public/profiles/house-sheet.json`](public/profiles/house-sheet.json).
  Import it, or just pick it from the dropdown.
- Configs saved by earlier versions are migrated automatically, so nothing is lost on update.

<details>
<summary>Original house sheet spec</summary>

```
1.55 seconds
1.50
1.45
1.40
1.35
1.30
1.25
1.20
0.50
0.45
0.40
0.30
0.20
0.10
0.05
--- 40 sec
x3
--- 60 sec

3,2,1 draft

intervallato da 5 sec
```

Read as `m:ss` (`1.55` → `1:55` → 115s): 18m 15s per booster, 55m 45s total.
</details>

## Configuration

Everything on the setup screen is saved to `localStorage`, so a table's settings survive a
reload.

- **Draft structure** — number of boosters, pass time, and the after-booster times (changing
  the booster count adds or removes rows, keeping the ones you set)
- **Pick times** — per-pick, add/remove picks, bulk-set them all
- **Sound** — count-in beep count, warning marks (default `10, 5` seconds left), volume,
  optional spoken announcements
- **Phase colors** — picking / last seconds / pass / pick lock / end of draft / finished, plus
  a screen pulse on each beep

Time fields accept `m:ss` (`1:55`), the sheet's `m.ss` (`1.55`), or plain seconds (`115`).

## Timer controls

| Key | Action |
|---|---|
| `space` | play / pause |
| `←` `→` | previous / next phase |
| `R` | restart the draft |
| `F` | fullscreen |
| `Esc` | back to setup |

Sounds are synthesized with the Web Audio API (no audio files to load), and the screen wake
lock keeps the display on while the timer runs.

## Version

The setup page footer shows the version being served, e.g.
`v1.0.0 · 7723528 · built 2026-08-03 19:13 UTC` — compare the short commit hash with
`git rev-parse --short HEAD` to check the deployed site is up to date. It also reads
`https://draft-timer.web.app/version.json` directly, or `window.draftTimerVersion` in the
console.

`scripts/stamp-version.mjs` generates `public/version.json` from git; it runs automatically
as a `firebase deploy` predeploy hook and from `npm start`, so the stamp can't drift from
what was deployed. A hash shown as `7723528+dirty` (in orange) means the build included
uncommitted changes. The generated file is gitignored — run `npm run stamp` if you serve
`public/` some other way.

## Develop

```sh
npm start        # stamps the version, then serves on http://localhost:5173
npm run serve    # firebase hosting emulator
npm run stamp    # regenerate public/version.json only
```

Browsers require a user gesture before playing audio — press **Start** (or **Test sounds**)
once and the cues work for the rest of the draft.

## Deploy

Hosting is the `draft-timer` Firebase project (see `.firebaserc`), live at
<https://draft-timer.web.app>. Deploys are automated by
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). Day-to-day work happens on
`main`; nothing is deployed until it reaches the `release` branch:

| Event | What runs |
|---|---|
| Pull request into `release` | **Check** (syntax + JSON validation + version stamp), then a temporary [preview channel](https://firebase.google.com/docs/hosting/test-preview-deploy) whose URL is commented on the PR (expires after 7 days) |
| Push to `release` | **Check**, then deploy to the live channel and verify `version.json` on the live site reports the pushed commit |
| Manual (*Actions → CI/CD → Run workflow*) | Same as a push to `release` |

To release what is on `main`, fast-forward `release` to it:

```sh
git push origin main:release
```

### One-time setup: the deploy credential

The workflow deploys with a Firebase service account stored in the
`FIREBASE_SERVICE_ACCOUNT_DRAFT_TIMER` repository secret. Until it exists, the deploy job
fails with a message pointing here. Create it once, from a checkout, logged in to the
Firebase CLI:

```sh
firebase init hosting:github
```

Answer `gaborando/draft-timer` for the repository. The command creates a service account on
the `draft-timer` project, generates a key and uploads it as the
`FIREBASE_SERVICE_ACCOUNT_DRAFT_TIMER` secret. It also writes its own
`.github/workflows/firebase-hosting-*.yml` files — delete those, `deploy.yml` already covers
both jobs:

```sh
rm .github/workflows/firebase-hosting-*.yml
```

Without the Firebase CLI: create a service account in the
[Google Cloud console](https://console.cloud.google.com/iam-admin/serviceaccounts?project=draft-timer)
with the **Firebase Hosting Admin** and **API Keys Viewer** roles (plus **Firebase
Authentication Admin** if preview channels should be added to the Auth authorized domains),
download a JSON key and store it with
`gh secret set FIREBASE_SERVICE_ACCOUNT_DRAFT_TIMER < key.json`.

### Deploying by hand

```sh
npm run deploy   # firebase deploy --only hosting
```

## Sources

- [MTR Appendix B — Time Limits](https://blogs.magicjudges.org/rules/mtr-appendix-b/)
- [Magic: The Gathering Tournament Rules, November 10, 2025 (PDF)](https://media.wizards.com/ContentResources/WPN/MTG_MTR_2025_Nov10_EN.pdf)
