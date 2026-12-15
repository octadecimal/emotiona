export const spotlightPadding = 5;
export const targetGap = 8;
export const cardGap = 18;

export function placeTourTarget(
  target: HTMLElement,
  stickyHeight: number,
  cardHeight = 0,
) {
  const { top, bottom } = target.getBoundingClientRect();
  const minimumTop = stickyHeight + targetGap + spotlightPadding;
  // Reserve room below compact targets. When a tall chart cannot fit above
  // the card, keep the start of the evidence in view.
  const cardSpace =
    cardHeight > 0 ? cardHeight + cardGap + spotlightPadding : 0;
  const maximumBottom = innerHeight - cardSpace;
  if (
    Math.abs(top - minimumTop) >= 1 &&
    (top < minimumTop || bottom > maximumBottom)
  ) {
    window.scrollTo({
      top: scrollY + top - minimumTop,
      behavior: "instant",
    });
  }
}
