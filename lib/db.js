import { createClient } from '@supabase/supabase-js';

let admin;
// Server-only client with full access. Never send this key to the browser.
export function db() {
  if (!admin) admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  return admin;
}

// Works out who is calling from the "Authorization: Bearer <token>" header the app sends.
export async function userFrom(request) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await db().auth.getUser(token);
  return error ? null : data.user;
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
