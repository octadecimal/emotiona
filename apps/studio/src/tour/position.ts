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
  // A phone usually puts the card below the target. Taller targets still
  // start at the same inset, and Floating UI can shift the card over them.
  const cardSpace = cardHeight ? cardHeight + cardGap + spotlightPadding : 0;
  if (top < minimumTop || bottom > innerHeight - cardSpace) {
    window.scrollTo({
      top: scrollY + top - minimumTop,
      behavior: "instant",
    });
  }
}
