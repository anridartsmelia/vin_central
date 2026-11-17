/**
 * The old "What is starting to move" tab, now the Signals page (WP6; spec 3.2, 3.5, 4.14).
 *
 * Kept as a re-export so App.tsx's old `trends` tab keeps rendering until the shell's routes
 * (WP2) send `#/trends` to `#/signals`. Nothing of the old panel was dropped; each part moved
 * one tap deeper:
 *
 *   old panel part                         -> new home (features/signals/)
 *   setting + kind selects, the tally      -> SignalsPage: Show / Kind fields, the list head
 *                                             (count of flags always beside its noise figure)
 *   "Worth a look" rows                    -> SignalsPage LeadRow (at most 5) -> sheet
 *                                             number:emerging_ratio (numbers.tsx)
 *   per-row speed bars, stages, reasons    -> that sheet: figure (figures.tsx), warnings
 *   per-row "numbers behind this" + facts  -> that sheet: trail, how sure, what data
 *   "Everything else" / "closest calls"    -> SignalsPage fold "Closest calls"
 *   "All of it at once" grid               -> screen sheet signals_grid (CombinationGrid)
 *   "How well has this worked so far?"     -> the "Read this first" card + screen sheet
 *                                             signals_record (sheets.tsx TrackRecordSheet)
 *   "How a car gets onto this list"        -> signals_record, and the method sheet model:emerging
 */
export { default } from '../signals/SignalsPage';
