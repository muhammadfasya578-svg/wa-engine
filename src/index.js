import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import {
    createSession,
    getSessionStatus,
    requestPairingCode,
    sendMessage,
    sendMedia,
    sendPresence,
    markRead,
    disconnectSession,
    deleteSession,
    initAllSavedSessions,
} from './sessionManager.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY || '';

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Request logging middleware
app.use((req, res, next) => {
    console.log(`[HTTP] ${req.method} ${req.url}`);
    next();
});

// Authentication middleware
app.use((req, res, next) => {
    if (req.path === '/' || req.path === '/health') {
        return next();
    }

    if (!API_KEY) {
        return next();
    }

    const providedKey = req.headers['apikey'] || req.headers['authorization'];
    if (!providedKey || providedKey !== API_KEY) {
        return res.status(401).json({ error: 'Unauthorized: Invalid API key' });
    }

    next();
});

// Health check
app.get('/', (req, res) => {
    res.json({
        service: 'NexaBot WhatsApp Engine',
        status: 'running',
        engine: 'Baileys Multi-Device',
        timestamp: new Date().toISOString(),
    });
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

/**
 * POST /session/create
 * Body: { sessionId: string }
 */
app.post('/session/create', async (req, res) => {
    try {
        const { sessionId } = req.body;
        if (!sessionId) {
            return res.status(400).json({ error: 'sessionId is required' });
        }

        const session = await createSession(sessionId);
        res.json({
            success: true,
            status: session.state,
            connected: session.connected,
        });
    } catch (err) {
        console.error('[Route Error] /session/create:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /session/status/:sessionId
 */
app.get('/session/status/:sessionId', (req, res) => {
    try {
        const { sessionId } = req.params;
        const status = getSessionStatus(sessionId);
        res.json(status);
    } catch (err) {
        console.error('[Route Error] /session/status:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /session/pairing-code/:sessionId
 * Body: { phone: string }
 */
app.post('/session/pairing-code/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { phone } = req.body;

        if (!phone) {
            return res.status(400).json({ error: 'phone number is required' });
        }

        const code = await requestPairingCode(sessionId, phone);
        res.json({ code });
    } catch (err) {
        console.error('[Route Error] /session/pairing-code:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * POST /session/send-text/:sessionId
 * Body: { to: string, text: string, quoted?: object }
 */
app.post('/session/send-text/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { to, text, quoted } = req.body;

        if (!to || !text) {
            return res.status(400).json({ error: 'to and text are required' });
        }

        const result = await sendMessage(sessionId, to, text, quoted);
        res.json(result);
    } catch (err) {
        console.error('[Route Error] /session/send-text:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /session/send-media/:sessionId
 * Body: { to, url, type, mimeType?, fileName?, caption?, quoted? }
 */
app.post('/session/send-media/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { to, url, type, mimeType, fileName, caption, quoted } = req.body;

        if (!to || !url || !type) {
            return res.status(400).json({ error: 'to, url, and type are required' });
        }

        const result = await sendMedia(sessionId, to, url, type, {
            mimeType,
            fileName,
            caption,
            quoted,
        });

        res.json(result);
    } catch (err) {
        console.error('[Route Error] /session/send-media:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /session/presence/:sessionId
 * Body: { to: string, presence: string }
 */
app.post('/session/presence/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { to, presence = 'composing' } = req.body;

        if (!to) {
            return res.status(400).json({ error: 'to is required' });
        }

        const result = await sendPresence(sessionId, to, presence);
        res.json(result);
    } catch (err) {
        console.error('[Route Error] /session/presence:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /session/mark-read/:sessionId
 * Body: { to: string, messageId: string }
 */
app.post('/session/mark-read/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { to, messageId } = req.body;

        if (!to || !messageId) {
            return res.status(400).json({ error: 'to and messageId are required' });
        }

        const result = await markRead(sessionId, to, messageId);
        res.json(result);
    } catch (err) {
        console.error('[Route Error] /session/mark-read:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /session/disconnect/:sessionId
 */
app.post('/session/disconnect/:sessionId', async (req, res) => {
    try {
        const { sessionId } = req.params;
        await disconnectSession(sessionId);
        res.json({ success: true });
    } catch (err) {
        console.error('[Route Error] /session/disconnect:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * DELETE /session/delete/:sessionId
 */
app.delete('/session/delete/:sessionId', (req, res) => {
    try {
        const { sessionId } = req.params;
        deleteSession(sessionId);
        res.json({ success: true });
    } catch (err) {
        console.error('[Route Error] /session/delete:', err);
        res.status(500).json({ error: err.message });
    }
});

// Start the server
app.listen(PORT, '0.0.0.0', async () => {
    console.log(`===============================================`);
    console.log(`🚀 NexaBot WhatsApp Engine running on port ${PORT}`);
    console.log(`🔗 Webhook target: ${process.env.WEBHOOK_URL || 'http://127.0.0.1:8000/api/whatsapp/webhook'}`);
    console.log(`===============================================`);

    // Restore any existing sessions from disk
    await initAllSavedSessions();
});
