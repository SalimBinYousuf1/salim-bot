const {
  default: makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeInMemoryStore,
  proto,
  getContentType,
} = require('@whiskeysockets/baileys');
const { useRedisAuthState } = require('./session');
const { dbHelpers } = require('./database');
const { generateReply, analyzeImage } = require('./ai');
const pino = require('pino');
const QRCode = require('qrcode');

let sock = null;
let qrCode = null;
let connectionStatus = 'disconnected'; // disconnected | connecting | connected
let wsClients = new Set();
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 60000;

// Broadcast to all WebSocket clients
function broadcast(event, data) {
  const msg = JSON.stringify({ event, data, ts: Date.now() });
  for (const client of wsClients) {
    try {
      if (client.readyState === 1) client.send(msg);
    } catch {}
  }
}

function addWsClient(ws) {
  wsClients.add(ws);
  // Send current state immediately
  ws.send(
    JSON.stringify({
      event: 'status',
      data: { status: connectionStatus, qr: qrCode },
      ts: Date.now(),
    })
  );
  ws.on('close', () => wsClients.delete(ws));
}

// Human-like typing delay
function typingDelay(text) {
  const base = 1000;
  const perChar = 30;
  const delay = Math.min(base + text.length * perChar, 4000);
  return new Promise((res) => setTimeout(res, delay + Math.random() * 1000));
}

// Extract text from message
function extractText(message) {
  const type = getContentType(message);
  if (!type) return null;
  const msg = message[type];
  if (type === 'conversation') return msg;
  if (type === 'extendedTextMessage') return msg?.text;
  if (type === 'imageMessage') return msg?.caption || null;
  if (type === 'videoMessage') return msg?.caption || null;
  return null;
}

async function connectToWhatsApp() {
  connectionStatus = 'connecting';
  broadcast('status', { status: connectionStatus });

  const { state, saveCreds } = await useRedisAuthState();
  const { version } = await fetchLatestBaileysVersion();

  const logger = pino({ level: 'silent' });

  sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: false,
    browser: ['Salim AI', 'Chrome', '120.0.0'],
    generateHighQualityLinkPreview: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        qrCode = await QRCode.toDataURL(qr);
        broadcast('qr', { qr: qrCode });
        console.log('New QR code generated');
      } catch (err) {
        console.error('QR generation error:', err);
      }
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      connectionStatus = 'disconnected';
      broadcast('status', { status: connectionStatus });
      console.log(`Connection closed. Reason: ${code}, Logged out: ${loggedOut}`);

      if (!loggedOut) {
        reconnectAttempts++;
        const delay = Math.min(
          1000 * Math.pow(2, reconnectAttempts),
          MAX_RECONNECT_DELAY
        );
        console.log(`Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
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

  // Handle incoming messages
  sock.ev.on('messages.upsert', async ({ messages: msgs, type }) => {
    if (type !== 'notify') return;

    for (const msg of msgs) {
      try {
        await handleMessage(msg);
      } catch (err) {
        console.error('Message handling error:', err);
      }
    }
  });

  // Chats update
  sock.ev.on('chats.upsert', (chats) => {
    for (const chat of chats) {
      dbHelpers.upsertChat({
        jid: chat.id,
        name: chat.name || chat.id.split('@')[0],
        is_group: chat.id.endsWith('@g.us'),
        last_message: '',
        last_timestamp: chat.conversationTimestamp || Date.now() / 1000,
        unread_count: chat.unreadCount || 0,
      });
    }
    broadcast('chats_updated', {});
  });

  return sock;
}

async function handleMessage(msg) {
  if (!msg.message || msg.key.fromMe) return;

  const jid = msg.key.remoteJid;
  const isGroup = jid.endsWith('@g.us');
  const sender = isGroup ? msg.key.participant : jid;
  const senderName = msg.pushName || sender?.split('@')[0];

  const text = extractText(msg.message);
  const msgType = getContentType(msg.message);

  // Save message to DB
  dbHelpers.saveMessage({
    message_id: msg.key.id,
    jid,
    from_me: 0,
    sender,
    text: text || `[${msgType}]`,
    media_type: msgType !== 'conversation' && msgType !== 'extendedTextMessage' ? msgType : null,
    timestamp: msg.messageTimestamp,
  });

  // Update chat
  dbHelpers.upsertChat({
    jid,
    name: isGroup ? (msg.key?.remoteJid || jid) : senderName,
    is_group: isGroup,
    last_message: text || `[${msgType}]`,
    last_timestamp: msg.messageTimestamp,
  });

  broadcast('new_message', {
    jid,
    sender,
    senderName,
    text: text || `[${msgType}]`,
    timestamp: msg.messageTimestamp,
    isGroup,
  });

  const config = dbHelpers.getAllConfig();

  // GROUP: react with emoji only, NEVER send text
  if (isGroup) {
    if (config.group_reactions !== 'true') return;
    const emojis = ['👍', '❤️', '😂', '🔥', '👏', '😮', '🎉'];
    const emoji = emojis[Math.floor(Math.random() * emojis.length)];
    try {
      await sock.sendMessage(jid, {
        react: { text: emoji, key: msg.key },
      });
    } catch {}
    return;
  }

  // PRIVATE: AI auto-reply
  if (config.auto_reply !== 'true') return;
  if (!text && msgType !== 'imageMessage') return;

  let prompt = text || 'What do you see in this image?';

  // If image, analyze it first
  if (msgType === 'imageMessage') {
    try {
      const buffer = await sock.downloadMediaMessage(msg, 'buffer');
      const base64 = buffer.toString('base64');
      const imageDesc = await analyzeImage(base64, 'image/jpeg', text || 'Describe this image');
      prompt = text
        ? `${text}\n\n[Image content: ${imageDesc}]`
        : `Someone sent me an image. ${imageDesc}`;
    } catch (err) {
      console.error('Image download error:', err.message);
    }
  }

  // Typing indicator + delay
  try {
    await sock.sendPresenceUpdate('composing', jid);
  } catch {}

  const aiReply = await generateReply(jid, prompt, senderName);
  await typingDelay(aiReply);

  try {
    await sock.sendPresenceUpdate('paused', jid);
    await sock.sendMessage(jid, { text: aiReply }, { quoted: msg });

    // Save our reply
    dbHelpers.saveMessage({
      message_id: `out_${msg.key.id}`,
      jid,
      from_me: 1,
      sender: sock.user?.id,
      text: aiReply,
      timestamp: Math.floor(Date.now() / 1000),
    });

    broadcast('new_message', {
      jid,
      sender: sock.user?.id,
      text: aiReply,
      timestamp: Math.floor(Date.now() / 1000),
      fromMe: true,
    });
  } catch (err) {
    console.error('Send message error:', err.message);
  }
}

async function sendMessage(jid, text) {
  if (!sock || connectionStatus !== 'connected') {
    throw new Error('WhatsApp not connected');
  }
  const result = await sock.sendMessage(jid, { text });
  dbHelpers.saveMessage({
    message_id: result.key.id,
    jid,
    from_me: 1,
    sender: sock.user?.id,
    text,
    timestamp: Math.floor(Date.now() / 1000),
  });
  return result;
}

async function sendStatus(text, mediaBuffer, mimeType) {
  if (!sock || connectionStatus !== 'connected') {
    throw new Error('WhatsApp not connected');
  }
  if (mediaBuffer) {
    return sock.sendMessage('status@broadcast', {
      image: mediaBuffer,
      caption: text || '',
    });
  }
  return sock.sendMessage('status@broadcast', {
    text: text,
  });
}

async function requestPairingCode(phoneNumber) {
  if (!sock) throw new Error('Socket not initialized');
  const code = await sock.requestPairingCode(phoneNumber);
  return code;
}

function getStatus() {
  return {
    status: connectionStatus,
    qr: qrCode,
    phone: sock?.user?.id || null,
  };
}

module.exports = {
  connectToWhatsApp,
  addWsClient,
  sendMessage,
  sendStatus,
  requestPairingCode,
  getStatus,
};
