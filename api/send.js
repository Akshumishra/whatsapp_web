const express = require('express');
const fs = require('fs');
const path = require('path');
const { MessageMedia } = require('whatsapp-web.js');
const logger = require('../logger');
const { authenticateAPI } = require('./middleware');
const { ERROR_MESSAGES } = require('../constants');

module.exports = (client, checkIsClientReady) => {
    const router = express.Router();

    router.post('/', authenticateAPI, async (req, res) => {
        let logTarget = 'unknown target';
        try {
            if (!checkIsClientReady()) {
                return res.status(503).json({ error: ERROR_MESSAGES.CLIENT_NOT_READY });
            }

            const { doc, docBase64, filename, mimetype, phone, groupId, groupName, message } = req.body;
            
            const payloadToLog = { ...req.body };
            if (payloadToLog.docBase64) {
                payloadToLog.docBase64 = `[BASE64_STRING_TRUNCATED_FOR_LOGS - Length: ${payloadToLog.docBase64.length} characters]`;
            }
            console.log("\n==============================================");
            console.log("[DEBUG] NEW API REQUEST PAYLOAD RECEIVED:");
            console.log(JSON.stringify(payloadToLog, null, 2));
            console.log("==============================================\n");

            if (!phone && !groupId && !groupName) {
                return res.status(400).json({ error: ERROR_MESSAGES.MISSING_TARGET });
            }
            
            let targetId;

            if (groupName) {
                console.log("[DEBUG] Searching by groupName natively via Puppeteer...");
                
                // Bypass client.getChats() which is crashing, fetch only the data we need natively
                let groupChats;
                try {
                    groupChats = await client.pupPage.evaluate(() => {
                        const chatCollection = window.require("WAWebCollections").Chat;
                        if (!chatCollection) return [];
                        
                        const allChats = chatCollection.getModelsArray();
                        const groups = allChats.filter(chat => chat.id && chat.id._serialized && chat.id._serialized.endsWith('@g.us'));
                        
                        return groups.map(chat => ({
                            id: chat.id._serialized,
                            name: chat.name || chat.formattedTitle || chat.title || ''
                        })).filter(g => g.name !== '');
                    });
                    console.log(`[DEBUG] Found ${groupChats.length} groups.`);
                } catch (evalErr) {
                    console.error("[DEBUG] Puppeteer evaluate failed:", evalErr);
                    return res.status(500).json({ error: ERROR_MESSAGES.GROUP_FETCH_FAILED });
                }
                
                let group = groupChats.find(chat => chat.name.toLowerCase() === groupName.toLowerCase());
                
                if (!group) {
                    const partialMatches = groupChats.filter(chat => chat.name.toLowerCase().includes(groupName.toLowerCase()));
                    
                    if (partialMatches.length === 1) {
                        group = partialMatches[0];
                    } else if (partialMatches.length > 1) {
                        const matchedNames = partialMatches.map(c => c.name).join(', ');
                        return res.json({ 
                            error: ERROR_MESSAGES.MULTIPLE_GROUPS(groupName, matchedNames),
                            matchedGroups: partialMatches
                        });
                    }
                }
                
                if (!group) {
                    return res.status(404).json({ error: ERROR_MESSAGES.GROUP_NOT_FOUND(groupName) });
                }
                targetId = group.id;
                logTarget = `group "${group.name}"`;
            } else if (groupId) {
                console.log(`[DEBUG] Using groupId: ${groupId}`);
                targetId = `${groupId}@g.us`;
                logTarget = `group ${groupId}`;
            } else {
                console.log(`[DEBUG] Using phone: ${phone}`);
                const sanitizedPhone = String(phone).replace(/[^\d]/g, '');
                if (!sanitizedPhone) {
                    return res.status(400).json({ error: ERROR_MESSAGES.INVALID_PHONE });
                }
                console.log(`[DEBUG] Sanitized phone: ${sanitizedPhone}`);

                const numberId = await client.getNumberId(sanitizedPhone);
                if (!numberId) {
                    return res.status(404).json({
                        success: false,
                        error: ERROR_MESSAGES.NUMBER_NOT_REGISTERED(phone)
                    });
                }
                targetId = numberId._serialized;
                logTarget = `number ${phone}`;
                console.log(`[DEBUG] Resolved WhatsApp ID: ${targetId}`);
            }

            if (docBase64) {
                console.log("[DEBUG] Processing docBase64...");
                let cleanBase64 = docBase64.replace(/[\r\n\s]+/g, "");
                if (cleanBase64.includes(',')) {
                    cleanBase64 = cleanBase64.split(',')[1];
                }
                
                    const mediaMimetype = mimetype || 'application/pdf';
                    const mediaFilename = filename || 'document.pdf';
                    const media = new MessageMedia(mediaMimetype, cleanBase64, mediaFilename);
                    
                    console.log(`[DEBUG] MessageMedia created directly from base64, sending to ${targetId}...`);
                    await client.sendMessage(targetId, media, { caption: message || '', sendMediaAsDocument: true });
                    console.log("[DEBUG] sendMessage() succeeded!");
            } else if (doc) {
                console.log("[DEBUG] Sending media from URL...");
                const media = await MessageMedia.fromUrl(doc);
                await client.sendMessage(targetId, media, { caption: message || '' });
                console.log("[DEBUG] sendMessage() succeeded!");
            } else {
                console.log("[DEBUG] Sending text message...");
                await client.sendMessage(targetId, message || '');
                console.log("[DEBUG] sendMessage() succeeded!");
            }
            
            logger.info(`API sent a message to ${logTarget}`);
            res.json({ success: true, message: "Sent successfully!" });
        } catch (error) {
            console.error("[DEBUG] CATCH BLOCK HIT!", error);
            logger.error(`API failed to send message to ${logTarget}: ${error.stack || error.message}`);
            res.status(500).json({ success: false, error: error.stack || error.message });
        }
    });

    return router;
};
