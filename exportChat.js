'use strict';

const { Client, LocalAuth } = require('whatsapp-web.js');
const logger = require('./logger');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');

const { EXPORT_DIR_PATH, COMMAND_NAME, MEDIA_TYPES } = require('./constants');

const client = new Client({
    authStrategy: new LocalAuth()
});

client.on('qr', (qr) => {
    qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
    logger.info(`Client is ready! Send "${COMMAND_NAME}" in a group to start export.`);
});

client.on('message_create', async (msg) => {
    if (msg.body !== COMMAND_NAME) return;
    const chatId = msg.fromMe ? msg.to : msg.from;
    logger.info(`\nCommand received for chat ID: ${chatId}`);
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
    if (!chatInfo || !chatInfo.isGroup) {
        logger.info('Not a group chat, ignoring.');
        return;
    }
    logger.info(`Starting export for group: "${chatInfo.name}"`);
    const safeGroupName = chatInfo.name.replace(/[^a-z0-9 _-]/gi, '_').trim() || 'group_export';
    const exportDir = path.join(EXPORT_DIR_PATH, safeGroupName);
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
                    quotedText: quotedText,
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
    logger.info(`Fetched ${processedMessages.length} messages. Writing files...`);
    let chatText = `Chat Export: ${chatInfo.name}\nExported on: ${new Date().toLocaleString('en-IN')}\nTotal messages: ${processedMessages.length}\n`;
    chatText += '='.repeat(60) + '\n\n';

    for (const m of processedMessages) {
        const timestamp = new Date(m.timestamp * 1000).toLocaleString('en-IN');
        const sender = m.fromMe
            ? 'You'
            : (m.contactName || (m.authorWid ? m.authorWid.split('@')[0] : 'Unknown'));

        let content = m.body || '';

        if (m.quotedText) {
            content = m.quotedText + content;
        }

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
    logger.info(`Folder : ${exportDir}`);
    logger.info(`Media  : ${mediaDir}`);
    logger.info(`Chat   : ${path.basename(textFilePath)}`);
    logger.info(`Messages: ${processedMessages.length}`);
});

client.initialize();
