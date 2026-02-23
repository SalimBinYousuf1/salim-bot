import { dbHelpers } from './database.js';

const NVIDIA_BASE_URL = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const PRIMARY_MODEL = process.env.PRIMARY_MODEL || 'moonshotai/kimi-k2-instruct';
const FALLBACK_MODEL = process.env.FALLBACK_MODEL || 'meta/llama-3.3-70b-instruct';
const VISION_MODEL = process.env.VISION_MODEL || 'microsoft/phi-3.5-vision-instruct';

function stripMarkdown(text) {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1').replace(/_(.*?)_/g, '$1')
    .replace(/`{1,3}(.*?)`{1,3}/gs, '$1').replace(/#{1,6}\s+/g, '')
    .replace(/^\s*[-*+]\s+/gm, '').replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

async function callNvidia(model, messages, temperature=0.8, maxTokens=1024) {
  const res = await fetch(`${NVIDIA_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${NVIDIA_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature: parseFloat(temperature), max_tokens: parseInt(maxTokens), stream: false }),
  });
  if (!res.ok) throw new Error(`NVIDIA ${res.status}: ${await res.text()}`);
  return res.json();
}

export async function generateReply(jid, userMessage, senderName) {
  const cfg = dbHelpers.getAllConfig();
  const kb = dbHelpers.getKnowledgeBase();
  const kbContext = kb.length ? '\n\nKnowledge Base:\n' + kb.map(k => `${k.title}: ${k.content}`).join('\n') : '';

  const system = `You are ${cfg.agent_name || 'Salim'}, a WhatsApp assistant. Personality: ${cfg.personality_tone || 'friendly'}, humor: ${cfg.humor_level || 'medium'}.
RULES: Plain text and emojis ONLY. No markdown, no **, no ##, no bullets. Sound human and natural. Be concise.
Talking to: ${senderName || 'someone'}.${cfg.custom_instructions ? '\n' + cfg.custom_instructions : ''}${kbContext}`;

  const memory = dbHelpers.getChatMemory(jid);
  const messages = [{ role: 'system', content: system }, ...memory, { role: 'user', content: userMessage }];

  let reply, model;
  try {
    const d = await callNvidia(PRIMARY_MODEL, messages, cfg.temperature, cfg.max_tokens);
    reply = d.choices?.[0]?.message?.content; model = PRIMARY_MODEL;
  } catch {
    try {
      const d = await callNvidia(FALLBACK_MODEL, messages, cfg.temperature, cfg.max_tokens);
      reply = d.choices?.[0]?.message?.content; model = FALLBACK_MODEL;
    } catch {
      reply = 'Sorry, having a little hiccup 😅 Try again in a moment!'; model = 'none';
    }
  }

  const cleaned = stripMarkdown(reply || '');
  dbHelpers.addChatMemory(jid, 'user', userMessage);
  dbHelpers.addChatMemory(jid, 'assistant', cleaned);
  dbHelpers.saveAIInteraction({ jid, sender: senderName, user_message: userMessage, ai_response: cleaned, model_used: model });
  return cleaned;
}

export async function analyzeImage(imageBase64, mimeType, prompt = 'Describe this image briefly.') {
  try {
    const d = await callNvidia(VISION_MODEL, [{
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } }, { type: 'text', text: prompt }],
    }], 0.5, 512);
    return stripMarkdown(d.choices?.[0]?.message?.content || 'Could not analyze image');
  } catch { return 'Could not analyze that image 🤔'; }
}

export async function generateStatus(topic = '') {
  const cfg = dbHelpers.getAllConfig();
  try {
    const d = await callNvidia(PRIMARY_MODEL, [
      { role: 'system', content: 'Generate creative WhatsApp status messages. Plain text and emojis only. Max 139 chars.' },
      { role: 'user', content: topic ? `Status about: ${topic}` : 'Generate a creative WhatsApp status.' },
    ], cfg.temperature || 0.9, 200);
    return stripMarkdown(d.choices?.[0]?.message?.content || 'Living my best life 😎✨');
  } catch { return 'Living my best life 😎✨'; }
}
