import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'salim.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE,
    jid TEXT NOT NULL,
    from_me INTEGER DEFAULT 0,
    sender TEXT,
    text TEXT,
    media_type TEXT,
    timestamp INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT UNIQUE NOT NULL,
    name TEXT,
    is_group INTEGER DEFAULT 0,
    last_message TEXT,
    last_timestamp INTEGER,
    unread_count INTEGER DEFAULT 0,
    updated_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS ai_interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    sender TEXT,
    user_message TEXT,
    ai_response TEXT,
    model_used TEXT,
    tokens_used INTEGER,
    timestamp INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS knowledge_base (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    category TEXT DEFAULT 'general',
    created_at INTEGER DEFAULT (strftime('%s','now')),
    updated_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE TABLE IF NOT EXISTS chat_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    timestamp INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_messages_jid ON messages(jid);
  CREATE INDEX IF NOT EXISTS idx_ai_jid ON ai_interactions(jid);
  CREATE INDEX IF NOT EXISTS idx_memory_jid ON chat_memory(jid);
`);

const defaults = {
  agent_name: 'Salim', personality_tone: 'friendly', humor_level: 'medium',
  custom_instructions: '', auto_reply: 'true', group_reactions: 'true',
  temperature: '0.8', max_tokens: '1024',
};
const ins = db.prepare('INSERT OR IGNORE INTO config (key,value) VALUES (?,?)');
for (const [k, v] of Object.entries(defaults)) ins.run(k, v);

export const dbHelpers = {
  getConfig: (key) => db.prepare('SELECT value FROM config WHERE key=?').get(key)?.value ?? null,
  setConfig: (key, value) => db.prepare("INSERT OR REPLACE INTO config (key,value,updated_at) VALUES (?,?,strftime('%s','now'))").run(key, value),
  getAllConfig() {
    return Object.fromEntries(db.prepare('SELECT key,value FROM config').all().map(r => [r.key, r.value]));
  },
  saveMessage(m) {
    db.prepare('INSERT OR IGNORE INTO messages (message_id,jid,from_me,sender,text,media_type,timestamp) VALUES (?,?,?,?,?,?,?)')
      .run(m.message_id, m.jid, m.from_me ? 1 : 0, m.sender, m.text, m.media_type, m.timestamp);
  },
  upsertChat(c) {
    db.prepare(`INSERT INTO chats (jid,name,is_group,last_message,last_timestamp,unread_count,updated_at)
      VALUES (?,?,?,?,?,?,strftime('%s','now'))
      ON CONFLICT(jid) DO UPDATE SET name=excluded.name,last_message=excluded.last_message,
      last_timestamp=excluded.last_timestamp,unread_count=excluded.unread_count,updated_at=strftime('%s','now')`)
      .run(c.jid, c.name, c.is_group ? 1 : 0, c.last_message, c.last_timestamp, c.unread_count || 0);
  },
  getChats: (limit=50) => db.prepare('SELECT * FROM chats ORDER BY last_timestamp DESC LIMIT ?').all(limit),
  getMessages: (jid, limit=50) => db.prepare('SELECT * FROM messages WHERE jid=? ORDER BY timestamp DESC LIMIT ?').all(jid, limit).reverse(),
  saveAIInteraction(d) {
    db.prepare('INSERT INTO ai_interactions (jid,sender,user_message,ai_response,model_used,tokens_used) VALUES (?,?,?,?,?,?)')
      .run(d.jid, d.sender, d.user_message, d.ai_response, d.model_used, d.tokens_used || 0);
  },
  getAIInteractions(limit=100, search='') {
    if (search) return db.prepare('SELECT * FROM ai_interactions WHERE user_message LIKE ? OR ai_response LIKE ? ORDER BY timestamp DESC LIMIT ?').all(`%${search}%`, `%${search}%`, limit);
    return db.prepare('SELECT * FROM ai_interactions ORDER BY timestamp DESC LIMIT ?').all(limit);
  },
  getChatMemory: (jid, limit=10) => db.prepare('SELECT role,content FROM chat_memory WHERE jid=? ORDER BY timestamp DESC LIMIT ?').all(jid, limit).reverse(),
  addChatMemory(jid, role, content) {
    db.prepare('INSERT INTO chat_memory (jid,role,content) VALUES (?,?,?)').run(jid, role, content);
    db.prepare('DELETE FROM chat_memory WHERE jid=? AND id NOT IN (SELECT id FROM chat_memory WHERE jid=? ORDER BY timestamp DESC LIMIT 20)').run(jid, jid);
  },
  getKnowledgeBase: () => db.prepare('SELECT * FROM knowledge_base ORDER BY created_at DESC').all(),
  addKnowledge: (title, content, category='general') => db.prepare('INSERT INTO knowledge_base (title,content,category) VALUES (?,?,?)').run(title, content, category),
  updateKnowledge: (id, title, content, category) => db.prepare("UPDATE knowledge_base SET title=?,content=?,category=?,updated_at=strftime('%s','now') WHERE id=?").run(title, content, category, id),
  deleteKnowledge: (id) => db.prepare('DELETE FROM knowledge_base WHERE id=?').run(id),
};
