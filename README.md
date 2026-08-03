# MTG Draft Timer

A single-page booster draft timer for paper Magic. Configure the draft structure on one
screen, run it fullscreen on the other — big clock, phase colors readable across the table,
and audio cues so nobody has to watch the screen.

No build step and no dependencies: `public/` is plain HTML/CSS/JS, served as-is by Firebase
Hosting.

## How a draft runs

Each pick is two phases, repeated for every card in the booster:

1. **Pick** — the configured time for that pick. Beeps at **3, 2, 1** (the screen also turns
   orange), then a **DRAFT** signal at 0: make your pick.
2. **Pass the booster** — 5 seconds to hand the booster on, ending with a **GO** signal:
   start looking at the new cards.

After the 15th pick of a booster comes the **pick lock**, where players review what they
drafted. Each booster has its own pick lock time (40s by default, but booster 3 can run longer
than booster 1 if you want). After the last booster a **final review** (60s) closes the draft
with an end-of-draft chime.

With the defaults: 18m 15s per booster, **55m 45s** total.

## Default pick times

From the draft sheet, read as `m:ss` (`1.55` → `1:55` → 115s):

| Pick | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Time | 1:55 | 1:50 | 1:45 | 1:40 | 1:35 | 1:30 | 1:25 | 1:20 | 0:50 | 0:45 | 0:40 | 0:30 | 0:20 | 0:10 | 0:05 |

<details>
<summary>Original spec</summary>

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
</details>

## Configuration

Everything on the setup screen is saved to `localStorage`, so a table's settings survive a
reload.

- **Draft structure** — number of boosters, pass time, a pick lock per booster, final review
  (changing the booster count adds or removes pick lock fields, keeping the ones you set)
- **Pick times** — per-pick, add/remove picks, bulk-set them all, reset to the defaults
- **Sound** — count-in beep count, volume, optional spoken announcements
- **Phase colors** — picking / last seconds / pass / pick lock / final review / finished, plus
  a screen pulse on each beep

Time fields accept `m:ss` (`1:55`), the sheet's `m.ss` (`1.55`), or plain seconds (`115`).
Set any phase to `0` to skip it.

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

## Develop

```sh
npm start        # static server on http://localhost:5173
npm run serve    # firebase hosting emulator
```

Browsers require a user gesture before playing audio — press **Start** (or **Test sounds**)
once and the cues work for the rest of the draft.

## Deploy

Targets the `draft-timer` Firebase project (see `.firebaserc`):

```sh
npm run deploy   # firebase deploy --only hosting
```
