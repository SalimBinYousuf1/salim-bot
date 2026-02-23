import { useRedisAuthState } from './session.js';
import { dbHelpers } from './database.js';
import { generateReply, analyzeImage } from './ai.js';
import QRCode from 'qrcode';

// Dynamic ESM import for baileys
const {
  default: makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getContentType,
} = await import('@whiskeysockets/baileys');

const { default: pino } = await import('pino');

let sock = null;
let qrCode = null;
let connectionStatus = 'disconnected';
let wsClients = new Set();
let reconnectAttempts = 0;

export function broadcast(event, data) {
  const msg = JSON.stringify({ event, data, ts: Date.now() });
  for (const client of wsClients) {
    try { if (client.readyState === 1) client.send(msg); } catch {}
  }
}

export function addWsClient(ws) {
  wsClients.add(ws);
  ws.send(JSON.stringify({ event: 'status', data: { status: connectionStatus, qr: qrCode }, ts: Date.now() }));
  ws.on('close', () => wsClients.delete(ws));
}

function typingDelay(text) {
  return new Promise(res => setTimeout(res, Math.min(1000 + text.length * 30, 4000) + Math.random() * 1000));
}

function extractText(message) {
  const type = getContentType(message);
  if (!type) return null;
  const m = message[type];
  if (type === 'conversation') return m;
  if (type === 'extendedTextMessage') return m?.text;
  if (type === 'imageMessage' || type === 'videoMessage') return m?.caption || null;
  return null;
}

export async function connectToWhatsApp() {
  connectionStatus = 'connecting';
  broadcast('status', { status: connectionStatus });

  const { state, saveCreds } = await useRedisAuthState();
  const { version } = await fetchLatestBaileysVersion();
  const logger = pino({ level: 'silent' });

  sock = makeWASocket({
    version, auth: state, logger,
    printQRInTerminal: false,
    browser: ['Salim AI', 'Chrome', '120.0.0'],
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      try {
        qrCode = await QRCode.toDataURL(qr);
        broadcast('qr', { qr: qrCode });
        console.log('QR code generated');
      } catch (e) { console.error('QR error:', e); }
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      connectionStatus = 'disconnected';
      broadcast('status', { status: connectionStatus });
      console.log('Connection closed, code:', code);
      if (code !== DisconnectReason.loggedOut) {
        reconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 60000);
        console.log(`Reconnecting in ${delay}ms`);
        setTimeout(connectToWhatsApp, delay);
      }
    }

    if (connection === 'open') {
      connectionStatus = 'connected';
      qrCode = null;
      reconnectAttempts = 0;
      broadcast('status', { status: connectionStatus, phone: sock.user?.id });
      console.log('WhatsApp connected:', sock.user?.id);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages: msgs, type }) => {
    if (type !== 'notify') return;
    for (const msg of msgs) {
      try { await handleMessage(msg); } catch (e) { console.error('Msg error:', e); }
    }
  });

  sock.ev.on('chats.upsert', (chats) => {
    for (const chat of chats) {
      dbHelpers.upsertChat({
        jid: chat.id, name: chat.name || chat.id.split('@')[0],
        is_group: chat.id.endsWith('@g.us'),
        last_message: '', last_timestamp: chat.conversationTimestamp || Math.floor(Date.now()/1000),
        unread_count: chat.unreadCount || 0,
      });
    }
    broadcast('chats_updated', {});
  });
}

async function handleMessage(msg) {
  if (!msg.message || msg.key.fromMe) return;
  const jid = msg.key.remoteJid;
  const isGroup = jid.endsWith('@g.us');
  const sender = isGroup ? msg.key.participant : jid;
  const senderName = msg.pushName || sender?.split('@')[0];
  const text = extractText(msg.message);
  const msgType = getContentType(msg.message);

  dbHelpers.saveMessage({ message_id: msg.key.id, jid, from_me: 0, sender, text: text || `[${msgType}]`, media_type: msgType !== 'conversation' && msgType !== 'extendedTextMessage' ? msgType : null, timestamp: msg.messageTimestamp });
  dbHelpers.upsertChat({ jid, name: isGroup ? jid : senderName, is_group: isGroup, last_message: text || `[${msgType}]`, last_timestamp: msg.messageTimestamp });
  broadcast('new_message', { jid, sender, senderName, text: text || `[${msgType}]`, timestamp: msg.messageTimestamp, isGroup });

  const cfg = dbHelpers.getAllConfig();

  if (isGroup) {
    if (cfg.group_reactions !== 'true') return;
    const emojis = ['👍','❤️','😂','🔥','👏','😮','🎉'];
    try { await sock.sendMessage(jid, { react: { text: emojis[Math.floor(Math.random() * emojis.length)], key: msg.key } }); } catch {}
    return;
  }

  if (cfg.auto_reply !== 'true' || (!text && msgType !== 'imageMessage')) return;

  let prompt = text || 'What is in this image?';
  if (msgType === 'imageMessage') {
    try {
      const buffer = await sock.downloadMediaMessage(msg, 'buffer');
      const desc = await analyzeImage(buffer.toString('base64'), 'image/jpeg', text || 'Describe this image');
      prompt = text ? `${text}\n\n[Image: ${desc}]` : desc;
    } catch (e) { console.error('Image download error:', e.message); }
  }

  try { await sock.sendPresenceUpdate('composing', jid); } catch {}
  const aiReply = await generateReply(jid, prompt, senderName);
  await typingDelay(aiReply);

  try {
    await sock.sendPresenceUpdate('paused', jid);
    await sock.sendMessage(jid, { text: aiReply }, { quoted: msg });
    dbHelpers.saveMessage({ message_id: `out_${msg.key.id}`, jid, from_me: 1, sender: sock.user?.id, text: aiReply, timestamp: Math.floor(Date.now()/1000) });
    broadcast('new_message', { jid, sender: sock.user?.id, text: aiReply, timestamp: Math.floor(Date.now()/1000), fromMe: true });
  } catch (e) { console.error('Send error:', e.message); }
}

export async function sendMessage(jid, text) {
  if (!sock || connectionStatus !== 'connected') throw new Error('WhatsApp not connected');
  const result = await sock.sendMessage(jid, { text });
  dbHelpers.saveMessage({ message_id: result.key.id, jid, from_me: 1, sender: sock.user?.id, text, timestamp: Math.floor(Date.now()/1000) });
  return result;
}

export async function sendStatus(text, mediaBuffer, mimeType) {
  if (!sock || connectionStatus !== 'connected') throw new Error('WhatsApp not connected');
  if (mediaBuffer) return sock.sendMessage('status@broadcast', { image: mediaBuffer, caption: text || '' });
  return sock.sendMessage('status@broadcast', { text });
}

export async function requestPairingCode(phoneNumber) {
  if (!sock) throw new Error('Socket not initialized');
  return sock.requestPairingCode(phoneNumber);
}

export function getStatus() {
  return { status: connectionStatus, qr: qrCode, phone: sock?.user?.id || null };
}
