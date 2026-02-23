const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'salim.db'));

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT UNIQUE,
    jid TEXT NOT NULL,
    from_me INTEGER DEFAULT 0,
    sender TEXT,
    text TEXT,
    media_type TEXT,
    media_url TEXT,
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
  CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp);
  CREATE INDEX IF NOT EXISTS idx_ai_interactions_jid ON ai_interactions(jid);
  CREATE INDEX IF NOT EXISTS idx_ai_interactions_timestamp ON ai_interactions(timestamp);
  CREATE INDEX IF NOT EXISTS idx_chat_memory_jid ON chat_memory(jid);
`);

// Default config values
const defaultConfig = {
  agent_name: 'Salim',
  personality_tone: 'friendly',
  humor_level: 'medium',
  custom_instructions: '',
  auto_reply: 'true',
  group_reactions: 'true',
  temperature: '0.8',
  max_tokens: '1024',
};

const insertConfig = db.prepare(
  'INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)'
);
for (const [key, value] of Object.entries(defaultConfig)) {
  insertConfig.run(key, value);
}

// Helpers
const dbHelpers = {
  getConfig(key) {
    const row = db.prepare('SELECT value FROM config WHERE key = ?').get(key);
    return row ? row.value : null;
  },

  setConfig(key, value) {
    db.prepare(
      'INSERT OR REPLACE INTO config (key, value, updated_at) VALUES (?, ?, strftime(\'%s\',\'now\'))'
    ).run(key, value);
  },

  getAllConfig() {
    const rows = db.prepare('SELECT key, value FROM config').all();
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },

  saveMessage(msg) {
    db.prepare(
      `INSERT OR IGNORE INTO messages
        (message_id, jid, from_me, sender, text, media_type, media_url, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msg.message_id,
      msg.jid,
      msg.from_me ? 1 : 0,
      msg.sender,
      msg.text,
      msg.media_type,
      msg.media_url,
      msg.timestamp
    );
  },

  upsertChat(chat) {
    db.prepare(
      `INSERT INTO chats (jid, name, is_group, last_message, last_timestamp, unread_count, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, strftime('%s','now'))
        ON CONFLICT(jid) DO UPDATE SET
          name = excluded.name,
          last_message = excluded.last_message,
          last_timestamp = excluded.last_timestamp,
          unread_count = excluded.unread_count,
          updated_at = strftime('%s','now')`
    ).run(
      chat.jid,
      chat.name,
      chat.is_group ? 1 : 0,
      chat.last_message,
      chat.last_timestamp,
      chat.unread_count || 0
    );
  },

  getChats(limit = 50) {
    return db
      .prepare(
        'SELECT * FROM chats ORDER BY last_timestamp DESC LIMIT ?'
      )
      .all(limit);
  },

  getMessages(jid, limit = 50) {
    return db
      .prepare(
        'SELECT * FROM messages WHERE jid = ? ORDER BY timestamp DESC LIMIT ?'
      )
      .all(jid, limit)
      .reverse();
  },

  saveAIInteraction(data) {
    db.prepare(
      `INSERT INTO ai_interactions (jid, sender, user_message, ai_response, model_used, tokens_used)
        VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      data.jid,
      data.sender,
      data.user_message,
      data.ai_response,
      data.model_used,
      data.tokens_used || 0
    );
  },

  getAIInteractions(limit = 100, search = '') {
    if (search) {
      return db
        .prepare(
          `SELECT * FROM ai_interactions
            WHERE user_message LIKE ? OR ai_response LIKE ?
            ORDER BY timestamp DESC LIMIT ?`
        )
        .all(`%${search}%`, `%${search}%`, limit);
    }
    return db
      .prepare(
        'SELECT * FROM ai_interactions ORDER BY timestamp DESC LIMIT ?'
      )
      .all(limit);
  },

  getChatMemory(jid, limit = 10) {
    return db
      .prepare(
        'SELECT role, content FROM chat_memory WHERE jid = ? ORDER BY timestamp DESC LIMIT ?'
      )
      .all(jid, limit)
      .reverse();
  },

  addChatMemory(jid, role, content) {
    db.prepare(
      'INSERT INTO chat_memory (jid, role, content) VALUES (?, ?, ?)'
    ).run(jid, role, content);
    // Keep only last 20 messages per chat
    db.prepare(
      `DELETE FROM chat_memory WHERE jid = ? AND id NOT IN
        (SELECT id FROM chat_memory WHERE jid = ? ORDER BY timestamp DESC LIMIT 20)`
    ).run(jid, jid);
  },

  // Knowledge base
  getKnowledgeBase() {
    return db.prepare('SELECT * FROM knowledge_base ORDER BY created_at DESC').all();
  },

  addKnowledge(title, content, category = 'general') {
    return db
      .prepare(
        'INSERT INTO knowledge_base (title, content, category) VALUES (?, ?, ?)'
      )
      .run(title, content, category);
  },

  updateKnowledge(id, title, content, category) {
    return db
      .prepare(
        `UPDATE knowledge_base SET title=?, content=?, category=?,
          updated_at=strftime('%s','now') WHERE id=?`
      )
      .run(title, content, category, id);
  },

  deleteKnowledge(id) {
    return db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(id);
  },
};

module.exports = { db, dbHelpers };
