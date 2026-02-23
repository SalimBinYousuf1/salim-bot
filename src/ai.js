const { dbHelpers } = require('./database');

const NVIDIA_BASE_URL = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
const PRIMARY_MODEL = process.env.PRIMARY_MODEL || 'moonshotai/kimi-k2-instruct';
const FALLBACK_MODEL = process.env.FALLBACK_MODEL || 'meta/llama-3.3-70b-instruct';
const VISION_MODEL = process.env.VISION_MODEL || 'microsoft/phi-3.5-vision-instruct';

// Strip markdown from AI response - WhatsApp doesn't render it
function stripMarkdown(text) {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/_(.*?)_/g, '$1')
    .replace(/`{1,3}(.*?)`{1,3}/gs, '$1')
    .replace(/#{1,6}\s+/g, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function callNvidiaAPI(model, messages, temperature, maxTokens) {
  const response = await fetch(`${NVIDIA_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${NVIDIA_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: parseFloat(temperature) || 0.8,
      max_tokens: parseInt(maxTokens) || 1024,
      stream: false,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`NVIDIA API error ${response.status}: ${err}`);
  }

  return response.json();
}

async function generateReply(jid, userMessage, senderName) {
  const config = dbHelpers.getAllConfig();
  const agentName = config.agent_name || 'Salim';
  const tone = config.personality_tone || 'friendly';
  const humorLevel = config.humor_level || 'medium';
  const customInstructions = config.custom_instructions || '';
  const temperature = config.temperature || '0.8';
  const maxTokens = config.max_tokens || '1024';

  // Build system prompt
  const knowledgeBase = dbHelpers.getKnowledgeBase();
  const knowledgeContext =
    knowledgeBase.length > 0
      ? '\n\nKnowledge Base:\n' +
        knowledgeBase.map((k) => `${k.title}: ${k.content}`).join('\n')
      : '';

  const systemPrompt = `You are ${agentName}, a helpful WhatsApp assistant. Your personality is ${tone} with ${humorLevel} humor level.

CRITICAL RULES:
- Reply ONLY in plain text and emojis. NO markdown whatsoever.
- No **, no *, no ##, no bullets, no numbered lists in markdown format.
- Sound human and natural, like a real person texting.
- Keep replies concise — WhatsApp messages should be brief unless detail is needed.
- You are talking to ${senderName || 'someone'} on WhatsApp.
${customInstructions ? `\nAdditional instructions: ${customInstructions}` : ''}${knowledgeContext}`;

  // Get chat memory
  const memory = dbHelpers.getChatMemory(jid);
  const messages = [
    { role: 'system', content: systemPrompt },
    ...memory,
    { role: 'user', content: userMessage },
  ];

  let aiResponse = null;
  let modelUsed = PRIMARY_MODEL;

  // Try primary model
  try {
    const data = await callNvidiaAPI(PRIMARY_MODEL, messages, temperature, maxTokens);
    aiResponse = data.choices?.[0]?.message?.content;
    modelUsed = PRIMARY_MODEL;
  } catch (err) {
    console.error('Primary model failed, trying fallback:', err.message);
    // Try fallback
    try {
      const data = await callNvidiaAPI(FALLBACK_MODEL, messages, temperature, maxTokens);
      aiResponse = data.choices?.[0]?.message?.content;
      modelUsed = FALLBACK_MODEL;
    } catch (err2) {
      console.error('Fallback model also failed:', err2.message);
      aiResponse = 'Sorry, I had a little hiccup there 😅 Try again in a moment!';
    }
  }

  const cleaned = stripMarkdown(aiResponse || '');

  // Save to memory
  dbHelpers.addChatMemory(jid, 'user', userMessage);
  dbHelpers.addChatMemory(jid, 'assistant', cleaned);

  // Save interaction
  dbHelpers.saveAIInteraction({
    jid,
    sender: senderName,
    user_message: userMessage,
    ai_response: cleaned,
    model_used: modelUsed,
  });

  return cleaned;
}

async function analyzeImage(imageBase64, mimeType, prompt = 'Describe this image briefly.') {
  const messages = [
    {
      role: 'user',
      content: [
        {
          type: 'image_url',
          image_url: {
            url: `data:${mimeType};base64,${imageBase64}`,
          },
        },
        { type: 'text', text: prompt },
      ],
    },
  ];

  try {
    const data = await callNvidiaAPI(VISION_MODEL, messages, 0.5, 512);
    return stripMarkdown(data.choices?.[0]?.message?.content || 'Could not analyze image');
  } catch (err) {
    console.error('Vision API error:', err.message);
    return 'Could not analyze that image 🤔';
  }
}

async function generateStatus(topic = '') {
  const config = dbHelpers.getAllConfig();
  const messages = [
    {
      role: 'system',
      content:
        'You generate creative, engaging WhatsApp status messages. Plain text and emojis only. No markdown. Max 139 characters.',
    },
    {
      role: 'user',
      content: topic
        ? `Generate a WhatsApp status about: ${topic}`
        : 'Generate a creative WhatsApp status message.',
    },
  ];

  try {
    const data = await callNvidiaAPI(
      PRIMARY_MODEL,
      messages,
      config.temperature || 0.9,
      200
    );
    return stripMarkdown(data.choices?.[0]?.message?.content || 'Living my best life 😎✨');
  } catch {
    return 'Living my best life 😎✨';
  }
}

module.exports = { generateReply, analyzeImage, generateStatus, stripMarkdown };
