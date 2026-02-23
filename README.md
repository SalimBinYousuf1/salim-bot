# Salim Backend

WhatsApp AI Agent backend built with Node.js, Baileys, and NVIDIA AI.

## Deploy to Render.com

1. Upload this folder to a GitHub repo named `salim-backend`
2. Go to [render.com](https://render.com) → New → Blueprint
3. Connect your GitHub repo
4. Render reads `render.yaml` and auto-configures everything
5. Click "Apply" — your backend deploys automatically

Your backend URL will be: `https://salim-bot.onrender.com`

## Keep Alive 24/7

Set up UptimeRobot (free) to ping `https://salim-bot.onrender.com/health` every 5 minutes.

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | /health | Health check |
| GET | /api/status | WhatsApp connection status |
| POST | /api/pair | Request phone pairing code |
| POST | /api/send | Send a message |
| GET | /api/chats | List all chats |
| GET | /api/messages/:jid | Get messages for a chat |
| POST | /api/status/post | Post WhatsApp status |
| POST | /api/status/generate | AI-generate a status |
| GET | /api/config | Get configuration |
| POST | /api/config | Update configuration |
| GET | /api/history | AI interaction history |
| GET | /api/knowledge | Knowledge base items |
| POST | /api/knowledge | Add knowledge item |
| PUT | /api/knowledge/:id | Update knowledge item |
| DELETE | /api/knowledge/:id | Delete knowledge item |

## WebSocket

Connect to `wss://salim-bot.onrender.com/ws` for real-time events:
- `status` — connection status updates
- `qr` — QR code for scanning
- `new_message` — incoming/outgoing messages
- `chats_updated` — chat list updated

## Local Development

```bash
npm install
node src/index.js
```
