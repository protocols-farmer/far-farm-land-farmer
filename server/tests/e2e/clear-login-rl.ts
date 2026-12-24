const ROOT = `${import.meta.dirname}/../..`;
const { createHash } = await import("node:crypto");
const { REDIS_KEY_PREFIX, REDIS_URL } = await import(`${ROOT}/src/config/env.ts`);
const Redis = (await import(`${ROOT}/node_modules/ioredis/built/index.js`)).default;
const r = new Redis(REDIS_URL);
let n = 0;
for (const name of ["feadmsuper", "feadmadmin", "feadmadmin2", "feadmmember", "feadmmember2", "feadmmember3", "feadmmember4"]) {
  const h = createHash("sha256").update(name).digest("hex");
  const keys = await r.keys(`${REDIS_KEY_PREFIX}rl:login:account:${h}|*`);
  for (const k of keys) { await r.del(k); n++; }
}
console.log("cleared", n);
r.disconnect();
