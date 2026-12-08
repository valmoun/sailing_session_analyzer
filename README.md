# Session Analyzer

Analyse kitesurfing, kitefoiling, windsurfing and yacht GPX tracks in the browser. Nothing is uploaded: parsing, maths and rendering all run on your device. The only optional network calls are map tiles and the "Look up weather" button (a rounded position and a date go to Open-Meteo).

## Run it

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # unit tests (synthetic tracks with known wind and maneuvers)
npm run build          # dist/        -> GitHub Pages
npm run build:single   # dist-single/index.html -> one file, works by double-click (file://)
```

Deployment: `.github/workflows/deploy.yml` tests, builds and publishes `dist/` to GitHub Pages on every push to `main` (Settings → Pages → Source: GitHub Actions). It replaces `deploy-to-prod-branch.sh` and the `prod` branch.

## Layout

```
src/core/            pure TypeScript, no DOM except gpx.ts, fully unit-tested
  gpx.ts             GPX 1.0/1.1 parser (any extension prefix, device speed if present)
  track.ts           cleaning + 1 Hz robust local regression -> Track (positions, velocity, heading)
  wind.ts            TWA / point of sail / VMG, wind-axis estimation from the track
  maneuvers.ts       tack / gybe / transition detection and scoring
  stats.ts           speed windows, VMG, shares, polar
  insights.ts        plain-language observations
  weather.ts         Open-Meteo lookup (opt-in)
  sports.ts          per-sport angles and scoring scales (edit here)
  analyze.ts         pipeline: createTrack() once, analyzeTrack() on every wind change
src/ui/              map (MapLibre GL), wind dial, timeline + polar charts, panels, store
tests/               vitest
```

The expensive step (`createTrack`) runs once per file. Changing the wind, sport or angles only re-runs `analyzeTrack`, about 20 ms for a 6 000 s session.

## What changed in the maths

| Before | Now |
|---|---|
| Speed and bearing smoothed over ±4 / ±5 *points*. Garmin smart recording logs every 1–10 s, so the window was anywhere from 8 s to 100 s. | Every output sample (1 Hz) is a Gaussian-weighted local linear regression over the raw fixes around that instant. The slope is the velocity, so smoothing is in seconds whatever the logging rate. |
| GPS spikes survived (one of your tracks showed a 35 kt peak next to a 23 kt best-2 s). | Two robust passes (biweight) down-weight fixes far from the fitted path. Same track: 16.5 kt peak, consistent with the windows. |
| Bearings from consecutive positions, averaged circularly. | Heading is the direction of the fitted velocity vector. |
| Maneuver detection never fired correctly: `const side` was re-declared inside an `if`, so `side` stayed `null`. | Side per sample, then legs; short legs between two legs of the same side are merged (hysteresis in time, 6 s), so wobbling around the wind axis is not a maneuver. |
| Tack vs gybe from mean TWA of a few points. | Tack if the shorter turn between the two steady headings passes through the wind. |
| "Distance lost" used the straight entry→exit chord and a sign convention that flipped meaning. | Lost distance = ideal VMG × time − actual progress along the wind axis, measured from the moment the heading leaves the old leg until 5 s after it settles. Positive is lost, negative gained. |
| Quality for kites was a linear scale on that distance; for sail it was `speedAfter / speedBefore`. | Score 0–100 = weighted blend of `exp(−loss / scale)` and the speed dip (`min speed / speed before`). Scale and weight are per sport in `sports.ts`. |
| Best 10/30/60 s = mean of *samples* inside a window of the filtered points. | Time-weighted from cumulative distance, only over uninterrupted data. Added best 2 s, 500 m and 1 nm. |
| Best VMG = single best sample (noisy). | Best 10 s mean VMG, and the mean angle over that window. |
| Distance summed noisy segments. | Distance integrates smoothed speed over moving samples only. |
| Recording gaps (pauses, a 23 min gap in one of your files) were bridged. | Gaps over 20 s are marked invalid and excluded from every statistic. |
| Wind had to be typed. | Estimate the wind axis from the track (mirror symmetry of the heading histogram, with a confidence), or look it up from Open-Meteo. The side of the axis can't be known from a track alone, so you confirm it with Flip. |

Also fixed: `coordEpicenter` returned an undefined variable; `weather.js` imported a default export that did not exist.

## Things to check

- **Angles.** The code had kitesurfing at 87° / 100° and the README at different values for windsurfing and yacht. I kept the code values. They are editable in the interface (Wind → Point of sail angles) and in `src/core/sports.ts`.
- **Wind estimate.** Sessions that are mostly crosswind shuttles (both of your sample files) leave the axis ambiguous, so the estimate shows low confidence. Use the weather lookup or set the wind by hand.
- **Scoring scales** are heuristics. Tune `scoring` in `sports.ts` once you have a feel for what a good transition loses on your gear.
- Fonts are bundled, nothing is loaded from Google. Basemaps: OpenFreeMap (Dark, Light), Esri Ocean, OpenSeaMap overlay. None needs an API key. If the basemap service cannot be reached, the tracks stay visible on a plain background.

## Ideas not done yet

- Web Worker for very long files (the core is already pure, so it moves as is).
- TCX / FIT import.
- Light theme.
