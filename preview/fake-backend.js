// Preview-only stand-in for Supabase: keeps data in this browser so the app can be tried without accounts.
const ME = 'u-me', PAPA = 'u-papa';
const KEY = 'waffle.preview.v3';
const T0 = new Date(); const day = n => { const d = new Date(T0); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const ago = h => new Date(Date.now() - h * 36e5).toISOString();
const ms = h => Date.now() - h * 36e5;
let sid = 0; const st = (text, o = {}) => ({ id: 's' + (++sid), text, kind: 'do', followUp: null, started: null, done: false, doneAt: null, nudges: 0, ...o });
const task = (title, o, steps) => ({ id: 't' + (++sid), owner_id: ME, assignee_id: ME, title, notes: '', deadline: null, priority: 0, snooze_until: null, done: false, done_at: null, amount: '', src: null, nudged_at: null, nudged_by: null, example: true, created_at: ago(o.age || 72), updated_at: ago(o.idle || 2), log: [{ ts: ms(o.age || 72), text: 'Created', by: o.owner_id || ME }], steps, ...o });
function seedHabits() {
  const pick = ns => ns.map(n => day(-n));
  return [
    { id: 'h1', owner_id: ME, title: 'Work out', emoji: '🏋️', per_week: 4, days: pick([1, 3, 6, 8, 9, 12, 15, 17, 20]), archived: false, created_at: ago(500) },
    { id: 'h2', owner_id: ME, title: 'Read 20 minutes', emoji: '📖', per_week: 7, days: pick([0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 13, 14]), archived: false, created_at: ago(480) },
    { id: 'h3', owner_id: ME, title: 'Drink 2 litres of water', emoji: '💧', per_week: 7, days: pick([1, 2, 4, 5, 8, 9, 11]), archived: false, created_at: ago(470) },
    { id: 'h4', owner_id: ME, title: 'Meditate', emoji: '🧘', per_week: 3, days: pick([2, 9, 11, 16]), archived: false, created_at: ago(460) },
  ];
}
function seed() {
  return {
    tasks: [
      task('Renew health insurance', { area: 'Health', priority: 2, deadline: day(6), age: 190, idle: 30, notes: 'Policy no. 0000-SAMPLE. Agent: Priya, 555-0142.' }, [st('Find last year’s policy number', { done: true, doneAt: ms(190) }), st('Email agent asking for renewal quote', { done: true, doneAt: ms(170) }), st('Call agent, left a message', { done: true, doneAt: ms(120) }), st('Wait for agent’s quote', { kind: 'wait', started: day(-5), followUp: day(-1), who: 'Priya (agent)' }), st('Compare with one other insurer'), st('Pay renewal premium')]),
      task('Sleek kitchen payment', { area: 'Home', priority: 1, deadline: day(1), amount: 'INR 48,000', age: 30, idle: 3 }, [st('Check final invoice against the quote', { done: true, doneAt: ms(0) }), st('Pay balance by bank transfer')]),
      task('US visa research', { age: 20, idle: 20 }, [st('Check which visa type fits'), st('List documents needed'), st('Book appointment slot', { who: 'Travel agent' })]),
      task('Dyson linking to mobile', { age: 20, idle: 20 }, [st('Dyson linking to mobile')]),
      task('Cataract surgery research for Papa', { area: 'Family', priority: 2, age: 60, idle: 4 }, [st('Ask two friends which eye hospital they used', { done: true, doneAt: ms(26) }), st('Shortlist 3 surgeons and fees', { done: true, doneAt: ms(0) }), st('Book first consultation')]),
      task('Get car serviced', { age: 50, idle: 5 }, [st('Call garage for a slot', { done: true, doneAt: ms(5) }), st('Wait for garage to confirm slot', { kind: 'wait', started: day(0), followUp: day(2) })]),
      task('Return headphones', { age: 160, idle: 140 }, [st('Request return on website', { done: true, doneAt: ms(160) }), st('Print label and pack')]),
      task('Book dentist check-up', { area: 'Health', snooze_until: day(3), age: 90 }, [st('Book dentist check-up')]),
      task('Pay electricity bill', { area: 'Money', owner_id: ME, assignee_id: PAPA, deadline: day(4), age: 30, idle: 6, log: [{ ts: ms(30), text: 'Asked Papa to do this', by: ME }, { ts: ms(6), text: 'Done: Find last month’s bill', by: PAPA }] }, [st('Find last month’s bill', { done: true, doneAt: ms(6) }), st('Pay on the BESCOM app')]),
      task('Send Aadhaar copy for bank KYC', { owner_id: PAPA, assignee_id: ME, age: 10, idle: 10, log: [{ ts: ms(10), text: 'Asked to do this', by: PAPA }] }, [st('Send Aadhaar copy for bank KYC')]),
      task('Renew gym membership', { area: 'Health', done: true, done_at: ago(1), age: 120, idle: 1 }, [st('Ask front desk about renewal offer', { done: true, doneAt: ms(120) }), st('Wait for offer email', { kind: 'wait', done: true, doneAt: ms(50) }), st('Pay for 12 months', { done: true, doneAt: ms(1) })]),
      task('Renew passport', { done: true, done_at: ago(30), age: 35, idle: 30 }, [st('Do it', { done: true, doneAt: ms(30) })]),
      task('Pay credit card bill', { area: 'Money', done: true, done_at: ago(26), age: 31, idle: 26 }, [st('Do it', { done: true, doneAt: ms(26) })]),
      task('Fix bathroom tap', { area: 'Home', done: true, done_at: ago(24), age: 29, idle: 24 }, [st('Do it', { done: true, doneAt: ms(24) })]),
      task('Annual blood test', { area: 'Health', done: true, done_at: ago(21), age: 26, idle: 21 }, [st('Do it', { done: true, doneAt: ms(21) })]),
      task('Book Diwali train tickets', { done: true, done_at: ago(19), age: 24, idle: 19 }, [st('Do it', { done: true, doneAt: ms(19) })]),
      task('File tax return', { area: 'Money', done: true, done_at: ago(17), age: 22, idle: 17 }, [st('Do it', { done: true, doneAt: ms(17) })]),
      task('Call Nani', { area: 'Family', done: true, done_at: ago(15), age: 20, idle: 15 }, [st('Do it', { done: true, doneAt: ms(15) })]),
      task('Replace kitchen bulb', { area: 'Home', done: true, done_at: ago(12), age: 17, idle: 12 }, [st('Do it', { done: true, doneAt: ms(12) })]),
      task('Dentist cleaning', { area: 'Health', done: true, done_at: ago(11), age: 16, idle: 11 }, [st('Do it', { done: true, doneAt: ms(11) })]),
      task('Transfer rent', { area: 'Money', done: true, done_at: ago(9), age: 14, idle: 9 }, [st('Do it', { done: true, doneAt: ms(9) })]),
      task("Order Papa's eye drops", { area: 'Family', done: true, done_at: ago(7), age: 12, idle: 7 }, [st('Do it', { done: true, doneAt: ms(7) })]),
      task('Yoga mat return', { done: true, done_at: ago(5), age: 10, idle: 5 }, [st('Do it', { done: true, doneAt: ms(5) })]),
      task('Clear inbox from bank', { area: 'Money', done: true, done_at: ago(3), age: 8, idle: 3 }, [st('Do it', { done: true, doneAt: ms(3) })]),
      task("Plan Mum's birthday dinner", { area: 'Family', done: true, done_at: ago(2), age: 7, idle: 2 }, [st('Do it', { done: true, doneAt: ms(2) })]),
      task('Send birthday gift to Mum', { area: 'Family', done: true, done_at: ago(0), age: 6, idle: 0 }, [st('Pick a gift', { done: true, doneAt: ms(5) }), st('Order it', { done: true, doneAt: ms(0) })]),
    ],
    habits: seedHabits(),
    families: [{ id: 'f1', name: 'Mehta family', invite_code: 'sample1' }],
    family_members: [{ family_id: 'f1', user_id: ME }, { family_id: 'f1', user_id: PAPA }],
    contacts: [{ id: 'c1', name: 'Priya (agent)', phone: '919800000000', email: null }],
    profiles: [{ id: ME, name: 'You', areas: [{ n: 'Health', h: 336 }, { n: 'Money', h: 26 }, { n: 'Home', h: 152 }, { n: 'Family', h: 272 }] }, { id: PAPA, name: 'Papa' }],
  };
}
let db; try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
if (!db) db = seed();
if (!db.habits) db.habits = seedHabits();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} };
window.resetPreview = () => { try { localStorage.removeItem(KEY); } catch {} location.reload(); };
function q(table) {
  const f = []; let op = 'select', payload;
  const b = {
    select() { return b; }, order() { return b; }, eq(k, v) { f.push(r => r[k] === v); return b; }, in(k, vs) { f.push(r => vs.includes(r[k])); return b; },
    insert(row) { op = 'insert'; payload = row; return b; }, update(row) { op = 'update'; payload = row; return b; }, delete() { op = 'delete'; return b; },
    then(res, rej) {
      const rows = db[table] = db[table] || []; const out = { data: null, error: null };
      if (op === 'select') out.data = rows.filter(r => f.every(x => x(r))).map(r => JSON.parse(JSON.stringify(r)));
      if (op === 'insert') { const r = { id: 'x' + Math.random().toString(36).slice(2, 10), ...payload, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }; rows.push(r); out.data = [JSON.parse(JSON.stringify(r))]; }
      if (op === 'update') { const hit = rows.filter(r => f.every(x => x(r))); hit.forEach(r => Object.assign(r, payload, { updated_at: new Date().toISOString() })); out.data = JSON.parse(JSON.stringify(hit)); }
      if (op === 'delete') db[table] = rows.filter(r => !f.every(x => x(r)));
      if (op !== 'select') save();
      return Promise.resolve(out).then(res, rej);
    },
  };
  return b;
}
function createClient() {
  const session = { access_token: 'preview', user: { id: ME, created_at: new Date().toISOString() } };
  return {
    from: q,
    rpc: async (fn, a) => {
      if (fn === 'me') return { data: { id: ME, name: db.profiles[0].name, tz: 'Asia/Kolkata', brief: true, whatsapp: null, gcal: !!db.gcal, gcal_auto: db.gcal_auto !== false, gcal_synced: db.gcal_synced || null } };
      if (fn === 'new_cal_token') return { data: null, error: { message: 'this works once the app is live (the preview has no server)' } };
      if (fn === 'leave_family') { db.family_members = db.family_members.filter(m => !(m.family_id === a.f && m.user_id === ME)); save(); return { data: null }; }
      if (fn === 'create_family') { const fam = { id: 'f' + Date.now(), name: a.fname || 'Family', invite_code: 'sample' }; db.families.push(fam); db.family_members.push({ family_id: fam.id, user_id: ME }); save(); return { data: fam }; }
      return { data: null };
    },
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange() {}, signOut: async () => {}, updateUser: async (u) => { session.user = { ...session.user, user_metadata: { ...(session.user.user_metadata || {}), ...(u.data || {}) } }; return { data: { user: session.user }, error: null }; } },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
  };
}
const realFetch = window.fetch.bind(window);
window.fetch = async (url, opts) => {
  const u = String(url);
  const ok = j => new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json' } });
  if (u.endsWith('/api/config')) return ok({ supabaseUrl: 'preview', supabaseAnonKey: 'preview', botNumber: null, phoneAuth: false });
  if (u.endsWith('/api/plan')) return ok({ brief: 'In the real app, Claude writes this from your own tasks. Today: chase the insurance quote first, since it’s overdue and unblocks the renewal, then pay the kitchen balance before tomorrow.', top: [], tips: {} });
  if (u.endsWith('/api/remind')) return ok({ ok: true, emailed: false, warn: 'Saved. In this preview nothing is emailed.' });
  if (u.endsWith('/api/gcal')) {
    const a = JSON.parse(opts?.body || '{}');
    if (a.action === 'link') {
      if (!/^https:\/\/calendar\.google\.com\//.test(a.url || '')) return new Response(JSON.stringify({ error: 'Paste the “Secret address in iCal format” from Google Calendar settings. It starts with https://calendar.google.com/calendar/ical/' }), { status: 400 });
      const mk = (title, d, notes) => ({ ...task(title, { deadline: day(d), notes: notes + '\nFrom your calendar', src: 'gcal:' + title, age: 0, idle: 0 }, [st(title)]) });
      db.tasks.push(mk('Team standup', 0, '11:00–11:15 · Google Meet'), mk('Call with CA about taxes', 1, '15:30–16:00'), mk('Dinner at Nani’s', 3, 'All day'));
      db.gcal = true; db.gcal_synced = new Date().toISOString(); save(); return ok({ ok: true, added: 3 });
    }
    if (a.action === 'unlink') { db.gcal = false; save(); return ok({ ok: true }); }
    if (a.action === 'auto') { db.gcal_auto = !!a.on; save(); return ok({ ok: true }); }
    if (a.action === 'preview') return ok({ items: [{ key: 'k1', title: 'Physio session', day: day(2), time: '08:00' }, { key: 'k2', title: 'Parent-teacher meeting', day: day(4), time: '17:30' }] });
    if (a.action === 'add') return ok({ ok: true, added: (a.keys || []).length });
    return ok({ ok: true, added: 0, removed: 0 });
  }
  if (u.endsWith('/api/import')) return new Response(JSON.stringify({ error: 'reading bills works in the real app, not in this preview' }), { status: 400 });
  return realFetch(url, opts);
};
