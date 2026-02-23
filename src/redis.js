// Upstash Redis REST API client using native fetch (no redis package)
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function redisCommand(...args) {
  const url = `${REDIS_URL}`;
  const res = await fetch(`${url}/${args.map(encodeURIComponent).join('/')}`, {
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Redis error: ${res.status} - ${text}`);
  }
  const data = await res.json();
  return data.result;
}

const redis = {
  async get(key) {
    return redisCommand('GET', key);
  },
  async set(key, value) {
    return redisCommand('SET', key, value);
  },
  async del(key) {
    return redisCommand('DEL', key);
  },
  async hset(key, field, value) {
    return redisCommand('HSET', key, field, value);
  },
  async hget(key, field) {
    return redisCommand('HGET', key, field);
  },
  async hgetall(key) {
    return redisCommand('HGETALL', key);
  },
  async hdel(key, field) {
    return redisCommand('HDEL', key, field);
  },
  async keys(pattern) {
    return redisCommand('KEYS', pattern);
  },
  async expire(key, seconds) {
    return redisCommand('EXPIRE', key, seconds);
  },
};

module.exports = redis;
