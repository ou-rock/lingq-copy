export interface MapVisit {
  course: string;
  lesson: string;
  scroll?: number;
  full?: boolean;
  allUnits?: boolean;
}

let departure: MapVisit | undefined;

export function rememberMapDeparture(visit: MapVisit) {
  departure = visit;
}

/** Consume the departure on the next transition after leaving the map.
 * Returning from a player opened elsewhere still reveals its lesson, while
 * only an uninterrupted map → player → map trip restores a scroll offset.
 */
export function mapVisitForNavigation(previous: string, next: string): MapVisit | undefined {
  const mapCourse = (hash: string) => /^#\/course\/([\w-]+)(?:\?lesson=[\w-]+)?$/.exec(hash)?.[1];
  if (departure && mapCourse(previous) === departure.course && next === '#/lesson/' + departure.course + '/' + departure.lesson)
    return undefined;
  const departed = departure;
  departure = undefined;
  const player = /^#\/lesson\/([\w-]+)\/([\w-]+)$/.exec(previous);
  if (!player || player[1] !== mapCourse(next)) return undefined;
  return departed?.course === player[1] && departed.lesson === player[2]
    ? departed : { course: player[1], lesson: player[2] };
}
