/**
 * backfill_rewards.mjs
 * Ekonomi sistemi öncesi yapılmış ONAYLI değerlendirmeler için geriye dönük ödül dağıtımı.
 *
 *  - Her onaylı ve henüz ödüllendirilmemiş (rewarded != true) değerlendirme, türüne göre
 *    (puan+yorum / sadece puan / sadece yorum) güncel ekonomi değerini alır.
 *  - Günlük MP limiti UYGULANMAZ (karar: geçmiş yorumların MP'si doğrudan bakiyeye).
 *  - MP sistemi KAPALIYSA (economyConfig/current.mpEnabled != true) yalnızca XP verilir,
 *    rewardedMp = 0 yazılır. rewardType saklandığı için MP açılınca geriye dönük MP
 *    ayrıca hesaplanabilir (rewardBackfill: true işaretli yorumlar).
 *  - reviewRewardLedger/{userId_muadilId} yazılır → yorum silinip yeniden yazılırsa
 *    tekrar ödül alınmaz (sunucudaki kuralla aynı).
 *  - Haftalık XP'ye EKLENMEZ: rewardedAt = yorumun createdAt'i → haftalık sıralama şişmez,
 *    silmede de haftalıktan düşülmez.
 *  - Kullanıcı: xpTotal / mp / approvedReviewCount artırılır, rozetler yeni sayıya göre eklenir.
 *  - Değerlendirme: rewarded / rewardType / rewardedXp / rewardedMp / rewardedAt yazılır
 *    → aynı yorum ikinci kez ödül almaz (betik tekrar çalıştırılsa bile).
 *  - Kullanıcı başına tek atomik commit (kullanıcı + publicProfile + yorumları).
 *
 * Kullanım:
 *   node scripts/backfill_rewards.mjs            → yalnızca önizleme (hiçbir şey yazmaz)
 *   node scripts/backfill_rewards.mjs --write    → önizlemedeki dağıtımı CANLI Firestore'a yazar
 *   node scripts/backfill_rewards.mjs --emulator [--write] → aynısı, YEREL emulator üzerinde
 */
import { readFileSync, writeFileSync } from 'fs';
import os from 'os';

const WRITE = process.argv.includes('--write');
const PROJECT_ID = 'muadilci-890e4';
const DB_PATH = `projects/${PROJECT_ID}/databases/(default)/documents`;
// --emulator: canlı yerine yerel Firestore emulator'ı (127.0.0.1:8080) okunur/yazılır
const EMULATOR = process.argv.includes('--emulator');
const BASE = EMULATOR
  ? `http://127.0.0.1:8080/v1/${DB_PATH}`
  : `https://firestore.googleapis.com/v1/${DB_PATH}`;
const PREVIEW_PATH = new URL('./backfill_rewards_preview.json', import.meta.url);

// Firebase CLI OAuth (bkz. scripts/update_notes.mjs) — refresh token CLI config'inden
const CLIENT_ID = '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com';
const CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi';
const cfg = JSON.parse(readFileSync(`${os.homedir()}/.config/configstore/firebase-tools.json`, 'utf8'));
let _token = null;
async function token() {
  if (EMULATOR) return 'owner';   // emulator: kuralları baypas eden yönetici token'ı
  if (_token) return _token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: cfg.tokens.refresh_token, grant_type: 'refresh_token' }),
  });
  _token = (await r.json()).access_token;
  return _token;
}
async function api(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' } });
  const d = await r.json();
  if (d.error) throw new Error(`${d.error.status}: ${d.error.message}`);
  return d;
}
async function listAll(col) {
  const out = []; let pt = '';
  do {
    const d = await api(`${BASE}/${col}?pageSize=300${pt ? `&pageToken=${pt}` : ''}`);
    out.push(...(d.documents || [])); pt = d.nextPageToken;
  } while (pt);
  return out;
}

// Firestore REST değer çözücü
const val = (f) => {
  if (!f) return undefined;
  if ('stringValue' in f) return f.stringValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return f.doubleValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('nullValue' in f) return null;
  if ('timestampValue' in f) return f.timestampValue;
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(val);
  return f;
};
const idOf = (d) => d.name.split('/').pop();

// ── Sunucudaki functions/gamification.js ile aynı kurallar ──
const ECON_DEFAULTS = { fullXp: 5, fullMp: 2, scoreOnlyXp: 3, scoreOnlyMp: 1, textOnlyXp: 1, textOnlyMp: 0 };
const REVIEW_BADGES = [
  ['ilk-kesif', 1], ['koku-meraklisi', 5], ['muadil-ciragi', 10], ['tester-avcisi', 25], ['koku-dedektifi', 50],
  ['blind-buy-kahramani', 75], ['muadil-uzmani', 100], ['koku-kasifi', 150], ['nota-ustasi', 200],
  ['bronz-burun', 250], ['gumus-burun', 500], ['altin-burun', 750], ['muadilci-efsanesi', 1000],
];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function reviewKind(r) {
  const s = isNum(r.similarity) && isNum(r.projection) && isNum(r.longevity);
  const t = typeof r.text === 'string' && r.text.trim().length > 0;
  return s && t ? 'full' : s ? 'scoreOnly' : t ? 'textOnly' : null;
}

async function main() {
  // Güncel ekonomi (admin değiştirdiyse onu kullan)
  let econ = { ...ECON_DEFAULTS, mpEnabled: false };
  try {
    const c = await api(`${BASE}/economyConfig/current`);
    for (const k of Object.keys(ECON_DEFAULTS)) if (Number.isInteger(val(c.fields?.[k]))) econ[k] = val(c.fields[k]);
    econ.mpEnabled = val(c.fields?.mpEnabled) === true;
  } catch { /* belge yok → varsayılanlar (MP kapalı) */ }

  const [reviewDocs, userDocs] = await Promise.all([listAll('reviews'), listAll('users')]);
  const users = new Map(userDocs.map((d) => [idOf(d), Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, val(v)]))]));

  const perUser = new Map();
  const skipped = { notApproved: 0, alreadyRewarded: 0, noUser: 0, empty: 0 };
  for (const d of reviewDocs) {
    const f = d.fields || {};
    const r = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, val(v)]));
    if (r.status !== 'approved') { skipped.notApproved++; continue; }
    if (r.rewarded === true) { skipped.alreadyRewarded++; continue; }
    const u = users.get(r.userId);
    if (!r.userId || r.userId === 'deleted' || !u || u.deleted) { skipped.noUser++; continue; }
    const kind = reviewKind(r);
    if (!kind) { skipped.empty++; continue; }
    const xp = econ[`${kind}Xp`], mp = econ.mpEnabled ? econ[`${kind}Mp`] : 0;
    if (!perUser.has(r.userId)) perUser.set(r.userId, { reviews: [], xp: 0, mp: 0 });
    const e = perUser.get(r.userId);
    e.reviews.push({ id: idOf(d), kind, xp, mp, muadilId: r.muadilId || null, createdAt: f.createdAt?.timestampValue || null });
    e.xp += xp; e.mp += mp;
  }

  const rows = [...perUser.entries()].map(([uid, e]) => {
    const u = users.get(uid);
    const count = (u.approvedReviewCount || 0) + e.reviews.length;
    const badges = [...new Set([...(u.badges || []), ...REVIEW_BADGES.filter(([, min]) => count >= min).map(([id]) => id)])];
    return {
      uid,
      user: u.username ? `@${u.username}` : (u.name || uid.slice(0, 6)),
      role: u.role || 'user',
      reviews: e.reviews.length,
      kinds: e.reviews.reduce((a, r) => ({ ...a, [r.kind]: (a[r.kind] || 0) + 1 }), {}),
      addXp: e.xp, addMp: e.mp,
      xpBefore: u.xpTotal || 0, xpAfter: (u.xpTotal || 0) + e.xp,
      mpBefore: u.mp || 0, mpAfter: (u.mp || 0) + e.mp,
      countAfter: count,
      newBadges: badges.filter((b) => !(u.badges || []).includes(b)),
      badges,
      reviewItems: e.reviews,
    };
  }).sort((a, b) => b.reviews - a.reviews);

  const totals = rows.reduce((t, r) => ({ users: t.users + 1, reviews: t.reviews + r.reviews, xp: t.xp + r.addXp, mp: t.mp + r.addMp }), { users: 0, reviews: 0, xp: 0, mp: 0 });
  writeFileSync(PREVIEW_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), econ, skipped, totals, rows }, null, 2));

  console.log(EMULATOR ? 'HEDEF: YEREL EMULATOR (127.0.0.1:8080)' : 'HEDEF: CANLI FIRESTORE');
  console.log(econ.mpEnabled ? 'MP sistemi: AÇIK (MP de dağıtılır)' : 'MP sistemi: KAPALI (yalnızca XP dağıtılır)');
  console.log(`Ekonomi: puan+yorum ${econ.fullXp} XP + ${econ.fullMp} MP · sadece puan ${econ.scoreOnlyXp}+${econ.scoreOnlyMp} · sadece yorum ${econ.textOnlyXp}+${econ.textOnlyMp}`);
  console.log(`Atlanan: ${JSON.stringify(skipped)}`);
  console.table(rows.map((r) => ({ kullanici: r.user, rol: r.role, yorum: r.reviews, '+XP': r.addXp, '+MP': r.addMp, 'XP sonra': r.xpAfter, 'MP sonra': r.mpAfter, 'yeni rozet': r.newBadges.join(', ') })));
  console.log(`TOPLAM: ${totals.users} kullanıcı, ${totals.reviews} değerlendirme, +${totals.xp} XP, +${totals.mp} MP`);

  if (!WRITE) { console.log('\nÖnizleme modu — hiçbir şey yazılmadı. Yazmak için: --write'); return; }

  // ── Yazma: kullanıcı başına atomik commit ──
  const now = new Date().toISOString();
  for (const r of rows) {
    const writes = [
      {
        update: { name: `${DB_PATH}/users/${r.uid}`, fields: { badges: { arrayValue: { values: r.badges.map((b) => ({ stringValue: b })) } } } },
        updateMask: { fieldPaths: ['badges'] },
        updateTransforms: [
          { fieldPath: 'xpTotal', increment: { integerValue: String(r.addXp) } },
          { fieldPath: 'mp', increment: { integerValue: String(r.addMp) } },
          { fieldPath: 'approvedReviewCount', increment: { integerValue: String(r.reviews) } },
        ],
        currentDocument: { exists: true },
      },
      {
        update: { name: `${DB_PATH}/publicProfiles/${r.uid}`, fields: { uid: { stringValue: r.uid }, badges: { arrayValue: { values: r.badges.map((b) => ({ stringValue: b })) } } } },
        updateMask: { fieldPaths: ['uid', 'badges'] },
        updateTransforms: [{ fieldPath: 'xpTotal', increment: { integerValue: String(r.addXp) } }],
      },
      ...r.reviewItems.map((it) => ({
        update: {
          name: `${DB_PATH}/reviews/${it.id}`,
          fields: {
            rewarded: { booleanValue: true },
            rewardType: { stringValue: it.kind },
            rewardedXp: { integerValue: String(it.xp) },
            rewardedMp: { integerValue: String(it.mp) },
            rewardedAt: { timestampValue: it.createdAt || now },
            rewardBackfill: { booleanValue: true },
          },
        },
        updateMask: { fieldPaths: ['rewarded', 'rewardType', 'rewardedXp', 'rewardedMp', 'rewardedAt', 'rewardBackfill'] },
        currentDocument: { exists: true },
      })),
      // Tekrar-ödül engeli: kullanıcı + muadil başına bir kayıt (içeriksiz)
      ...[...new Map(r.reviewItems.filter((it) => it.muadilId).map((it) => [it.muadilId, it])).values()].map((it) => ({
        update: {
          name: `${DB_PATH}/reviewRewardLedger/${r.uid}_${it.muadilId}`,
          fields: {
            userId: { stringValue: r.uid },
            muadilId: { stringValue: it.muadilId },
            firstRewardedAt: { timestampValue: it.createdAt || now },
            backfill: { booleanValue: true },
          },
        },
      })),
    ];
    await api(`${BASE}:commit`, { method: 'POST', body: JSON.stringify({ writes }) });
    console.log(`✓ ${r.user}: +${r.addXp} XP, +${r.addMp} MP, ${r.reviews} değerlendirme`);
  }
  // Leaderboard yeniden üretilsin
  await api(`${BASE}/catalogMeta/status?updateMask.fieldPaths=leaderboardDirty`, {
    method: 'PATCH', body: JSON.stringify({ fields: { leaderboardDirty: { booleanValue: true } } }),
  });
  console.log('✓ Tamamlandı, leaderboard yeniden üretilmek üzere işaretlendi.');
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
