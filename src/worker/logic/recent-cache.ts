/**
 * A memo with a ceiling: the least recently used entry goes first once it is
 * full.
 *
 * What the logic readers cache is keyed by a theory's text, and those texts
 * are not a fixed set — every hosted theory an instructor saves is a new one.
 * A cache with no ceiling keeps every theory a long-running server has ever
 * read. A page or a grading request touches a handful, so a ceiling costs a
 * rebuild only when something long unused comes back, and a rebuild gives
 * the same answer: eviction changes speed, never results.
 */
export class RecentCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly limit: number) {}

  /** How many entries are held now; for tests. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * The value cached for `key`, made by `make` if there is none. A `null` or
   * `undefined` value is cached like any other.
   */
  getOrCreate(key: K, make: () => V): V {
    if (this.entries.has(key)) {
      const value = this.entries.get(key) as V;

      // Re-inserted so the Map's order is recency: the oldest key is first out.
      this.entries.delete(key);
      this.entries.set(key, value);

      return value;
    }

    const value = make();
    this.entries.set(key, value);

    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.limit) {
        break;
      }

      this.entries.delete(oldest);
    }

    return value;
  }

  /** Forget `key`: for a value that turned out not to be worth keeping. */
  delete(key: K): void {
    this.entries.delete(key);
  }
}
