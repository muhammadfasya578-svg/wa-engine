import makeWASocket, {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { handleMessagesUpsert } from './messageHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SESSIONS_DIR = process.env.SESSIONS_DIR || path.join(__dirname, '../sessions');

// Ensure sessions directory exists
if (!fs.existsSync(SESSIONS_DIR)) {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

// In-memory active sessions map
const sessions = new Map();

const logger = pino({ level: 'silent' });

/**
 * Format recipient phone number into a valid WhatsApp JID
 */
export function formatJid(to) {
    if (!to) return '';
    const clean = to.toString().trim();
    if (clean.includes('@')) return clean;
    return `${clean.replace(/\D/g, '')}@s.whatsapp.net`;
}

/**
 * Create or get an existing WhatsApp session
 */
export async function createSession(sessionId) {
    if (sessions.has(sessionId)) {
        const existing = sessions.get(sessionId);
        if (existing.connected || existing.state === 'connecting') {
            return existing;
        }
    }

    const sessionPath = path.join(SESSIONS_DIR, sessionId);
    if (!fs.existsSync(sessionPath)) {
        fs.mkdirSync(sessionPath, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
    const { version } = await fetchLatestBaileysVersion();

    const sessionData = {
        sessionId,
        sock: null,
        connected: false,
        state: 'connecting',
        qrCode: null,
        qrType: null,
        phone: null,
        profile_name: 'WhatsApp User',
        profile_picture: null,
    };
    sessions.set(sessionId, sessionData);

    const sock = makeWASocket({
        version,
        logger,
        printQRInTerminal: false,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger),
        },
        browser: ['NexaBot AI', 'Chrome', '124.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: true,
    });

    sessionData.sock = sock;

    // Handle credentials update
    sock.ev.on('creds.update', saveCreds);

    // Handle connection state changes
    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            try {
                const qrDataUrl = await qrcode.toDataURL(qr, { scale: 8, margin: 2 });
                sessionData.qrCode = qrDataUrl;
                sessionData.qrType = 'image';
                sessionData.state = 'connecting';
                console.log(`[Session] [${sessionId}] Generated QR Code.`);
            } catch (err) {
                console.error(`[Session] [${sessionId}] QR generation error:`, err);
            }
        }

        if (connection === 'close') {
            sessionData.connected = false;
            sessionData.state = 'disconnected';

            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

            console.log(`[Session] [${sessionId}] Connection closed (code: ${statusCode}). Reconnect: ${shouldReconnect}`);

            if (shouldReconnect) {
                setTimeout(() => {
                    console.log(`[Session] [${sessionId}] Reconnecting...`);
                    createSession(sessionId).catch(console.error);
                }, 3000);
            } else {
                console.log(`[Session] [${sessionId}] Session logged out. Cleaning up.`);
                deleteSession(sessionId);
            }
        } else if (connection === 'open') {
            sessionData.connected = true;
            sessionData.state = 'open';
            sessionData.qrCode = null;
            sessionData.qrType = null;

            if (sock.user) {
                const userPhone = sock.user.id.split(':')[0].split('@')[0];
                sessionData.phone = userPhone;
                sessionData.profile_name = sock.user.name || 'WhatsApp User';

                // Try fetching profile picture
                try {
                    const ppUrl = await sock.profilePictureUrl(sock.user.id, 'image');
                    sessionData.profile_picture = ppUrl;
                } catch {
                    sessionData.profile_picture = null;
                }
            }

            console.log(`[Session] [${sessionId}] Connected successfully as ${sessionData.phone} (${sessionData.profile_name})`);
        }
    });

    // Handle incoming messages
    sock.ev.on('messages.upsert', async (upsert) => {
        await handleMessagesUpsert(sessionId, upsert, sessionData);
    });

    return sessionData;
}

/**
 * Request a pairing code for a phone number
 */
export async function requestPairingCode(sessionId, phone) {
    let session = sessions.get(sessionId);
    if (!session || !session.sock) {
        session = await createSession(sessionId);
    }

    const cleanPhone = phone.replace(/\D/g, '');
    if (!cleanPhone) {
        throw new Error('Nomor telepon tidak valid.');
    }

    // Wait slightly for socket connection handshake if just created
    await new Promise((resolve) => setTimeout(resolve, 1500));

    try {
        const code = await session.sock.requestPairingCode(cleanPhone);
        session.qrCode = code;
        session.qrType = 'code';
        console.log(`[Session] [${sessionId}] Generated pairing code: ${code} for phone ${cleanPhone}`);
        return code;
    } catch (err) {
        console.error(`[Session] [${sessionId}] Pairing code error:`, err);
        throw err;
    }
}

/**
 * Get status of a session
 */
export function getSessionStatus(sessionId) {
    const session = sessions.get(sessionId);
    if (!session) {
        // Check if session directory exists on disk
        const sessionPath = path.join(SESSIONS_DIR, sessionId);
        const hasSavedAuth = fs.existsSync(sessionPath) && fs.readdirSync(sessionPath).length > 0;

        return {
            connected: false,
            state: hasSavedAuth ? 'connecting' : 'disconnected',
            qrCode: null,
            qrType: null,
            phone: null,
            profile_name: 'WhatsApp User',
            profile_picture: null,
        };
    }

    return {
        connected: session.connected,
        state: session.state,
        qrCode: session.qrCode,
        qrType: session.qrType,
        phone: session.phone,
        profile_name: session.profile_name,
        profile_picture: session.profile_picture,
    };
}

/**
 * Send a plain text message
 */
export async function sendMessage(sessionId, to, text, quoted = null) {
    const session = sessions.get(sessionId);
    if (!session || !session.sock || !session.connected) {
        throw new Error('Sesi WhatsApp tidak terhubung');
    }

    const jid = formatJid(to);
    const options = {};
    if (quoted) {
        options.quoted = quoted;
    }

    const result = await session.sock.sendMessage(jid, { text }, options);
    return {
        success: true,
        messageId: result.key.id,
        waMessageId: result.key.id,
    };
}

/**
 * Send media message (image, video, audio, document)
 */
export async function sendMedia(sessionId, to, url, type, options = {}) {
    const session = sessions.get(sessionId);
    if (!session || !session.sock || !session.connected) {
        throw new Error('Sesi WhatsApp tidak terhubung');
    }

    const jid = formatJid(to);
    const sendOptions = {};
    if (options.quoted) {
        sendOptions.quoted = options.quoted;
    }

    let messageContent = {};

    switch (type.toLowerCase()) {
        case 'image':
            messageContent = {
                image: { url },
                caption: options.caption || '',
                mimetype: options.mimeType || 'image/jpeg',
            };
            break;
        case 'video':
            messageContent = {
                video: { url },
                caption: options.caption || '',
                mimetype: options.mimeType || 'video/mp4',
            };
            break;
        case 'audio':
            messageContent = {
                audio: { url },
                mimetype: options.mimeType || 'audio/mp4',
                ptt: true, // Voice note mode
            };
            break;
        case 'document':
        default:
            messageContent = {
                document: { url },
                fileName: options.fileName || 'document.pdf',
                caption: options.caption || '',
                mimetype: options.mimeType || 'application/pdf',
            };
            break;
    }

    const result = await session.sock.sendMessage(jid, messageContent, sendOptions);
    return {
        success: true,
        messageId: result.key.id,
        waMessageId: result.key.id,
    };
}

/**
 * Send typing/presence indicator
 */
export async function sendPresence(sessionId, to, presence = 'composing') {
    const session = sessions.get(sessionId);
    if (!session || !session.sock || !session.connected) {
        return { success: false, error: 'Session not connected' };
    }

    const jid = formatJid(to);
    await session.sock.sendPresenceUpdate(presence, jid);
    return { success: true };
}

/**
 * Send read receipt (blue checkmarks)
 */
export async function markRead(sessionId, to, messageId) {
    const session = sessions.get(sessionId);
    if (!session || !session.sock || !session.connected) {
        return { success: false, error: 'Session not connected' };
    }

    const jid = formatJid(to);
    await session.sock.readMessages([{ remoteJid: jid, id: messageId, fromMe: false }]);
    return { success: true };
}

/**
 * Disconnect (logout) session
 */
export async function disconnectSession(sessionId) {
    const session = sessions.get(sessionId);
    if (session?.sock) {
        try {
            await session.sock.logout();
        } catch {}
    }
    deleteSession(sessionId);
    return true;
}

/**
 * Delete session folder and clean from memory
 */
export function deleteSession(sessionId) {
    const session = sessions.get(sessionId);
    if (session?.sock) {
        try {
            session.sock.end(new Error('Session deleted'));
        } catch {}
    }
    sessions.delete(sessionId);

    const sessionPath = path.join(SESSIONS_DIR, sessionId);
    if (fs.existsSync(sessionPath)) {
        try {
            fs.rmSync(sessionPath, { recursive: true, force: true });
        } catch (err) {
            console.error(`[Session] Failed to delete directory for ${sessionId}:`, err);
        }
    }
    return true;
}

/**
 * Restore and initialize all sessions found in storage on startup
 */
export async function initAllSavedSessions() {
    if (!fs.existsSync(SESSIONS_DIR)) return;

    const sessionFolders = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name);

    console.log(`[Startup] Found ${sessionFolders.length} saved WhatsApp sessions. Initializing...`);

    for (const id of sessionFolders) {
        try {
            console.log(`[Startup] Restoring session: ${id}`);
            await createSession(id);
        } catch (err) {
            console.error(`[Startup] Failed to restore session ${id}:`, err);
        }
    }
}
