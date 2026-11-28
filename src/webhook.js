import axios from 'axios';

/**
 * Dispatch an incoming event/message payload to the Laravel backend.
 */
export async function sendWebhook(payload) {
    const webhookUrl = process.env.WEBHOOK_URL || 'http://127.0.0.1:8000/api/whatsapp/webhook';
    try {
        const response = await axios.post(webhookUrl, payload, {
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'NexaBot-WA-Engine/1.0',
            },
            timeout: 15000,
        });
        return response.data;
    } catch (error) {
        const errDetail = error.response?.data || error.message;
        console.error(`[Webhook] Failed to dispatch to ${webhookUrl}:`, errDetail);
        return null;
    }
}
