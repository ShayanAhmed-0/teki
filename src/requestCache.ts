/**
 * Short-lived memo for the identity lookups every API request makes (session → user, user → organization
 * context). Each is a database round trip (100-200 ms to Atlas from the host), and a signed-in request made
 * four or five of them in a row before doing any work.
 *
 * Any request that can change data clears the whole memo, before it runs and again when it finishes (see
 * server.ts), so sign-outs, role changes and removals apply at once. A generation counter stops a read that
 * started before such a change from storing what it read. The TTL only bounds staleness from other processes.
 */
const TTL_MS = 15_000;
const MAX_ENTRIES = 5_000;
const store = new Map<string, { at: number; value: unknown }>();
let generation = 0;

export async function memo<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const gen = generation;
  const value = await load();
  if (gen === generation) {
    if (store.size >= MAX_ENTRIES) store.clear();
    store.set(key, { at: Date.now(), value });
  }
  return value;
}

export function clearMemo(): void {
  generation++;
  store.clear();
}
