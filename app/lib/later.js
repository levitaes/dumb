// later.js: a number that is slow to get. asking returns the last known value
// at once and fetches a new one in the background, so no page waits for it.
export function later(load, { ttl = 300000, key = () => "" } = {}) {
  let value = null, valueKey, triedKey, at = 0, busy = false, version = 0, running = null;
  const load1 = async (now) => {
    busy = true;
    triedKey = now;
    const started = version;
    try {
      const loaded = await load();
      if (started === version) { value = loaded; valueKey = now; }
    } catch (e) {
      console.log("count failed:", String(e?.message || e));
    } finally {
      at = Date.now();
      busy = false;
      if (started !== version) run(key());   // expired while loading
    }
  };
  const run = (now) => (running = load1(now));
  const get = () => {
    const now = key();
    if (!busy && (Date.now() - at >= ttl || triedKey !== now)) run(now);
    return valueKey === now ? value : null;
  };
  // whatever the number counts has changed: fetch now, so the next page has it
  get.expire = () => {
    version++;
    if (!busy) run(key());
  };
  // for a number that has to be current: fetch it now and wait, but never for long
  get.fresh = async (wait = 1500) => {
    const now = key();
    if (!busy) run(now);
    await Promise.race([running, Bun.sleep(wait)]);
    return valueKey === now ? value : null;
  };
  return get;
}
