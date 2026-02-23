import { Router } from 'express';
import multer from 'multer';
import { dbHelpers } from './database.js';
import { generateStatus } from './ai.js';
import { sendMessage, sendStatus, requestPairingCode, getStatus } from './whatsapp.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

router.get('/health', (req, res) => {
  const st = getStatus();
  res.json({ ok: true, status: st.status, phone: st.phone, timestamp: new Date().toISOString() });
});

router.get('/api/status', (req, res) => res.json(getStatus()));

router.post('/api/pair', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone number required' });
    const code = await requestPairingCode(phone.replace(/\D/g, ''));
    res.json({ code });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/api/send', async (req, res) => {
  try {
    const { jid, text } = req.body;
    if (!jid || !text) return res.status(400).json({ error: 'jid and text required' });
    await sendMessage(jid, text);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/api/chats', (req, res) => res.json(dbHelpers.getChats(parseInt(req.query.limit) || 50)));

router.get('/api/messages/:jid', (req, res) => {
  res.json(dbHelpers.getMessages(decodeURIComponent(req.params.jid), parseInt(req.query.limit) || 50));
});

router.post('/api/status/post', upload.single('media'), async (req, res) => {
  try {
    await sendStatus(req.body.text, req.file?.buffer, req.file?.mimetype);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/api/status/generate', async (req, res) => {
  try { res.json({ status: await generateStatus(req.body.topic || '') }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/api/config', (req, res) => res.json(dbHelpers.getAllConfig()));
router.post('/api/config', (req, res) => {
  try {
    for (const [k, v] of Object.entries(req.body)) dbHelpers.setConfig(k, String(v));
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/api/history', (req, res) => {
  const interactions = dbHelpers.getAIInteractions(parseInt(req.query.limit) || 100, req.query.search || '');
  const todayStart = Math.floor(new Date().setHours(0,0,0,0) / 1000);
  res.json({ total: interactions.length, today: interactions.filter(i => i.timestamp >= todayStart).length, interactions });
});

router.get('/api/knowledge', (req, res) => res.json(dbHelpers.getKnowledgeBase()));
router.post('/api/knowledge', (req, res) => {
  try {
    const { title, content, category } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'title and content required' });
    const r = dbHelpers.addKnowledge(title, content, category);
    res.json({ ok: true, id: r.lastInsertRowid });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.put('/api/knowledge/:id', (req, res) => {
  try { dbHelpers.updateKnowledge(req.params.id, req.body.title, req.body.content, req.body.category); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/api/knowledge/:id', (req, res) => {
  try { dbHelpers.deleteKnowledge(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
