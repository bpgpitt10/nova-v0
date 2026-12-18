// Entry for the sim-vs-real-golf study bundle (tools/study/sim-strokes-study.mjs). Read-only use of
// the Rounds and Quick Bag code, so the study scores shots exactly as the Rounds page does.
export { buildRounds, recordFromCloudRow, tourExpectedStrokes, lieFromSurface } from '../../src/lib/roundHistory'
export { buildQuickBagPrior, normalizeHandicap } from '../../src/lib/quickBag'
