/** Zero is no win. Only the five paying colours repeat (Rule 4). */
export function bucketColor(index: number): string {
  const slot = index > 0 ? 1 + ((index - 1) % 5) : 0;
  return `var(--color-bucket-${slot})`;
}
