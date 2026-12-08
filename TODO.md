# To-do

## Analysis
- [x] Distance lost at transitions (new VMG-based definition)
- [x] Transition grading (per-sport scales in `src/core/sports.ts`)
- [x] Speed colours: floor per sport, plain blue at or below it (`colorFloorKts`)
- [ ] Tune scoring scales against real sessions
- [ ] Auto-detect sport from the GPX `<type>` (Garmin writes `kiteboarding_v2`)

## Production
- [x] Responsive for smartphones (bottom tab bar under 900 px)
- [x] Arrow spacing follows zoom (MapLibre line symbols)
- [x] No recalculation per digit typed in wind direction (debounced, and the track is only rebuilt once per file)
- [x] Proper workflow (GitHub Actions to Pages)
- [ ] Web Worker for very long sessions
- [ ] TCX / FIT import
