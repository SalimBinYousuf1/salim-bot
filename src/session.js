// Baileys auth state stored in Upstash Redis for persistence across Render restarts
const redis = require('./redis');

const KEY_PREFIX = 'salim:session:';

async function useRedisAuthState() {
  async function readData(file) {
    try {
      const data = await redis.get(`${KEY_PREFIX}${file}`);
      if (!data) return null;
      return JSON.parse(data, (key, value) => {
        if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
          return Buffer.from(value.data);
        }
        return value;
      });
    } catch {
      return null;
    }
  }

  async function writeData(file, data) {
    try {
      await redis.set(`${KEY_PREFIX}${file}`, JSON.stringify(data));
    } catch (err) {
      console.error('Redis write error:', err.message);
    }
  }

  async function removeData(file) {
    try {
      await redis.del(`${KEY_PREFIX}${file}`);
    } catch {}
  }

  const creds = (await readData('creds')) || { noiseKey: undefined };

  const state = {
    creds,
    keys: {
      async get(type, ids) {
        const data = {};
        await Promise.all(
          ids.map(async (id) => {
            const value = await readData(`${type}-${id}`);
            if (value) data[id] = value;
          })
        );
        return data;
      },
      async set(data) {
        const tasks = [];
        for (const [type, typeData] of Object.entries(data)) {
          for (const [id, value] of Object.entries(typeData)) {
            if (value) {
              tasks.push(writeData(`${type}-${id}`, value));
            } else {
              tasks.push(removeData(`${type}-${id}`));
            }
          }
        }
        await Promise.all(tasks);
      },
    },
  };

  const saveCreds = async () => {
    await writeData('creds', state.creds);
  };

  return { state, saveCreds };
}

module.exports = { useRedisAuthState };
