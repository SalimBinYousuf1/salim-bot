const express = require('express');
const router = express.Router();
const multer = require('multer');
const { dbHelpers } = require('./database');
const { generateStatus } = require('./ai');
const {
  sendMessage,
  sendStatus,
  requestPairingCode,
  getStatus,
} = require('./whatsapp');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

// Health
router.get('/health', (req, res) => {
  const st = getStatus();
  res.json({
    ok: true,
    status: st.status,
    phone: st.phone,
    timestamp: new Date().toISOString(),
  });
});

// WhatsApp connection status
router.get('/api/status', (req, res) => {
  res.json(getStatus());
});

// Request pairing code
router.post('/api/pair', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone number required' });
    const code = await requestPairingCode(phone.replace(/\D/g, ''));
    res.json({ code });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Send message
router.post('/api/send', async (req, res) => {
  try {
    const { jid, text } = req.body;
    if (!jid || !text) return res.status(400).json({ error: 'jid and text required' });
    await sendMessage(jid, text);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get chats
router.get('/api/chats', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  res.json(dbHelpers.getChats(limit));
});

// Get messages for a chat
router.get('/api/messages/:jid', (req, res) => {
  const jid = decodeURIComponent(req.params.jid);
  const limit = parseInt(req.query.limit) || 50;
  res.json(dbHelpers.getMessages(jid, limit));
});

// Post status
router.post('/api/status/post', upload.single('media'), async (req, res) => {
  try {
    const { text } = req.body;
    const media = req.file ? req.file.buffer : null;
    const mimeType = req.file ? req.file.mimetype : null;
    await sendStatus(text, media, mimeType);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// AI-generated status
router.post('/api/status/generate', async (req, res) => {
  try {
    const { topic } = req.body;
    const status = await generateStatus(topic || '');
    res.json({ status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Config CRUD
router.get('/api/config', (req, res) => {
  res.json(dbHelpers.getAllConfig());
});

router.post('/api/config', (req, res) => {
  try {
    const updates = req.body;
    for (const [key, value] of Object.entries(updates)) {
      dbHelpers.setConfig(key, String(value));
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// AI interaction history
router.get('/api/history', (req, res) => {
  const limit = parseInt(req.query.limit) || 100;
  const search = req.query.search || '';
  const interactions = dbHelpers.getAIInteractions(limit, search);
  const todayStart = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
  const todayCount = interactions.filter((i) => i.timestamp >= todayStart).length;
  res.json({
    total: interactions.length,
    today: todayCount,
    interactions,
  });
});

// Knowledge base
router.get('/api/knowledge', (req, res) => {
  res.json(dbHelpers.getKnowledgeBase());
});

router.post('/api/knowledge', (req, res) => {
  try {
    const { title, content, category } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'title and content required' });
    const result = dbHelpers.addKnowledge(title, content, category);
    res.json({ ok: true, id: result.lastInsertRowid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/knowledge/:id', (req, res) => {
  try {
    const { title, content, category } = req.body;
    dbHelpers.updateKnowledge(req.params.id, title, content, category);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/knowledge/:id', (req, res) => {
  try {
    dbHelpers.deleteKnowledge(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
