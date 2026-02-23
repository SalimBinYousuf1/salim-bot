const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function redisCommand(...args) {
  const res = await fetch(`${REDIS_URL}/${args.map(encodeURIComponent).join('/')}`, {
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` },
  });
  if (!res.ok) throw new Error(`Redis error: ${res.status} - ${await res.text()}`);
  return (await res.json()).result;
}

const redis = {
  get: (k) => redisCommand('GET', k),
  set: (k, v) => redisCommand('SET', k, v),
  del: (k) => redisCommand('DEL', k),
};

export default redis;
