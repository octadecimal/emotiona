export function pluralizeSymbol(name: string, count: number): string {
  if (count === 1) return name;
  if (/(?:s|x|z|ch|sh)$/iu.test(name)) return `${name}es`;
  if (/[bcdfghjklmnpqrstvwxyz]y$/iu.test(name))
    return `${name.slice(0, -1)}ies`;
  return `${name}s`;
}
