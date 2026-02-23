import redis from './redis.js';

const KEY_PREFIX = 'salim:session:';

export async function useRedisAuthState() {
  async function readData(file) {
    try {
      const data = await redis.get(`${KEY_PREFIX}${file}`);
      if (!data) return null;
      return JSON.parse(data, (_, value) => {
        if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
        return value;
      });
    } catch { return null; }
  }

  async function writeData(file, data) {
    try { await redis.set(`${KEY_PREFIX}${file}`, JSON.stringify(data)); } catch (e) { console.error('Redis write:', e.message); }
  }

  async function removeData(file) {
    try { await redis.del(`${KEY_PREFIX}${file}`); } catch {}
  }

  const creds = (await readData('creds')) || { noiseKey: undefined };

  const state = {
    creds,
    keys: {
      async get(type, ids) {
        const data = {};
        await Promise.all(ids.map(async id => {
          const v = await readData(`${type}-${id}`);
          if (v) data[id] = v;
        }));
        return data;
      },
      async set(data) {
        const tasks = [];
        for (const [type, typeData] of Object.entries(data)) {
          for (const [id, value] of Object.entries(typeData)) {
            tasks.push(value ? writeData(`${type}-${id}`, value) : removeData(`${type}-${id}`));
          }
        }
        await Promise.all(tasks);
      },
    },
  };

  const saveCreds = () => writeData('creds', state.creds);
  return { state, saveCreds };
}
