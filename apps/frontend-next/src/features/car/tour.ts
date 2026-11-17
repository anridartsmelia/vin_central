import type { TourStep } from '../../kit/explain/Tour';
import type { T } from '../../kit/i18n';
import { REPAIR_INPUT } from './carRoute';

/**
 * "Show me around" for Car (spec 5.7, 4.23): five stops, anchored to data-tour ids
 * (contract 11.4): car.vin, car.repair, car.verdict, car.confidence, car.row.
 *
 * It runs on an answer, so it needs a priced car on screen. To start it from anywhere
 * (WP2's settings "Show me around", the Start here card), go to `#/car?tour=car`: the
 * Car page opens the first sample VIN with a repair estimate and starts the tour there.
 * It never auto-plays.
 */
export const CAR_TOUR = 'car';
/** The route query that starts the tour: `#/car?tour=car`. */
export const TOUR_PARAM = 'tour';
/** The repair estimate the sample car is priced with during the tour. */
export const TOUR_REPAIR = 1500;

export function carTourSteps(x: T): TourStep[] {
  return [
    { target: 'car.vin', title: x.t('The VIN'),
      body: x.t('Paste the 17-character VIN from the auction listing. We look the car up in our car database.') },
    ...(REPAIR_INPUT ? [{ target: 'car.repair', title: x.t('Repair estimate'),
      body: x.t('We never guess repairs. Type your estimate - the bid comes off it dollar for dollar.') }] : []),
    { target: 'car.verdict', title: x.t('The bid'),
      body: x.t('The most to bid at the auction and still keep your profit. Tap the number to see how it is built.') },
    { target: 'car.confidence', title: x.t('How sure we are'),
      body: x.t('Solid, Rough, Guess or Not tested yet. Tap it for the reasons and the rule behind the word.') },
    { target: 'car.row', title: x.t('Every number explains itself'),
      body: x.t('Tap any row to see where the number comes from, how sure it is and when not to trust it.') },
  ];
}
