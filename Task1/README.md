# WhatsApp Auto Reply Bot

This bot uses **whatsapp-web.js** to connect your WhatsApp account and auto-reply using:

- Previous messages in each chat (short-term memory)
- Recorded responses saved in `recorded-messages.json`
- Optional AI processing for text, image, and voice messages

## Features

- Auto-reply to text messages
- `/record question | answer` command to teach reusable responses
- Reads recent conversation context (last `HISTORY_LIMIT` messages)
- Image understanding (optional, needs `OPENAI_API_KEY`)
- Voice note transcription (optional, needs `OPENAI_API_KEY`)

## Setup

1. Install dependencies:

```bash
npm install
```

2. Optional: set your OpenAI key for image + voice + smarter replies:

```bash
export OPENAI_API_KEY=your_key_here
```

3. Start the bot:

```bash
npm run bot
```

4. Scan the QR code shown in terminal with WhatsApp (Linked devices).

## Teach saved replies

Send this message in WhatsApp:

```text
/record shipping hours | We ship Monday to Saturday, 9am to 6pm.
```

The bot stores it in `recorded-messages.json` and reuses it when relevant.

## Notes

- Without `OPENAI_API_KEY`, the bot still works using recorded replies.
- Bot session data is stored locally by `LocalAuth`.
