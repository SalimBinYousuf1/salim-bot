try { require('dotenv').config(); } catch {} // optional, Render injects env vars directly
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const cors = require('cors');
const routes = require('./routes');
const { connectToWhatsApp, addWsClient } = require('./whatsapp');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '16mb' }));
app.use(express.urlencoded({ extended: true, limit: '16mb' }));

// Routes
app.use('/', routes);

// WebSocket
wss.on('connection', (ws) => {
  console.log('WebSocket client connected');
  addWsClient(ws);
  ws.on('error', (err) => console.error('WS error:', err.message));
});

// Start server
server.listen(PORT, () => {
  console.log(`Salim backend running on port ${PORT}`);
  // Connect to WhatsApp
  connectToWhatsApp().catch((err) => {
    console.error('Initial WhatsApp connection error:', err);
    // Will auto-retry via reconnect logic
  });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down...');
  server.close(() => process.exit(0));
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});
