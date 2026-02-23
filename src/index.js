import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import router from './routes.js';
import { connectToWhatsApp, addWsClient } from './whatsapp.js';

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '16mb' }));
app.use(express.urlencoded({ extended: true, limit: '16mb' }));
app.use('/', router);

wss.on('connection', (ws) => {
  console.log('WS client connected');
  addWsClient(ws);
  ws.on('error', (e) => console.error('WS error:', e.message));
});

server.listen(PORT, () => {
  console.log(`Salim backend running on port ${PORT}`);
  connectToWhatsApp().catch(console.error);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('uncaughtException', (e) => console.error('Uncaught:', e));
process.on('unhandledRejection', (r) => console.error('Unhandled:', r));
