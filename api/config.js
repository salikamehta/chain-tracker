import { json } from '../lib/db.js';

// Public settings the browser needs. The anon key is designed to be public; row level security protects the data.
export function GET() {
  return json({
    supabaseUrl: process.env.SUPABASE_URL || null,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || null,
    botNumber: (process.env.WHATSAPP_BOT_NUMBER || '').replace(/\D/g, '') || null,
    phoneAuth: process.env.PHONE_AUTH === '1',
    googleAuth: process.env.GOOGLE_AUTH === '1',
    mail: !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
  });
}
