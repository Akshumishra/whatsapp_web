'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const logger = require('./logger');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');

const chatNamesCache = {};

const { EXPORT_DIR_PATH: EXPORTS_DIR, MEDIA_TYPES } = require('./constants');

function safeName(name) {
    return (name || 'unknown_group').replace(/[^a-z0-9 _-]/gi, '_').trim() || 'unknown_group';
}

function ensureGroupDir(groupName, groupId) {
    const dir = path.join(EXPORTS_DIR, safeName(groupName));
    const mediaDir = path.join(dir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    const historyFile = path.join(dir, `${safeName(groupName)}_chat.txt`);

    if (!fs.existsSync(historyFile)) {
        fs.writeFileSync(
            historyFile,
            `Chat History: ${groupName}\n` +
            `Group ID   : ${groupId || 'unknown'}\n` +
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

const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        timeout: 60000,
        protocolTimeout: 120000
    }
});

client.on('qr', (qr) => {
    logger.info('Scan the QR code below to log in:\n');
    qrcode.generate(qr, { small: true });
});

client.on('ready', async () => {
    logger.info('\nClient is ready! Now tracking ALL chats in real-time.\n');
    logger.info('Whenever a new message arrives, a folder will automatically be created for it.\n');
});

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
    } catch (_) { }
    return chatId;
}

client.on('message', async (msg) => {

    try {
        const groupName = await resolveChatName(msg.from);

        const { mediaDir, historyFile } = ensureGroupDir(groupName, msg.from);

        const timestamp = new Date(msg.timestamp * 1000).toLocaleString('en-IN');

        let sender = 'Unknown';
        try {
            const contact = await msg.getContact();
            sender = contact.name || contact.pushname || contact.number || 'Unknown';
        } catch (_) { }

        let content = (msg.hasMedia && MEDIA_TYPES.has(msg.type)) ? '' : (msg.body || '');
        const makeMediaRef = async (qMsg) => {
            const EXT_MAP = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };
            const ext = EXT_MAP[qMsg.type] || 'bin';
            const ts = Math.floor(qMsg.timestamp || Date.now() / 1000);
            let filename = `${qMsg.type}_${ts}.${ext}`;

            try {
                let serializedId = qMsg.id && (qMsg.id._serialized || qMsg.id.$1);
                if (!serializedId && qMsg.id) {
                    serializedId = [qMsg.id.fromMe, qMsg.id.remote, qMsg.id.id, qMsg.id.participant]
                        .filter(x => x !== undefined && x !== null).join('_');
                }
                if (serializedId) {
                    const actualName = await client.pupPage.evaluate((msgId) => {
                        if (!msgId) return null;
                        const msgModel = window.require('WAWebCollections').Msg.get(msgId);
                        return msgModel ? msgModel.filename : null;
                    }, serializedId);
                    if (actualName) filename = actualName;
                }
            } catch (e) {}

            const safeFilename = filename.replace(/[^a-z0-9 _.-]/gi, '_');
            return `[Media: media/${safeFilename}]`;
        };

        try {
            const rawData = msg._data || {};
            const hasQuoteSignal = msg.hasQuotedMsg
                || rawData.quotedStanzaID
                || rawData.quotedMsg
                || (rawData.contextInfo && rawData.contextInfo.quotedMessage);

            if (hasQuoteSignal) {
                let qSender = 'Unknown';
                let qBody = 'media';

                let quotedMsg = null;
                try { quotedMsg = await msg.getQuotedMessage(); } catch (_) { }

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
                            const ext = EXT_MAP[rawQMsg.type] || 'bin';
                            const stanzaId = rawData.quotedStanzaID || null;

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

                content = `> Replying to ${qSender}: ${String(qBody).substring(0, 200)}\n${content}`;
            }
        } catch (err) {
            logger.warn('Failed to fetch quoted message:', err.message);
        }

        if (msg.hasMedia && MEDIA_TYPES.has(msg.type)) {
            if (!msg.id || !msg.id._serialized) {
                logger.warn(`Debug: msg.id is weird:`, msg.id);
            }
            try {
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
                    content += `[Media saved: media/${filename}]`;
                    logger.info(`Media saved: ${filename}`);
                } else {
                    const reason = mediaData?.error || 'Unknown error';
                    content += `[Media: error – ${reason}]`;
                    logger.warn(`Media download failed: ${reason}`);
                }
            } catch (e) {
                content += `[Media: error – ${e.message}]`;
                logger.warn(`Media download crashed:`, e);
            }
        }
        if (!content.trim()) return;

        appendMessage(historyFile, timestamp, sender, content);
        logger.info(`[${groupName}] ${sender}: ${content.slice(0, 60)}${content.length > 60 ? '…' : ''}`);

    } catch (err) {
        logger.error('Error processing message:', err.stack || err);
    }
});

client.on('message_create', async (msg) => {
    if (!msg.fromMe) return;

    try {
        const groupName = await resolveChatName(msg.to);
        const { mediaDir, historyFile } = ensureGroupDir(groupName, msg.to);
        const timestamp = new Date(msg.timestamp * 1000).toLocaleString('en-IN');
        let content = (msg.hasMedia && MEDIA_TYPES.has(msg.type)) ? '' : (msg.body || '');

        const makeMediaRef = async (qMsg) => {
            const EXT_MAP = { image: 'jpeg', video: 'mp4', audio: 'ogg', ptt: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };
            const ext = EXT_MAP[qMsg.type] || 'bin';
            const ts = Math.floor(qMsg.timestamp || Date.now() / 1000);
            let filename = `${qMsg.type}_${ts}.${ext}`;

            try {
                let serializedId = qMsg.id && (qMsg.id._serialized || qMsg.id.$1);
                if (!serializedId && qMsg.id) {
                    serializedId = [qMsg.id.fromMe, qMsg.id.remote, qMsg.id.id, qMsg.id.participant]
                        .filter(x => x !== undefined && x !== null).join('_');
                }
                if (serializedId) {
                    const actualName = await client.pupPage.evaluate((msgId) => {
                        if (!msgId) return null;
                        const msgModel = window.require('WAWebCollections').Msg.get(msgId);
                        return msgModel ? msgModel.filename : null;
                    }, serializedId);
                    if (actualName) filename = actualName;
                }
            } catch (e) {}

            const safeFilename = filename.replace(/[^a-z0-9 _.-]/gi, '_');
            return `[Media: media/${safeFilename}]`;
        };
        try {
            const rawData = msg._data || {};
            const hasQuoteSignal = msg.hasQuotedMsg
                || rawData.quotedStanzaID
                || rawData.quotedMsg
                || (rawData.contextInfo && rawData.contextInfo.quotedMessage);

            if (hasQuoteSignal) {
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
                            const ext = EXT_MAP[rawQMsg.type] || 'bin';
                            const stanzaId = rawData.quotedStanzaID || null;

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

                content = `> Replying to ${qSender}: ${String(qBody).substring(0, 200)}\n${content}`;
            }
        } catch (err) {
            logger.warn('Failed to fetch quoted message:', err.message);
        }

        if (msg.hasMedia && MEDIA_TYPES.has(msg.type)) {
            if (!msg.id || !msg.id._serialized) {
                logger.warn(`Debug: msg.id is weird:`, msg.id);
            }
            try {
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
                    content += `[Media saved: media/${filename}]`;
                    logger.info(`Media saved: ${filename}`);
                } else {
                    const reason = mediaData?.error || 'Unknown error';
                    content += `[Media: error – ${reason}]`;
                    logger.warn(`Media download failed: ${reason}`);
                }
            } catch (e) {
                content += `[Media: error – ${e.message}]`;
                logger.warn(`Media download crashed:`, e);
            }
        }

        if (!content.trim()) return;

        appendMessage(historyFile, timestamp, 'You', content);
        logger.info(`[${groupName}] You: ${content.slice(0, 60)}${content.length > 60 ? '…' : ''}`);
    } catch (err) {
        logger.error('Error processing own message:', err.stack || err);
    }
});

client.initialize();
