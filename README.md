# WhatsApp API Server & Auto-Exporter

This project is a powerful, headless WhatsApp client built on top of [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) and Express. It serves as both an automated chat archiver and an HTTP API for sending messages. 

## Features

- **HTTP API to Send Messages:** Send text or media (via URL or Base64) to phone numbers, group IDs, or group names via a REST API.
- **Automatic Chat Archiving:** Monitors all incoming and outgoing messages in real-time, logs text histories to a local file, and automatically downloads media locally.
- **On-Demand Chat Export:** Send the command `!exportChat` in any chat/group to trigger an automated export of past messages and media.
- **Email Notifications:** Automatically sends email alerts for QR Code authentication, client disconnections, or system crashes.
- **Quoted Messages Support:** Saves context by including quoted/replied-to messages in the exported chat text.

## Prerequisites

- Node.js (v14 or newer)
- WhatsApp account

## Setup

1. Clone the repository and install dependencies:
   ```bash
   npm install
   ```

2. Configure environment variables in a `.env` file (based on your mailer and port requirements):
   ```
   PORT=3000
   API_SECRET_KEY=your_api_secret_key
   # Email configurations (for alerts)
   MAIL_HOST=smtp.gmail.com
   MAIL_PORT=587
   MAIL_USER=your_email@gmail.com
   MAIL_PASS=your_app_password
   ALERT_EMAIL_TO=recipient@example.com
   ```

3. Run the application:
   ```bash
   # Starts the main chat manager & API server
   npm start
   
   # Or run in dev mode using nodemon
   npm run dev
   ```

4. Upon the first run, the server will output a QR code to the terminal. Scan this QR code with your WhatsApp mobile app to authenticate. An email alert containing the QR code prompt will also be sent.

## Core Scripts

- `npm start` (`node chatManager.js`): Starts the main application, initializes the WhatsApp client, begins monitoring/archiving chats, and starts the Express API server.
- `npm run append` (`node appendHistory.js`): A lightweight script focused solely on monitoring chats and appending histories in real-time.
- `npm run export` (`node exportChat.js`): A script designed specifically to listen for the `!exportChat` command and perform batch exports of specific chats.

## API Documentation

### `POST /api/send`

Allows you to programmatically send messages via WhatsApp.

**Headers:**
- `x-api-key`: `your_api_secret_key` (configured in `.env`)

**Payload (JSON):**
- `message` (String): The text message or caption.
- **Target (Provide at least one):**
  - `phone` (String): Phone number with country code (e.g., `919876543210`).
  - `groupId` (String): WhatsApp Group ID (excluding `@g.us`).
  - `groupName` (String): Exact or partial name of a group.
- **Media (Optional):**
  - `doc` (String): URL of the media/document to send.
  - `docBase64` (String): Base64 encoded string of the media.
  - `mimetype` (String): Mime-type for Base64 media (e.g., `application/pdf`).
  - `filename` (String): Filename for Base64 media.

**Example Request:**
```json
{
  "phone": "919876543210",
  "message": "Hello from the API!",
  "doc": "https://example.com/sample.pdf"
}
```

## Chat Exports

By default, chats and media are exported to the directory configured in `constants.js` (e.g., `C:\Users\akshita\Downloads\AiOrder`). 
Each chat/group is saved in its own folder, containing a `_chat.txt` file for text history and a `media/` directory for downloaded files.
