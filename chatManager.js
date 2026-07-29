'use strict';
require('dotenv').config();
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const express = require('express');
const logger = require('./logger');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const mailer = require('./mailer');

const { EXPORT_DIR_PATH: EXPORTS_DIR, COMMAND_NAME, MEDIA_TYPES } = require('./constants');

const chatNamesCache = {};

function safeName(name) {
    return (name || 'unknown_chat').replace(/[^a-z0-9 _-]/gi, '_').trim() || 'unknown_chat';
}

function ensureChatDir(chatName, chatId) {
    const dir = path.join(EXPORTS_DIR, safeName(chatName));
    const mediaDir = path.join(dir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const historyFile = path.join(dir, `${safeName(chatName)}_chat.txt`);

    if (!fs.existsSync(historyFile)) {
        fs.writeFileSync(
            historyFile,
            `Chat History: ${chatName}\n` +
            `Chat ID    : ${chatId || 'unknown'}\n` +
            `Started    : ${new Date().toLocaleString('en-IN')}\n` +
            '='.repeat(60) + '\n\n',
            'utf8'
        );
    }
    return { dir, mediaDir, historyFile };
}

function appendMessage(historyFile, timestamp, sender, content) {
    const line = `[${timestamp}] ${sender}:\n${content}\n\n`;
    fs.appendFileSync(historyFile, line, 'utf8');
}

async function makeMediaRef(qMsg) {
    const EXT_MAP = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };
    const ext = EXT_MAP[qMsg.type] || 'bin';
    const ts = Math.floor(qMsg.timestamp || Date.now() / 1000);
    let filename = `${qMsg.type}_${ts}.${ext}`;

    try {
        let serializedId = qMsg.id && (qMsg.id._serialized || qMsg.id.$1);
        if (!serializedId && qMsg.id) {
            serializedId = [
                qMsg.id.fromMe,
                qMsg.id.remote,
                qMsg.id.id,
                qMsg.id.participant
            ].filter(x => x !== undefined && x !== null).join('_');
        }

        if (serializedId) {
            const actualName = await client.pupPage.evaluate((msgId) => {
                if (!msgId) return null;
                const msgModel = window.require('WAWebCollections').Msg.get(msgId);
                return msgModel ? msgModel.filename : null;
            }, serializedId);
            if (actualName) filename = actualName;
        }
    } catch (e) {
    }

    const safeFilename = filename.replace(/[^a-z0-9 _.-]/gi, '_');
    return `[Media: media/${safeFilename}]`;
}

async function resolveQuote(msg) {
    const rawData = msg._data || {};
    const hasQuoteSignal = msg.hasQuotedMsg
        || rawData.quotedStanzaID
        || rawData.quotedMsg
        || (rawData.contextInfo && rawData.contextInfo.quotedMessage);

    if (!hasQuoteSignal) return '';

    let qSender = 'Unknown';
    let qBody = 'media';

    let quotedMsg = null;
    try { quotedMsg = await msg.getQuotedMessage(); } catch (_) {}

    if (quotedMsg) {
        if (quotedMsg.fromMe || (quotedMsg.id && quotedMsg.id.fromMe)) {
            qSender = 'You';
        } else {
            try {
                const qContact = await quotedMsg.getContact();
                qSender = qContact.name || qContact.pushname || qContact.number || 'Unknown';
            } catch (_) {}
        }

        const MEDIA_MSG_TYPES = new Set(['image', 'video', 'audio', 'ptt', 'sticker', 'document', 'voice']);
        const qMsgData = quotedMsg._data || {};
        if (MEDIA_MSG_TYPES.has(quotedMsg.type)) {
            const caption = qMsgData.caption || quotedMsg.caption || '';
            const mediaRef = await makeMediaRef(quotedMsg);
            qBody = caption ? `${caption} ${mediaRef}` : mediaRef;
        } else {
            const qBodyText = quotedMsg.body || qMsgData.body || '';
            qBody = qBodyText ? qBodyText.replace(/\n/g, ' ') : (quotedMsg.type || 'media');
        }
    } else {
        const MEDIA_MSG_TYPES_FB = new Set(['image', 'video', 'audio', 'ptt', 'sticker', 'document', 'voice']);
        const EXT_MAP = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };
        const rawQMsg = rawData.quotedMsg || null;

        if (rawQMsg) {
            const isQFromMe = rawQMsg.id && rawQMsg.id.fromMe;
            if (isQFromMe) {
                qSender = 'You';
            } else {
                const participantWid = rawData.quotedParticipant
                    || (rawQMsg.id && (rawQMsg.id.participant || rawQMsg.id.remote))
                    || '';
                if (participantWid) {
                    try {
                        const qContact = await client.getContactById(participantWid);
                        qSender = qContact.name || qContact.pushname || qContact.number || participantWid.split('@')[0];
                    } catch (_) {
                        qSender = participantWid.split('@')[0];
                    }
                }
            }
            if (MEDIA_MSG_TYPES_FB.has(rawQMsg.type)) {
                const stanzaId = rawData.quotedStanzaID || null;
                const EXT_MAP_LOCAL = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };
                const ext = EXT_MAP[rawQMsg.type] || 'bin';

                let filename = null;
                let mimeExt = null;
                if (stanzaId) {
                    try {
                        const result = await client.pupPage.evaluate((sid) => {
                            const models = window.require('WAWebCollections').Msg.models;
                            const m = models.find(x => x.id && x.id.id === sid);
                            if (!m) return null;
                            return { filename: m.filename || null, mimetype: m.mimetype || null };
                        }, stanzaId);
                        if (result) {
                            filename = result.filename || null;
                            if (!filename && result.mimetype) {
                                mimeExt = result.mimetype.split('/')[1]?.split(';')[0] || ext;
                            }
                        }
                    } catch (_) {}
                }

                let displayName;
                if (filename) {
                    displayName = filename.replace(/[^a-z0-9 _.-]/gi, '_');
                } else {
                    const ts = Math.floor(rawQMsg.t || rawQMsg.timestamp || Date.now() / 1000);
                    displayName = `${rawQMsg.type}_${ts}.${mimeExt || ext}`;
                    displayName = displayName.replace(/[^a-z0-9 _.-]/gi, '_');
                }

                const mediaRef = `[Media: media/${displayName}]`;
                const caption = rawQMsg.caption || '';
                qBody = caption ? `${caption} ${mediaRef}` : mediaRef;
            } else {
                qBody = (rawQMsg.body || rawQMsg.caption || '').replace(/\n/g, ' ') || rawQMsg.type || 'media';
            }
        }
    }

    return `> Replying to ${qSender}: ${String(qBody).substring(0, 200)}\n`;
}

async function downloadAndSaveMedia(msg, mediaDir) {
    let serializedId = msg.id._serialized || msg.id.$1;
    if (!serializedId && msg.id) {
        serializedId = [
            msg.id.fromMe,
            msg.id.remote,
            msg.id.id,
            msg.id.participant
        ].filter(x => x !== undefined && x !== null).join('_');
    }

    const mediaData = await client.pupPage.evaluate(async (msgId) => {
        if (!msgId) return { error: 'msgId is undefined in evaluate' };
        const msgModel = window.require('WAWebCollections').Msg.get(msgId);
        if (!msgModel) return { error: 'Message not found in memory' };

        try {
            await msgModel.downloadMedia({
                downloadEvenIfExpensive: true,
                rmrReason: 1,
                isUserInitiated: true
            });

            const cached = window.require('WAWebMediaInMemoryBlobCache')
                ?.InMemoryMediaBlobCache?.get(msgModel.mediaObject?.filehash);
            const blob = cached || msgModel.mediaObject?.mediaBlob?.forceToBlob?.();

            if (blob) {
                const base64 = await window.WWebJS.arrayBufferToBase64Async(
                    await blob.arrayBuffer()
                );
                return {
                    data: base64,
                    mimetype: msgModel.mimetype || '',
                    filename: msgModel.filename || null
                };
            }
            return { error: 'No blob found after download' };
        } catch (e) {
            return { error: e.message || String(e) };
        }
    }, serializedId);

    if (mediaData && mediaData.data) {
        const ext = mediaData.mimetype?.split('/')[1]?.split(';')[0] || 'bin';
        const filename = (mediaData.filename || `${msg.type}_${msg.timestamp}.${ext}`)
            .replace(/[^a-z0-9 _.-]/gi, '_');
        const filePath = path.join(mediaDir, filename);
        fs.writeFileSync(filePath, mediaData.data, 'base64');
        logger.info(`  Media saved: ${filename}`);
        return `[Media saved: media/${filename}]`;
    } else {
        const reason = mediaData?.error || 'Unknown error';
        logger.warn(`  Media download failed: ${reason}`);
        return `[Media: error – ${reason}]`;
    }
}
async function resolveChatName(chatId) {
    if (chatNamesCache[chatId]) return chatNamesCache[chatId];
    try {
        const name = await client.pupPage.evaluate((id) => {
            const chatWid = window.require('WAWebWidFactory').createWid(id);
            const chat = window.require('WAWebCollections').Chat.get(chatWid);
            return chat ? (chat.formattedTitle || chat.name || null) : null;
        }, chatId);
        if (name) {
            chatNamesCache[chatId] = name;
            return name;
        }
    } catch (_) {  }
    return chatId;
}

async function processAndAppend(msg, isFromMe) {
    const chatId = isFromMe ? msg.to : msg.from;
    const chatName = await resolveChatName(chatId);

    const { mediaDir, historyFile } = ensureChatDir(chatName, chatId);
    const timestamp = new Date(msg.timestamp * 1000).toLocaleString('en-IN');

    let sender = 'You';
    if (!isFromMe) {
        try {
            const contact = await msg.getContact();
            sender = contact.name || contact.pushname || contact.number || 'Unknown';
        } catch (_) {}
    }

    let content = (msg.hasMedia && MEDIA_TYPES.has(msg.type)) ? '' : (msg.body || '');

    try {
        const quoteText = await resolveQuote(msg);
        if (quoteText) content = quoteText + content;
    } catch (err) {
        logger.warn('Failed to fetch quoted message:', err.message);
    }

    if (msg.hasMedia && MEDIA_TYPES.has(msg.type)) {
        try {
            const mediaRef = await downloadAndSaveMedia(msg, mediaDir);
            content += mediaRef;
        } catch (e) {
            content += `[Media: error – ${e.message}]`;
            logger.warn('Media download crashed:', e);
        }
    }

    if (!content.trim()) return;

    appendMessage(historyFile, timestamp, sender, content);
    logger.info(`[${chatName}] ${sender}: ${content.slice(0, 80)}${content.length > 80 ? '…' : ''}`);
}

async function runExport(msg) {
    const chatId = msg.fromMe ? msg.to : msg.from;
    logger.info(`\n${COMMAND_NAME} received for chat ID: ${chatId}`);

    let chatInfo;
    try {
        chatInfo = await client.pupPage.evaluate((chatId) => {
            const chatWid = window.require('WAWebWidFactory').createWid(chatId);
            const chat = window.require('WAWebCollections').Chat.get(chatWid);
            if (!chat) return null;
            return {
                name: chat.formattedTitle || chat.name || chatId,
                isGroup: chatId.endsWith('@g.us')
            };
        }, chatId);
    } catch (e) {
        logger.error('Failed to resolve chat info:', e.message);
        return;
    }

    if (!chatInfo) {
        logger.info('Chat not found in memory, ignoring.');
        return;
    }

    const chatName = chatInfo.name;
    logger.info(`Starting full export for: "${chatName}"`);

    const safeGroupName = safeName(chatName);
    const exportDir = path.join(EXPORTS_DIR, safeGroupName);
    const mediaDir = path.join(exportDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    logger.info('Fetching messages and downloading media (this may take a while)...');

    let processedMessages;
    try {
        processedMessages = await client.pupPage.evaluate(async (chatId, mediaTypesList) => {
            const MEDIA_TYPES = new Set(mediaTypesList);
            const chatWid = window.require('WAWebWidFactory').createWid(chatId);
            const chat = window.require('WAWebCollections').Chat.get(chatWid);
            if (!chat) return [];

            const loadModule = window.require('WAWebChatLoadMessages');
            for (let i = 0; i < 15; i++) {
                const loaded = await loadModule.loadEarlierMsgs({ chat });
                if (!loaded || loaded.length === 0) break;
            }

            const getContactName = (widStr) => {
                if (!widStr) return null;
                try {
                    const wid = window.require('WAWebWidFactory').createWid(widStr);
                    const c = window.require('WAWebCollections').Contact.get(wid);
                    return c ? (c.name || c.pushname || c.shortName || null) : null;
                } catch (e) { return null; }
            };

            const msgs = chat.msgs.getModelsArray().filter(m => !m.isNotification);
            const results = [];

            for (const m of msgs) {
                const msgType = m.type || 'chat';
                const hasMedia = MEDIA_TYPES.has(msgType);
                const authorWid = m.author?._serialized || m.id?.participant?._serialized || null;
                const senderWid = m.id?.remote?._serialized || '';
                const contactName = authorWid ? getContactName(authorWid) : getContactName(senderWid);

                let quotedText = '';
                try {
                    let qMsg = window.require('WAWebQuotedMsgModelUtils').getQuotedMsgObj(m);
                    let qSenderWid = '';
                    let qBodyText = '';
                    let qType = 'media';
                    let isFromMe = false;
                    let hasQuote = false;

                    const MEDIA_MSG_TYPES = new Set(['image', 'video', 'audio', 'ptt', 'sticker', 'document', 'voice']);
                    const EXT_MAP = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };

                    if (qMsg) {
                        hasQuote = true;
                        qSenderWid = qMsg.author?._serialized || qMsg.from?._serialized || qMsg.author || qMsg.from || '';
                        isFromMe = qMsg.id && qMsg.id.fromMe;
                        if (MEDIA_MSG_TYPES.has(qMsg.type)) {
                            let mediaFilename;
                            if (qMsg.filename) {
                                mediaFilename = qMsg.filename.replace(/[^a-z0-9 _.-]/gi, '_');
                            } else {
                                const qExt = (qMsg.mimetype ? qMsg.mimetype.split('/')[1]?.split(';')[0] : null)
                                    || EXT_MAP[qMsg.type]
                                    || 'bin';
                                const qTs = Math.floor(qMsg.timestamp || qMsg.t || Date.now() / 1000);
                                mediaFilename = `${qMsg.type}_${qTs}.${qExt}`;
                            }
                            const mediaRef = `[Media: media/${mediaFilename}]`;
                            const caption = qMsg.caption || '';
                            qBodyText = caption ? `${caption} ${mediaRef}` : mediaRef;
                        } else {
                            qBodyText = qMsg.body || qMsg.caption || '';
                        }
                        qType = qMsg.type || 'media';

                    } else if (m.msgContextInfo && m.msgContextInfo.quotedMessage) {
                        hasQuote = true;
                        qSenderWid = m.msgContextInfo.participant || m.quotedParticipant || '';
                        const qm = m.msgContextInfo.quotedMessage;
                        if (qm.conversation) qBodyText = qm.conversation;
                        else if (qm.extendedTextMessage) qBodyText = qm.extendedTextMessage.text;
                        else if (qm.imageMessage) { qBodyText = qm.imageMessage.caption || '[Media: media/image.jpeg]'; qType = 'image'; }
                        else if (qm.videoMessage) { qBodyText = qm.videoMessage.caption || '[Media: media/video.mp4]'; qType = 'video'; }
                        else if (qm.audioMessage) { qBodyText = '[Media: media/audio.ogg]'; qType = 'audio'; }
                    } else if (m.quotedStanzaID) {
                        hasQuote = true;
                        qSenderWid = m.quotedParticipant || '';
                    }

                    if (hasQuote) {
                        let qSender = 'Unknown';
                        if (isFromMe) {
                            qSender = 'You';
                        } else if (qSenderWid) {
                            const qContactName = getContactName(qSenderWid);
                            qSender = qContactName || qSenderWid.split('@')[0];
                        }
                        const qBody = qBodyText ? qBodyText.replace(/\n/g, ' ') : qType;
                        quotedText = `> Replying to ${qSender}: ${qBody.substring(0, 200)}\n`;
                    }
                } catch (e) {
                    quotedText = `> [Replying to unknown message]\n`;
                }

                const bodyText = m.body || m.caption || '';
                let mediaData = null;
                if (hasMedia && m.mediaData) {
                    try {
                        await m.downloadMedia({
                            downloadEvenIfExpensive: true,
                            rmrReason: 1,
                            isUserInitiated: true
                        });
                        const cached = window.require('WAWebMediaInMemoryBlobCache')
                            ?.InMemoryMediaBlobCache?.get(m.mediaObject?.filehash);
                        const blob = cached || m.mediaObject?.mediaBlob?.forceToBlob?.();
                        if (blob) {
                            const base64 = await window.WWebJS.arrayBufferToBase64Async(
                                await blob.arrayBuffer()
                            );
                            mediaData = {
                                data: base64,
                                mimetype: m.mimetype || '',
                                filename: m.filename || null
                            };
                        }
                    } catch (e) {
                        mediaData = { error: e.message };
                    }
                } else if (hasMedia && !m.mediaData) {
                    mediaData = { error: 'mediaData not present (likely expired)' };
                }

                results.push({
                    id: m.id?._serialized || '',
                    body: bodyText,
                    quotedText,
                    timestamp: m.t || 0,
                    fromMe: m.id?.fromMe || false,
                    contactName,
                    authorWid,
                    hasMedia,
                    type: msgType,
                    mediaData
                });
            }
            return results;
        }, chatId, [...MEDIA_TYPES]);
    } catch (e) {
        logger.error('Failed during message/media fetch:', e.message);
        return;
    }

    logger.info(`Fetched ${processedMessages.length} messages. Writing export file...`);

    let chatText = `Chat Export: ${chatName}\nExported on: ${new Date().toLocaleString('en-IN')}\nTotal messages: ${processedMessages.length}\n`;
    chatText += '='.repeat(60) + '\n\n';

    for (const m of processedMessages) {
        const timestamp = new Date(m.timestamp * 1000).toLocaleString('en-IN');
        const sender = m.fromMe
            ? 'You'
            : (m.contactName || (m.authorWid ? m.authorWid.split('@')[0] : 'Unknown'));

        let content = m.body || '';
        if (m.quotedText) content = m.quotedText + content;

        if (m.hasMedia) {
            if (m.mediaData && m.mediaData.data) {
                let ext = 'bin';
                if (m.mediaData.mimetype) {
                    ext = m.mediaData.mimetype.split('/')[1]?.split(';')[0] || 'bin';
                }
                let filename = m.mediaData.filename || `${m.type}_${m.timestamp}.${ext}`;
                filename = filename.replace(/[^a-z0-9 _.-]/gi, '_');
                const filePath = path.join(mediaDir, filename);
                fs.writeFileSync(filePath, m.mediaData.data, 'base64');
                logger.info(`  Saved media: ${filename}`);
                content += `[Media: media/${filename}]`;
            } else {
                const reason = m.mediaData?.error || 'unknown';
                logger.warn(`  Media unavailable for [${m.type}]: ${reason}`);
                content += `[Media: unavailable]`;
            }
        }

        if (!content.trim()) continue;
        chatText += `[${timestamp}] ${sender}:\n${content}\n\n`;
    }

    const textFilePath = path.join(exportDir, `${safeGroupName}_chat.txt`);
    fs.writeFileSync(textFilePath, chatText, 'utf8');

    logger.info(`\nExport complete!`);
    logger.info(`Folder  : ${exportDir}`);
    logger.info(`Media   : ${mediaDir}`);
    logger.info(`Chat    : ${path.basename(textFilePath)}`);
    logger.info(`Messages: ${processedMessages.length}`);
}

const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        timeout: 60000,
        protocolTimeout: 120000,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--no-first-run',
            '--no-zygote',
            '--disable-gpu'
        ]
    }
});

let qrReminderTimer = null;
const QR_REMINDER_INTERVAL_MS = 30 * 60 * 1000;
let hasSentInitialQrAlert = false;

client.on('qr', async (qr) => {
    logger.info('Scan the QR code below to log in:\n');
    qrcode.generate(qr, { small: true });

    if (!hasSentInitialQrAlert) {
        try {
            await mailer.sendAuthRequiredAlert();
            hasSentInitialQrAlert = true;
        } catch (e) {
            logger.warn('Could not send QR email:', e.message);
        }
    }

    if (!qrReminderTimer) {
        qrReminderTimer = setInterval(async () => {
            logger.info('QR reminder: sending email...');
            await mailer.sendAuthReminderAlert();
        }, QR_REMINDER_INTERVAL_MS);
    }
});

client.on('ready', async () => {
    if (qrReminderTimer) {
        clearInterval(qrReminderTimer);
        qrReminderTimer = null;
        await mailer.sendAuthSuccess();
    }
    logger.info('\nClient is ready!');
    logger.info('  • All messages are automatically appended to their chat history files.');
    logger.info(`  • Send "${COMMAND_NAME}" in any chat to trigger a full history export.\n`);
});

client.on('disconnected', async (reason) => {
    logger.warn(`WhatsApp disconnected: ${reason}`);
    await mailer.sendDisconnectAlert(reason);
    
    try {
        logger.info('Destroying client to release file locks...');
        await client.destroy();
    } catch (e) {
        logger.warn('Error destroying client:', e.message);
    }
    
    try {
        const authPath = path.join(__dirname, '.wwebjs_auth');
        if (fs.existsSync(authPath)) {
            logger.info('Deleting corrupted session cache...');
            fs.rmSync(authPath, { recursive: true, force: true });
        }
    } catch (e) {
        logger.error('Failed to delete session cache:', e.message);
    }
    
    logger.info('Exiting process to allow PM2 to cleanly restart.');
    process.exit(1);
});

client.on('message', async (msg) => {
    if (msg.body && msg.body.trim() === COMMAND_NAME) {
        try {
            await runExport(msg);
        } catch (err) {
            logger.error('Export failed:', err.message);
        }
        return;
    }

    try {
        await processAndAppend(msg, false);
    } catch (err) {
        logger.error('Error processing incoming message:', err.message);
    }
});

client.on('message_create', async (msg) => {
    if (!msg.fromMe) return;

    if (msg.body && msg.body.trim() === COMMAND_NAME) {
        try {
            await runExport(msg);
        } catch (err) {
            logger.error('Export failed:', err.message);
        }
        return;
    }

    try {
        await processAndAppend(msg, true);
    } catch (err) {
        logger.error('Error processing outgoing message:', err.message);
    }
});

process.on('uncaughtException', async (err) => {
    logger.error('Uncaught exception:', err.stack || err.message);
    await mailer.sendCrashAlert(err.stack || err.message);
    process.exit(1);
});

process.on('unhandledRejection', async (reason) => {
    const msg = reason instanceof Error ? reason.stack : String(reason);
    if (msg.includes('Execution context was destroyed')) {
        logger.warn('Puppeteer context destroyed (likely WhatsApp page reload). Ignoring.');
        return;
    }
    
    logger.error('Unhandled promise rejection:', msg);
    await mailer.sendCrashAlert(`Unhandled Rejection:\n${msg}`);
});

client.initialize();

const app = express();
app.use(express.json());

const authenticateAPI = (req, res, next) => {
    const apiKey = req.headers['x-api-key'];
    const validKey = process.env.API_SECRET_KEY;

    if (!validKey) {
        logger.error('API_SECRET_KEY is not set in .env file!');
        return res.status(500).json({ error: 'Server configuration error' });
    }

    if (!apiKey || apiKey !== validKey) {
        logger.warn(`Failed API login attempt with key: ${apiKey}`);
        return res.status(401).json({ error: 'Unauthorized: Invalid API Key' });
    }
    next();
};

app.post('/api/send', authenticateAPI, async (req, res) => {
    const { doc, phone, message } = req.body;

    if (!phone) {
        return res.status(400).json({ error: 'Phone number is required' });
    }
    
    const formattedPhone = `${phone}@c.us`;

    try {
        if (doc) {
            const media = await MessageMedia.fromUrl(doc);
            await client.sendMessage(formattedPhone, media, { caption: message || '' });
        } else {
            await client.sendMessage(formattedPhone, message || '');
        }
        
        logger.info(`API sent a message to ${phone}`);
        res.json({ success: true, message: "Sent successfully!" });
    } catch (error) {
        logger.error(`API failed to send message to ${phone}: ${error.message}`);
        res.status(500).json({ success: false, error: error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    logger.info(`Express API is running on port ${PORT}`);
});

