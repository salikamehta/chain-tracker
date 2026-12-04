import crypto from 'node:crypto';

const V = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
const url = () => `https://graph.facebook.com/${V}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;

async function post(body) {
  const r = await fetch(url(), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + process.env.WHATSAPP_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  if (!r.ok) { const t = await r.text(); console.error('WhatsApp send failed', r.status, t); return false; }
  return true;
}

// Free-form text: allowed within 24 hours of the person's last message to the bot.
export const sendText = (to, text) => post({ to, type: 'text', text: { body: String(text).slice(0, 4000), preview_url: false } });

// Template message: needed to start a conversation (e.g. the morning brief) outside that window.
export const sendTemplate = (to, name, params) => post({
  to, type: 'template',
  template: { name, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' }, components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }] },
});

export const markRead = id => post({ status: 'read', message_id: id });

// Checks the request really came from Meta.
export function validSignature(raw, header) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return true; // not configured yet: allow while testing
  if (!header?.startsWith('sha256=')) return false;
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
