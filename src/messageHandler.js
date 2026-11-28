import { sendWebhook } from './webhook.js';

/**
 * Handle incoming messages from Baileys messages.upsert event.
 */
export async function handleMessagesUpsert(sessionId, upsert, sessionInfo) {
    if (!upsert || !upsert.messages) return;

    for (const msg of upsert.messages) {
        try {
            // Ignore if no message content (e.g. read receipt protocol)
            if (!msg.message) continue;

            const remoteJid = msg.key.remoteJid || '';

            // Ignore status broadcasts and newsletter/channels
            if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
                continue;
            }

            const isGroup = remoteJid.endsWith('@g.us');
            const fromMe = Boolean(msg.key.fromMe);
            const messageId = msg.key.id;
            const pushName = msg.pushName || '';

            // Extract sender phone / JID
            const isLid = remoteJid.endsWith('@lid');
            const rawPhone = remoteJid.split('@')[0];
            const whatsappLid = isLid ? rawPhone : null;
            const senderPhone = rawPhone;

            // Extract message type and content
            let messageType = 'text';
            let messageText = '';
            let quoted = null;
            let revokedMessageId = null;

            const m = msg.message;

            if (m.conversation) {
                messageType = 'text';
                messageText = m.conversation;
            } else if (m.extendedTextMessage) {
                messageType = 'text';
                messageText = m.extendedTextMessage.text || '';
                if (m.extendedTextMessage.contextInfo) {
                    const ctx = m.extendedTextMessage.contextInfo;
                    quoted = {
                        messageId: ctx.stanzaId,
                        participant: ctx.participant,
                        quotedMessage: ctx.quotedMessage,
                    };
                }
            } else if (m.imageMessage) {
                messageType = 'image';
                messageText = m.imageMessage.caption || '';
            } else if (m.videoMessage) {
                messageType = 'video';
                messageText = m.videoMessage.caption || '';
            } else if (m.audioMessage) {
                messageType = 'audio';
                messageText = '';
            } else if (m.documentMessage) {
                messageType = 'document';
                messageText = m.documentMessage.caption || m.documentMessage.fileName || '';
            } else if (m.stickerMessage) {
                messageType = 'sticker';
                messageText = '';
            } else if (m.protocolMessage) {
                // Revoked / deleted message
                if (m.protocolMessage.type === 0 || m.protocolMessage.key?.id) {
                    messageType = 'revoke';
                    revokedMessageId = m.protocolMessage.key?.id;
                }
            }

            const payload = {
                sessionId,
                senderPhone,
                remoteJid,
                whatsappLid,
                senderName: pushName,
                text: messageText,
                message: messageText,
                messageText,
                messageType,
                messageId,
                waMessageId: messageId,
                fromMe,
                isGroup,
                devicePhone: sessionInfo?.phone || null,
                quoted,
                revokedMessageId,
                data: {
                    key: {
                        remoteJid,
                        fromMe,
                        id: messageId,
                    },
                    pushName,
                    messageType,
                    text: messageText,
                },
            };

            console.log(`[Message In] [${sessionId}] from ${senderPhone} (${fromMe ? 'outgoing' : 'inbound'}): "${messageText.substring(0, 50)}"`);
            await sendWebhook(payload);
        } catch (err) {
            console.error(`[Message Handler Error] [${sessionId}]:`, err);
        }
    }
}
