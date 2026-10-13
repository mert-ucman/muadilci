/**
 * scripts/emulator/seed.mjs — YEREL emulator'ı test verisiyle doldurur.
 *
 *  1) Canlı Firestore'dan (YALNIZCA OKUMA) katalog + kullanıcı + yorum koleksiyonlarını
 *     okur ve yerel Firestore emulator'ına (127.0.0.1:8080) kopyalar. Canlıya HİÇBİR
 *     şey yazılmaz.
 *  2) Auth emulator'ında test hesapları oluşturur (admin / moderatör / üye) ve bunların
 *     users / publicProfiles / usernames belgelerini yazar. Giriş bilgileri
 *     scripts/emulator/test-accounts.local.json dosyasına kaydedilir (git'e girmez).
 *
 * Önkoşul: firebase emulators:start (auth, firestore) çalışıyor olmalı.
 * Kullanım: node scripts/emulator/seed.mjs
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import os from 'os';
import crypto from 'crypto';

const PROJECT_ID = 'muadilci-890e4';
const DOCS = `projects/${PROJECT_ID}/databases/(default)/documents`;
const PROD = `https://firestore.googleapis.com/v1/${DOCS}`;
const EMU = `http://127.0.0.1:8080/v1/${DOCS}`;
const AUTH_EMU = 'http://127.0.0.1:9099';
const ACCOUNTS_PATH = new URL('./test-accounts.local.json', import.meta.url);

// Kopyalanacak koleksiyonlar (yalnızca okunur)
const COLLECTIONS = ['brands', 'perfumes', 'muadils', 'sliderImages', 'settings', 'reviews', 'users', 'publicProfiles', 'usernames'];

// ── Canlı okuma için Firebase CLI OAuth (bkz. scripts/update_notes.mjs) ──
const cfg = JSON.parse(readFileSync(`${os.homedir()}/.config/configstore/firebase-tools.json`, 'utf8'));
let _token = null;
async function prodToken() {
  if (_token) return _token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com',
      client_secret: 'j9iVZfS8kkCEFUPaAeJV0sAi',
      refresh_token: cfg.tokens.refresh_token, grant_type: 'refresh_token',
    }),
  });
  _token = (await r.json()).access_token;
  return _token;
}
async function prodList(col) {
  const out = []; let pt = '';
  do {
    const r = await fetch(`${PROD}/${col}?pageSize=300${pt ? `&pageToken=${pt}` : ''}`, { headers: { Authorization: `Bearer ${await prodToken()}` } });
    const d = await r.json();
    if (d.error) throw new Error(`${col}: ${d.error.message}`);
    out.push(...(d.documents || [])); pt = d.nextPageToken;
  } while (pt);
  return out;
}

// ── Emulator yazma ("Bearer owner" emulator'da kuralları baypas eder) ──
async function emu(path, init = {}) {
  const r = await fetch(path, { ...init, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(`${r.status} ${JSON.stringify(d.error || d).slice(0, 300)}`);
  return d;
}
async function emuCommit(writes) {
  for (let i = 0; i < writes.length; i += 400) {
    await emu(`${EMU}:commit`, { method: 'POST', body: JSON.stringify({ writes: writes.slice(i, i + 400) }) });
  }
}
const localName = (prodName) => prodName.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents/, DOCS);

// REST alan yardımcıları
const S = (v) => ({ stringValue: v });
const B = (v) => ({ booleanValue: v });
const TS = () => ({ timestampValue: new Date().toISOString() });

async function main() {
  // Emulator ayakta mı?
  try { await fetch('http://127.0.0.1:8080/'); } catch { throw new Error('Firestore emulator çalışmıyor (127.0.0.1:8080).'); }

  // 1) Canlıdan oku → emulator'a yaz
  for (const col of COLLECTIONS) {
    const docs = await prodList(col);
    await emuCommit(docs.map((d) => ({ update: { name: localName(d.name), fields: d.fields || {} } })));
    console.log(`✓ ${col}: ${docs.length} belge kopyalandı`);
  }

  // 2) Test hesapları
  const prev = existsSync(ACCOUNTS_PATH) ? JSON.parse(readFileSync(ACCOUNTS_PATH, 'utf8')) : null;
  const pass = () => prev?.password || `Test-${crypto.randomBytes(6).toString('hex')}`;
  const password = pass();
  const accounts = [
    { key: 'admin', role: 'admin', username: 'testadmin', name: 'Test Admin', email: 'test-admin@muadilci.test' },
    { key: 'mod', role: 'moderator', username: 'testmod', name: 'Test Moderatör', email: 'test-mod@muadilci.test' },
    { key: 'user', role: 'user', username: 'testuye', name: 'Test Üye', email: 'test-uye@muadilci.test' },
  ];
  for (const a of accounts) {
    // Varsa tekrar oluşturma (emulator yeniden başlatılmadıysa)
    let localId;
    const r = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: a.email, password, returnSecureToken: true }),
    });
    const d = await r.json();
    if (d.localId) localId = d.localId;
    else {
      const s = await fetch(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: a.email, password, returnSecureToken: true }),
      }).then((x) => x.json());
      if (!s.localId) throw new Error(`Hesap oluşturulamadı: ${a.email} ${JSON.stringify(d.error || s.error)}`);
      localId = s.localId;
    }
    // E-postayı doğrulanmış yap
    await emu(`${AUTH_EMU}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`, {
      method: 'POST', body: JSON.stringify({ localId, emailVerified: true, displayName: a.name }),
    });
    a.uid = localId;
    await emuCommit([
      { update: { name: `${DOCS}/users/${localId}`, fields: {
        uid: S(localId), email: S(a.email), name: S(a.name), username: S(a.username), role: S(a.role),
        active: B(true), avatar: S(a.name[0]), createdAt: TS(),
      } } },
      { update: { name: `${DOCS}/publicProfiles/${localId}`, fields: {
        uid: S(localId), name: S(a.name), username: S(a.username), role: S(a.role),
      } } },
      { update: { name: `${DOCS}/usernames/${a.username}`, fields: { uid: S(localId) } } },
    ]);
    console.log(`✓ Test hesabı: ${a.role} (${a.email})`);
  }
  writeFileSync(ACCOUNTS_PATH, JSON.stringify({
    note: 'YALNIZCA yerel emulator test hesapları. E-posta ile giriş yap (kullanıcı adıyla giriş emulator\'da çalışmaz).',
    password,
    accounts: accounts.map(({ key, role, email, username, uid }) => ({ key, role, email, username, uid })),
  }, null, 2));
  console.log(`\nGiriş bilgileri: scripts/emulator/test-accounts.local.json`);
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
