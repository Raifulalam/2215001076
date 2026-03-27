const fs = require('fs');
const path = require('path');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const OpenAI = require('openai');

const HISTORY_LIMIT = Number(process.env.HISTORY_LIMIT || 8);
const KNOWLEDGE_FILE = process.env.KNOWLEDGE_FILE || path.join(__dirname, 'recorded-messages.json');

const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    console.error(`Failed to parse JSON file ${filePath}:`, error.message);
    return fallback;
  }
}

const recordedMessages = safeReadJson(KNOWLEDGE_FILE, []);
const chatHistory = new Map();

function saveRecordedMessage(entry) {
  const current = safeReadJson(KNOWLEDGE_FILE, []);
  current.push(entry);
  fs.writeFileSync(KNOWLEDGE_FILE, JSON.stringify(current, null, 2));
}

function getMatches(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];

  const scored = recordedMessages
    .map((item) => {
      const source = `${item.prompt || ''} ${item.reply || ''}`.toLowerCase();
      const score = words.reduce((count, word) => count + (source.includes(word) ? 1 : 0), 0);
      return { item, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((row) => row.item);

  return scored;
}

async function transcribeAudioMessage(message) {
  if (!openai) return null;

  try {
    const media = await message.downloadMedia();
    if (!media) return null;

    const ext = media.mimetype.includes('ogg') ? 'ogg' : 'mp3';
    const tempPath = path.join(__dirname, `voice-${Date.now()}.${ext}`);
    fs.writeFileSync(tempPath, Buffer.from(media.data, 'base64'));

    const transcription = await openai.audio.transcriptions.create({
      file: fs.createReadStream(tempPath),
      model: 'gpt-4o-mini-transcribe'
    });

    fs.unlinkSync(tempPath);
    return transcription.text;
  } catch (error) {
    console.error('Unable to transcribe voice message:', error.message);
    return null;
  }
}

async function describeImageMessage(message) {
  if (!openai) return null;

  try {
    const media = await message.downloadMedia();
    if (!media) return null;

    const result = await openai.responses.create({
      model: 'gpt-4o-mini',
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Describe this image in one short sentence.' },
            {
              type: 'input_image',
              image_url: `data:${media.mimetype};base64,${media.data}`
            }
          ]
        }
      ]
    });

    return result.output_text || null;
  } catch (error) {
    console.error('Unable to analyze image message:', error.message);
    return null;
  }
}

async function generateReply({ chatId, normalizedText }) {
  const previous = chatHistory.get(chatId) || [];
  const matches = getMatches(normalizedText);

  if (!openai) {
    if (matches.length) {
      return `From saved replies:\n- ${matches.map((m) => m.reply).join('\n- ')}`;
    }

    return "I don't have an OpenAI API key configured. Add OPENAI_API_KEY to enable smart replies.";
  }

  const prompt = [
    'You are a WhatsApp support assistant.',
    'Use the saved examples first when they are relevant.',
    'Keep responses short and practical.',
    `Saved examples: ${JSON.stringify(matches)}`,
    `Conversation history: ${JSON.stringify(previous)}`,
    `User message: ${normalizedText}`
  ].join('\n');

  const response = await openai.responses.create({
    model: 'gpt-4o-mini',
    input: prompt
  });

  return response.output_text || 'Sorry, I could not generate a reply right now.';
}

function updateHistory(chatId, role, content) {
  const previous = chatHistory.get(chatId) || [];
  previous.push({ role, content, at: new Date().toISOString() });
  chatHistory.set(chatId, previous.slice(-HISTORY_LIMIT));
}

const client = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  }
});

client.on('qr', (qr) => {
  console.log('Scan this QR code with WhatsApp:');
  qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
  console.log('WhatsApp bot is ready.');
});

client.on('message', async (message) => {
  try {
    if (message.fromMe) return;

    let text = message.body || '';

    if (message.hasMedia) {
      if (message.type === 'audio' || message.type === 'ptt') {
        const transcript = await transcribeAudioMessage(message);
        text = transcript || text || '[Voice note received]';
      } else if (message.type === 'image') {
        const caption = await describeImageMessage(message);
        text = `${text || '[Image received]'} ${caption || ''}`.trim();
      }
    }

    const normalizedText = text.trim();
    if (!normalizedText) return;

    if (normalizedText.startsWith('/record ')) {
      const payload = normalizedText.replace('/record ', '');
      const [prompt, ...replyParts] = payload.split('|');
      const reply = replyParts.join('|').trim();

      if (!prompt || !reply) {
        await message.reply('Usage: /record question | saved reply');
        return;
      }

      const entry = { prompt: prompt.trim(), reply, createdAt: new Date().toISOString() };
      recordedMessages.push(entry);
      saveRecordedMessage(entry);
      await message.reply('Saved this response. I will reuse it in future chats.');
      return;
    }

    updateHistory(message.from, 'user', normalizedText);
    const reply = await generateReply({ chatId: message.from, normalizedText });
    updateHistory(message.from, 'assistant', reply);

    if (message.type === 'image' && message.hasMedia) {
      await message.reply(`I saw your image. ${reply}`);
      return;
    }

    if (message.type === 'audio' || message.type === 'ptt') {
      await message.reply(`I listened to your voice note. ${reply}`);
      return;
    }

    await message.reply(reply);
  } catch (error) {
    console.error('Message handling failed:', error.message);
    await message.reply('Sorry, I hit an error while processing your message.');
  }
});

client.initialize();
