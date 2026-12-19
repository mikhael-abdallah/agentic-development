// Require an entry for every supported topic and resolve keys without
// consulting inherited object properties.
export function catalog<K extends string, V>(entries: Record<K, V>) {
  const items = new Map<string, V>(Object.entries<V>(entries));
  return (key: K) => {
    const item = items.get(key);
    if (!item) throw new Error("Unknown lesson");
    return item;
  };
}
