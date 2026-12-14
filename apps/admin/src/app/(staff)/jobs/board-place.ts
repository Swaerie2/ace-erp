/**
 * Where a card sits among its team's own visits in one day's column. A joint visit's copy in another team's
 * column (OTHER) is not one of that team's visits, and Up and Down only reorder the team's own, so the copies
 * do not count: `first` means no own card before this one, `last` means no own card after it.
 */
export function ownPlaces(
  cards: readonly { joint: "LEAD" | "OTHER" | null }[],
): { first: boolean; last: boolean }[] {
  const own = cards.map((card) => card.joint !== "OTHER");
  return cards.map((_, index) => ({
    first: !own.slice(0, index).some(Boolean),
    last: !own.slice(index + 1).some(Boolean),
  }));
}
