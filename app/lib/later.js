// later.js: a number that is slow to get. asking returns the last known value
// at once and fetches a new one in the background, so no page waits for it.
export function later(load, { ttl = 300000, key = () => "" } = {}) {
  let value = null, valueKey, triedKey, at = 0, busy = false;
  const run = async (now) => {
    busy = true;
    triedKey = now;
    try {
      value = await load();
      valueKey = now;
    } catch (e) {
      console.log("count failed:", String(e?.message || e));
    } finally {
      at = Date.now();
      busy = false;
    }
  };
  const get = () => {
    const now = key();
    if (!busy && (Date.now() - at >= ttl || triedKey !== now)) run(now);
    return valueKey === now ? value : null;
  };
  get.expire = () => { at = 0; };
  return get;
}
