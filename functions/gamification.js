// ════════════════════════════════════════════════════════════════════════════
//  KULLANICI ÇEKME PLANI — Oyunlaştırma / Ödül motoru
//  ----------------------------------------------------------------------------
//  İki para birimi:
//    • XP  → kalıcı prestij + sıralama (xpTotal hiç sıfırlanmaz, xpWeekly haftalık)
//    • MP  → harcanabilir cüzdan (her codeCostMp = 1 İndirim Kodu Hakkı)
//  Tüm ödüller SUNUCU tarafında ve transaction içinde verilir; istemci puanı
//  asla kendi yazamaz (bkz. firestore.rules → users/publicProfiles kısıtları).
//  Tüm tarih/reset işlemleri Europe/Istanbul'a göre yapılır.
//
//  Değerlendirme ödülü akışı:
//    • Değerlendirme türü: puan+yorum (full) · sadece puan (scoreOnly) · sadece yorum (textOnly)
//    • Ödül; moderasyon onayı VE gönderimden itibaren 5 dk'lık düzenleme süresi
//      dolduktan sonra, değerlendirmenin O ANKİ hâline göre verilir.
//    • Verilen tutar yorumun üzerine yazılır (rewardedXp/rewardedMp/rewardType/rewardedAt).
//  Silme akışı:
//    • Kullanıcı değerlendirmesini ANINDA siler (deleteMyReview). Ödüllüyse türün
//      o gün ALINAN XP/MP bakiyeden düşülür; bakiye (MP/XP) yetmiyorsa silme reddedilir.
//      Yorum veritabanından tamamen silinir (hard delete).
//    • Mod/admin doğrudan silerse aynı tutar düşülür, bakiye eksiye düşebilir.
//    • reviewRewardLedger/{uid_muadilId}: "bu kullanıcı bu muadil için ödül aldı" kaydı
//      (içerik yok). Yorum silinse de kalır → aynı muadile yeniden yazılan yorum
//      yayınlanır ama tekrar XP/MP kazandırmaz (sil-yeniden yaz istismarı kapalı).
// ════════════════════════════════════════════════════════════════════════════

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten, onDocumentDeleted } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
// Modüler import: emulator'da admin.firestore.FieldValue proxy'si çalışmıyor
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const crypto = require('crypto');
const zlib = require('zlib');

const REGION = 'us-central1';

// App Check yalnızca canlıda zorunlu; yerel emulator'da App Check token'ı üretilemez.
const ENFORCE_APP_CHECK = process.env.FUNCTIONS_EMULATOR !== 'true';

const { ECON_DEFAULTS, ECON_LIMITS, ECON_REF_PATH, MP_ENABLED_DEFAULT, getEcon, setEconCache, mpRate } = require('./economy');

// ── Değerlendirme türü ───────────────────────────────────────────────────────
const EDIT_WINDOW_MS = 5 * 60 * 1000;   // gönderimden sonra sahibin düzenleme süresi

const isScore = (v) => typeof v === 'number' && Number.isFinite(v);
function reviewKind(r) {
  const hasScores = isScore(r.similarity) && isScore(r.projection) && isScore(r.longevity);
  const hasText = typeof r.text === 'string' && r.text.trim().length > 0;
  if (hasScores && hasText) return 'full';
  if (hasScores) return 'scoreOnly';
  if (hasText) return 'textOnly';
  return null;
}
function valueOf(econ, kind) {
  if (!kind) return { xp: 0, mp: 0 };
  return { xp: econ[`${kind}Xp`] || 0, mp: mpRate(econ, `${kind}Mp`) };
}
// Düzenleme süresi doldu mu? (createdAt yoksa — eski/elle yazılmış belge — dolmuş sayılır)
function editWindowOver(r, now = Date.now()) {
  const created = r.createdAt?.toMillis?.();
  return !created || now - created >= EDIT_WINDOW_MS;
}

// ── Rozet tanımları (onaylı yorum sayısına göre) — 13 kilometre taşı ─────────
// NOT: id'ler src/lib/gamification.js → BADGE_GROUPS ile birebir aynı olmalı.
const REVIEW_BADGES = [
  { id: 'ilk-kesif',           min: 1 },
  { id: 'koku-meraklisi',      min: 5 },
  { id: 'muadil-ciragi',       min: 10 },
  { id: 'tester-avcisi',       min: 25 },
  { id: 'koku-dedektifi',      min: 50 },
  { id: 'blind-buy-kahramani', min: 75 },
  { id: 'muadil-uzmani',       min: 100 },
  { id: 'koku-kasifi',         min: 150 },
  { id: 'nota-ustasi',         min: 200 },
  { id: 'bronz-burun',         min: 250 },
  { id: 'gumus-burun',         min: 500 },
  { id: 'altin-burun',         min: 750 },
  { id: 'muadilci-efsanesi',   min: 1000 },
];
const REVIEW_BADGE_IDS = new Set(REVIEW_BADGES.map((b) => b.id));
function reviewBadgesFor(count) {
  return REVIEW_BADGES.filter((b) => count >= b.min).map((b) => b.id);
}
function mergeBadges(existing, toAdd) {
  return [...new Set([...(existing || []), ...toAdd])];
}
// Yorum sayısı düştüğünde: yorum rozetlerini yeni sayıya göre yeniden kur,
// yorumla ilgisi olmayan rozetler (ör. Haftanın Şampiyonu) aynen kalır.
function badgesForCount(existing, count) {
  const others = (existing || []).filter((id) => !REVIEW_BADGE_IDS.has(id));
  return [...others, ...reviewBadgesFor(count)];
}

// ── Europe/Istanbul tarih (YYYY-MM-DD) ───────────────────────────────────────
// İstemci saatine ASLA güvenilmez; "bugün" kavramı hep sunucuda İstanbul'a göre.
function istanbulDate(d = new Date()) {
  // en-CA → YYYY-MM-DD biçimi
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

// İçinde bulunulan haftanın başlangıcı (Pazartesi 00:00 İstanbul) — ms.
// Türkiye 2016'dan beri sabit UTC+3 (yaz saati yok).
const IST_OFFSET_MS = 3 * 60 * 60 * 1000;
function istanbulWeekStartMs(now = Date.now()) {
  const local = new Date(now + IST_OFFSET_MS);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - sinceMonday) - IST_OFFSET_MS;
}

// Günlük sayaç objesini bugüne göre tazeler (tembel reset): gün değiştiyse sıfırlar.
function freshDaily(daily, today) {
  if (!daily || daily.date !== today) {
    return { date: today, login: false, gamePlayed: false, commentMp: 0 };
  }
  return {
    date: today,
    login: !!daily.login,
    gamePlayed: !!daily.gamePlayed,
    commentMp: daily.commentMp || 0,
  };
}

// Yalnızca ADMIN liderlik tablosundan / şampiyonluktan hariç tutulur (moderatörler
// girer). XP/MP/rozet ise HERKESE (admin dahil) verilir: yetki alınıp verildiğinde
// kazanılan ilerleme kaybolmasın — üye→moderatör ya da moderatör→üye geçişlerinde
// birikim korunur.
const isLeaderboardExcluded = (role) => role === 'admin';

// XP/rozet alanlarını herkese açık publicProfiles'a yansıtır (leaderboard + profil
// bu taraftan okunur; users belgesi gizlidir). Admin SDK rules'ı baypas eder.
async function mirrorPublic(db, uid, fields) {
  try {
    await db.collection('publicProfiles').doc(uid).set(fields, { merge: true });
  } catch (e) {
    console.error(`publicProfiles yansıtılamadı (${uid}):`, e.message);
  }
}

// Leaderboard statik dosyasını "kirli" işaretler → cron yeniden üretir.
async function markLeaderboardDirty(db) {
  try {
    await db.doc('catalogMeta/status').set({
      leaderboardDirty: true,
      leaderboardMarkedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  } catch (e) {
    console.error('leaderboardDirty işaretlenemedi:', e.message);
  }
}

async function getRole(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists || snap.data().deleted) return null;
  return snap.data().role || 'user';
}

// ════════════════════════════════════════════════════════════════════════════
//  1) Günlük giriş ödülü — günde 1 kez (tembel günlük reset)
// ════════════════════════════════════════════════════════════════════════════
exports.claimDailyLogin = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const { auth } = request;
  if (!auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const uid = auth.uid;
  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);
  const today = istanbulDate();
  const econ = await getEcon(db);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) throw new HttpsError('failed-precondition', 'Kullanıcı profili bulunamadı.');
    const u = snap.data();
    if (u.deleted) throw new HttpsError('permission-denied', 'Hesabınız pasif durumda.');

    const daily = freshDaily(u.daily, today);
    if (daily.login) {
      return { alreadyClaimed: true, mp: u.mp || 0, xpTotal: u.xpTotal || 0, xpWeekly: u.xpWeekly || 0, badges: u.badges || [] };
    }
    daily.login = true;
    const loginMp  = mpRate(econ, 'loginMp');
    const xpTotal  = (u.xpTotal  || 0) + econ.loginXp;
    const xpWeekly = (u.xpWeekly || 0) + econ.loginXp;
    const mp       = (u.mp       || 0) + loginMp;
    tx.set(userRef, { xpTotal, xpWeekly, mp, daily }, { merge: true });
    return {
      alreadyClaimed: false,
      awardedXp: econ.loginXp, awardedMp: loginMp,
      xpTotal, xpWeekly, mp, badges: u.badges || [],
    };
  });

  if (!result.alreadyClaimed) {
    await mirrorPublic(db, uid, { uid, xpTotal: result.xpTotal, xpWeekly: result.xpWeekly, badges: result.badges || [] });
    await markLeaderboardDirty(db);
  }
  return result;
});

// ════════════════════════════════════════════════════════════════════════════
//  2) Değerlendirme ödülü — onaylı VE 5 dk düzenleme süresi dolmuş yorumlara
//  ----------------------------------------------------------------------------
//  İki giriş noktası:
//    • awardOnReviewApproved (trigger): onay, süre dolduktan sonra geldiyse hemen öder.
//    • awardMaturedReviewsCron: onay süre dolmadan geldiyse, süre dolunca öder.
//  `rewarded` bayrağı ile idempotent — aynı yorum iki kez ödül vermez.
// ════════════════════════════════════════════════════════════════════════════
// "Bu kullanıcı bu muadil için ödül aldı" kaydı — id = yorum id'si (uid_muadilId).
const LEDGER = 'reviewRewardLedger';
const tsMs = (t) => t?.toMillis?.() ?? 0;
// Yorumdan gerçekten XP ya da MP alınmış mı?
const gotReward = (r) => r.rewarded === true && ((r.rewardedXp || 0) > 0 || (r.rewardedMp || 0) > 0);

async function awardReview(db, reviewId, econ) {
  const reviewRef = db.collection('reviews').doc(reviewId);
  const ledgerRef = db.collection(LEDGER).doc(reviewId);
  const today = istanbulDate();

  return db.runTransaction(async (tx) => {
    // ── ÖNCE tüm okumalar (Firestore: reads-before-writes) ──
    const rSnap = await tx.get(reviewRef);
    if (!rSnap.exists) return null;
    const r = rSnap.data();
    // rewarded === false yalnızca yeni sistemle (submitReview) gönderilen yorumlarda vardır;
    // alanı hiç olmayan eski yorumları yalnızca scripts/backfill_rewards.mjs ödüllendirir.
    if (r.status !== 'approved' || r.rewarded !== false) return null;   // yarış: başka çağrı ödüllendirdi
    if (!editWindowOver(r)) return null;                                 // süre dolmadı → cron öder
    const ruid = r.userId;
    const userRef = (ruid && ruid !== 'deleted') ? db.collection('users').doc(ruid) : null;
    const [uSnap, ledgerSnap] = await Promise.all([userRef ? tx.get(userRef) : null, tx.get(ledgerRef)]);

    const kind = reviewKind(r);
    // Bu muadil için daha önce ödül alınmışsa (yorum silinip yeniden yazılmış) tekrar ödül yok
    const repeat = ledgerSnap.exists;
    const value = repeat ? { xp: 0, mp: 0 } : valueOf(econ, kind);
    const userOk = uSnap && uSnap.exists && !uSnap.data().deleted;

    // MP günlük tavanı (yalnızca yorumlardan gelen MP; giriş hariç)
    const u = userOk ? uSnap.data() : null;
    const daily = u ? freshDaily(u.daily, today) : null;
    let mpAward = 0;
    if (u && value.mp > 0 && daily.commentMp < econ.reviewDailyMpCap) {
      mpAward = Math.min(value.mp, econ.reviewDailyMpCap - daily.commentMp);
      daily.commentMp += mpAward;
    }
    const xpAward = u ? value.xp : 0;

    // ── SONRA yazmalar ──
    // Her durumda rewarded işaretle (idempotency) — kullanıcı gitmiş olsa bile.
    tx.update(reviewRef, {
      rewarded: true,
      rewardType: kind,
      rewardedXp: xpAward,
      rewardedMp: mpAward,
      rewardedAt: FieldValue.serverTimestamp(),
      ...(repeat ? { rewardRepeat: true } : {}),
    });
    if (!u) return null;
    if (!repeat && (xpAward > 0 || mpAward > 0)) {
      tx.set(ledgerRef, {
        userId: ruid,
        muadilId: r.muadilId || null,
        firstRewardedAt: FieldValue.serverTimestamp(),
      });
    }

    const approvedReviewCount = (u.approvedReviewCount || 0) + 1;
    const badges = mergeBadges(u.badges, reviewBadgesFor(approvedReviewCount));
    const xpTotal  = (u.xpTotal  || 0) + xpAward;
    const xpWeekly = (u.xpWeekly || 0) + xpAward;
    const mp       = (u.mp       || 0) + mpAward;

    tx.set(userRef, { xpTotal, xpWeekly, mp, approvedReviewCount, badges, daily }, { merge: true });
    return { uid: ruid, xpTotal, xpWeekly, badges };
  });
}

async function afterAward(db, result) {
  if (!result) return;
  await mirrorPublic(db, result.uid, {
    uid: result.uid, xpTotal: result.xpTotal, xpWeekly: result.xpWeekly, badges: result.badges,
  });
  await markLeaderboardDirty(db);
}

exports.awardOnReviewApproved = onDocumentWritten({ document: 'reviews/{id}', region: REGION }, async (event) => {
  const after = event.data?.after;
  if (!after || !after.exists) return;             // silinmiş
  const a = after.data();
  if (a.status !== 'approved' || a.rewarded !== false) return;   // eski yorum → backfill
  if (!editWindowOver(a)) return;                  // süre dolunca cron öder
  const db = admin.firestore();
  const econ = await getEcon(db);
  await afterAward(db, await awardReview(db, event.params.id, econ));
});

// Her 2 dakikada: onaylı + ödülsüz + süresi dolmuş yorumları öde.
// Sorgu iki eşitlik filtresi → tek alan index'leri yeter (composite gerekmez).
exports.awardMaturedReviewsCron = onSchedule(
  { schedule: 'every 2 minutes', region: REGION, timeZone: 'Europe/Istanbul' },
  async () => {
    const db = admin.firestore();
    const snap = await db.collection('reviews')
      .where('status', '==', 'approved')
      .where('rewarded', '==', false)
      .limit(200)
      .get();
    const due = snap.docs.filter((d) => editWindowOver(d.data()));
    if (!due.length) return;
    const econ = await getEcon(db);
    for (const d of due) {
      try {
        await afterAward(db, await awardReview(db, d.id, econ));
      } catch (e) {
        console.error(`Ödül verilemedi (${d.id}):`, e.message);
      }
    }
    console.log(`✓ ${due.length} değerlendirme ödüllendirildi.`);
  },
);

// ════════════════════════════════════════════════════════════════════════════
//  2b) Değerlendirme silme — sahibi anında siler; mod/admin doğrudan siler
// ════════════════════════════════════════════════════════════════════════════

// Silinirse kullanıcıdan düşülecek tutar: o yorumdan O GÜN ALINAN XP / MP (rewardedXp /
// rewardedMp) — ekonomi değerleri sonradan değişse de aldığı kadar düşülür. Günlük tavan
// yüzünden 0 MP aldıysa MP düşülmez; tekrar yazılmış — ödülsüz — yorumda hiçbir şey düşülmez.
// Haftalık XP: ödül bu hafta verildiyse haftalık sıralamadan da düşülür.
function deletionCost(r, u, now = Date.now()) {
  if (r.rewarded !== true) return { xp: 0, mp: 0, weeklyXp: 0, kind: null };
  const kind = r.rewardType || reviewKind(r);
  const xp = Math.max(0, r.rewardedXp || 0);
  const mp = Math.max(0, r.rewardedMp || 0);
  const weeklyXp = tsMs(r.rewardedAt) >= istanbulWeekStartMs(now) ? Math.min(xp, Math.max(0, u?.xpWeekly || 0)) : 0;
  return { xp, mp, weeklyXp, kind };
}
function deletionEffects(r, u) {
  const cost = deletionCost(r, u);
  const count = u?.approvedReviewCount || 0;
  const newCount = r.rewarded === true ? Math.max(0, count - 1) : count;
  const newBadges = badgesForCount(u?.badges, newCount);
  const badgesLost = (u?.badges || []).filter((id) => !newBadges.includes(id));
  return { ...cost, newCount, newBadges, badgesLost };
}

// submitReview'in muadile eklediği istatistiği geri alır (yorum sayısı + puan ortalamaları).
// Puanlar gönderimde (onaydan bağımsız) eklendiği için her silmede geri alınır.
function muadilStatsAfterDelete(m, r) {
  const reviewCount = Math.max(0, (m.reviewCount ?? 1) - 1);
  const patch = { reviewCount };
  const scored = isScore(r.similarity) && isScore(r.projection) && isScore(r.longevity);
  if (scored) {
    const rn = m.ratedCount ?? m.reviewCount ?? 0;
    if (rn <= 1) {
      Object.assign(patch, { ratedCount: 0, avgSimilarity: 0, avgProjection: 0, avgLongevity: 0 });
    } else {
      const back = (avg, v) => Math.max(0, ((avg ?? 0) * rn - v) / (rn - 1));
      Object.assign(patch, {
        ratedCount: rn - 1,
        avgSimilarity: back(m.avgSimilarity, r.similarity),
        avgProjection: back(m.avgProjection, r.projection),
        avgLongevity:  back(m.avgLongevity,  r.longevity),
      });
    }
  }
  return patch;
}

// Yorum görselleri (Storage) — yalnızca kullanıcının kendi reviews/{uid}/ klasöründekiler
async function deleteReviewImages(uid, r) {
  const prefix = `reviews/${uid}/`;
  for (const url of [r.originalImage, r.muadilImage]) {
    if (typeof url !== 'string') continue;
    const m = url.match(/\/o\/([^?]+)/);
    const path = m ? decodeURIComponent(m[1]) : null;
    if (!path || !path.startsWith(prefix)) continue;
    try { await admin.storage().bucket().file(path).delete({ ignoreNotFound: true }); }
    catch (e) { console.error(`Yorum görseli silinemedi (${path}):`, e.message); }
  }
}

async function loadOwnedReview(db, uid, reviewId) {
  const id = String(reviewId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'Geçersiz değerlendirme.');
  const snap = await db.collection('reviews').doc(id).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Değerlendirme bulunamadı.');
  const r = snap.data();
  if (r.userId !== uid) throw new HttpsError('permission-denied', 'Bu değerlendirme sana ait değil.');
  return { id, r };
}

// Silme öncesi önizleme: ne kadar düşülecek, hangi rozetler gidecek, bakiye yetiyor mu?
exports.previewReviewDeletion = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const uid = request.auth.uid;
  const db = admin.firestore();
  const { id, r } = await loadOwnedReview(db, uid, request.data?.reviewId);
  const [uSnap, ledgerSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection(LEDGER).doc(id).get(),
  ]);
  const u = uSnap.exists ? uSnap.data() : {};
  const fx = deletionEffects(r, u);
  return {
    reviewId: id,
    status: r.status,
    rewarded: r.rewarded === true,
    // Bu muadil için ödül alındı mı (şimdi ya da daha önce) → yeniden yazılan yorum ödül kazandırmaz
    noRewardOnRewrite: ledgerSnap.exists || gotReward(r),
    xp: fx.xp, mp: fx.mp, weeklyXp: fx.weeklyXp, kind: fx.kind,
    countDrops: r.rewarded === true,
    badgesLost: fx.badgesLost,
    balance: { xp: u.xpTotal || 0, mp: u.mp || 0 },
    canAfford: (u.xpTotal || 0) >= fx.xp && (u.mp || 0) >= fx.mp,
  };
});

// Sahibi değerlendirmesini ANINDA siler. Tek transaction: bakiye kontrolü + düşme +
// yorumu silme + muadil istatistiği + ödül kaydı — arada bakiye harcanamaz.
exports.deleteMyReview = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const uid = request.auth.uid;
  const db = admin.firestore();
  const reviewId = String(request.data?.reviewId || '').trim();
  if (!reviewId) throw new HttpsError('invalid-argument', 'Geçersiz değerlendirme.');
  const reviewRef = db.collection('reviews').doc(reviewId);
  const userRef = db.collection('users').doc(uid);
  const ledgerRef = db.collection(LEDGER).doc(reviewId);

  const out = await db.runTransaction(async (tx) => {
    // ── okumalar ──
    const rSnap = await tx.get(reviewRef);
    if (!rSnap.exists) throw new HttpsError('not-found', 'Değerlendirme bulunamadı.');
    const r = rSnap.data();
    if (r.userId !== uid) throw new HttpsError('permission-denied', 'Bu değerlendirme sana ait değil.');
    const muadilId = r.muadilId || (r.muadilPerfumeId != null ? String(r.muadilPerfumeId) : null);
    const muadilRef = muadilId ? db.collection('muadils').doc(muadilId) : null;
    const [uSnap, mSnap] = await Promise.all([tx.get(userRef), muadilRef ? tx.get(muadilRef) : null]);
    if (!uSnap.exists || uSnap.data().deleted) throw new HttpsError('failed-precondition', 'Hesabın pasif durumda.');
    const u = uSnap.data();
    const fx = deletionEffects(r, u);
    if ((u.mp || 0) < fx.mp || (u.xpTotal || 0) < fx.xp) {
      throw new HttpsError('failed-precondition',
        `Bu değerlendirmeyi silmek için bakiyende en az ${fx.mp} MP ve ${fx.xp} XP olmalı.`);
    }

    // ── yazmalar ──
    tx.delete(reviewRef);
    const muadilPatch = mSnap && mSnap.exists ? muadilStatsAfterDelete(mSnap.data(), r) : null;
    if (muadilPatch) tx.update(muadilRef, muadilPatch);
    // Ödül kaydı: ödül alınmışsa kalıcı olarak işaretle (eski/backfill yorumlarda kayıt
    // yoksa burada oluşur) + onReviewDeleted'ın aynı tutarı ikinci kez düşmemesi için not.
    if (gotReward(r)) {
      tx.set(ledgerRef, {
        userId: uid,
        muadilId,
        deductedFor: tsMs(r.rewardedAt),
        deletedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    if (r.rewarded !== true) return { changed: false, muadilId, muadilPatch };

    const xpTotal  = (u.xpTotal  || 0) - fx.xp;
    const xpWeekly = Math.max(0, (u.xpWeekly || 0) - fx.weeklyXp);
    const mp       = (u.mp       || 0) - fx.mp;
    tx.set(userRef, { xpTotal, xpWeekly, mp, approvedReviewCount: fx.newCount, badges: fx.newBadges }, { merge: true });
    return { changed: true, muadilId, muadilPatch, xpTotal, xpWeekly, mp, badges: fx.newBadges, xp: fx.xp, mpCost: fx.mp };
  });

  // Herkese açık profil (görselleri onReviewDeleted tetikleyicisi temizler)
  if (out.changed) {
    await mirrorPublic(db, uid, { uid, xpTotal: out.xpTotal, xpWeekly: out.xpWeekly, badges: out.badges });
    await markLeaderboardDirty(db);
  }
  return {
    ok: true,
    muadilId: out.muadilId,
    muadilStats: out.muadilPatch,
    deducted: out.changed ? { xp: out.xp, mp: out.mpCost } : { xp: 0, mp: 0 },
  };
});

// Sahip dışı silme (mod/admin doğrudan siler): ödüllü yorumsa o gün alınan tutar düşülür,
// bakiye eksiye düşebilir. deleteMyReview zaten düştüyse (ledger.deductedFor) atlanır;
// aynı kontrol tetikleyicinin iki kez çalışmasına karşı da korur.
exports.onReviewDeleted = onDocumentDeleted({ document: 'reviews/{id}', region: REGION }, async (event) => {
  const r = event.data?.data();
  if (!r) return;
  const uid = r.userId;
  const db = admin.firestore();
  // Yorum görselleri her silmede temizlenir (sahip, mod ya da admin)
  if (uid && uid !== 'deleted') await deleteReviewImages(uid, r);
  if (r.rewarded !== true || !uid || uid === 'deleted') return;

  const reviewId = event.params.id;
  const ledgerRef = db.collection(LEDGER).doc(reviewId);
  const userRef = db.collection('users').doc(uid);
  const rewardedMs = tsMs(r.rewardedAt);

  const out = await db.runTransaction(async (tx) => {
    const [ledgerSnap, uSnap] = await Promise.all([tx.get(ledgerRef), tx.get(userRef)]);
    if (ledgerSnap.exists && ledgerSnap.data().deductedFor === rewardedMs) return null; // zaten düşüldü
    if (!uSnap.exists || uSnap.data().deleted) return null; // hesap silme kaskadı
    const u = uSnap.data();
    const fx = deletionEffects(r, u);
    if (gotReward(r)) {
      tx.set(ledgerRef, {
        userId: uid,
        muadilId: r.muadilId || null,
        deductedFor: rewardedMs,
        deletedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    const patch = {
      approvedReviewCount: fx.newCount,
      badges: fx.newBadges,
      xpTotal: (u.xpTotal || 0) - fx.xp,
      xpWeekly: Math.max(0, (u.xpWeekly || 0) - fx.weeklyXp),
      mp: (u.mp || 0) - fx.mp,
    };
    tx.set(userRef, patch, { merge: true });
    return { uid, xpTotal: patch.xpTotal, xpWeekly: patch.xpWeekly, badges: fx.newBadges };
  });

  if (out) {
    await mirrorPublic(db, out.uid, { uid: out.uid, xpTotal: out.xpTotal, xpWeekly: out.xpWeekly, badges: out.badges });
    await markLeaderboardDirty(db);
  }
});

// ════════════════════════════════════════════════════════════════════════════
//  2c) Ekonomi ayarları — yalnızca admin, her değişiklikte Google Authenticator
//      (TOTP, RFC 6238) kodu sunucuda doğrulanır. Sır adminTotp/{uid} belgesinde
//      durur; rules bu koleksiyona hiçbir client erişimine izin vermez.
// ════════════════════════════════════════════════════════════════════════════
const TOTP_COLL = 'adminTotp';
const TOTP_STEP_S = 30;
const TOTP_MAX_FAILS = 5;
const TOTP_LOCK_MS = 15 * 60 * 1000;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = ((val << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  let bits = 0, val = 0;
  const out = [];
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    val = ((val << 5) | idx) & 0xffff;
    bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(key, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
// ±1 adım (±30 sn) tolerans. lastStep: aynı kodun tekrar kullanılmasını engeller.
function matchTotp(secret, code, lastStep = -1) {
  if (!/^\d{6}$/.test(code)) return null;
  const key = base32Decode(secret);
  const step = Math.floor(Date.now() / 1000 / TOTP_STEP_S);
  for (const s of [step - 1, step, step + 1]) {
    if (s <= lastStep) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(code))) return s;
  }
  return null;
}

async function requireAdmin(db, auth) {
  if (!auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const role = await getRole(db, auth.uid);
  if (role !== 'admin') throw new HttpsError('permission-denied', 'Bu işlem yalnızca admin içindir.');
}

// Kod doğrulama (deneme sınırı + tekrar kullanım engeli). Başarılıysa adımı kaydeder.
async function consumeTotp(db, uid, code, { requireEnabled = true } = {}) {
  const ref = db.collection(TOTP_COLL).doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !snap.data().secret) throw new HttpsError('failed-precondition', 'Authenticator kurulumu yapılmamış.');
    const t = snap.data();
    if (requireEnabled && !t.enabled) throw new HttpsError('failed-precondition', 'Authenticator kurulumu tamamlanmamış.');
    const now = Date.now();
    if (t.lockedUntil && t.lockedUntil > now) {
      const mins = Math.ceil((t.lockedUntil - now) / 60000);
      throw new HttpsError('resource-exhausted', `Çok fazla hatalı deneme. ${mins} dakika sonra tekrar dene.`);
    }
    const step = matchTotp(t.secret, String(code || '').trim(), t.lastStep ?? -1);
    if (step === null) {
      const fails = (t.fails || 0) + 1;
      tx.set(ref, fails >= TOTP_MAX_FAILS ? { fails: 0, lockedUntil: now + TOTP_LOCK_MS } : { fails }, { merge: true });
      return false;
    }
    tx.set(ref, { lastStep: step, fails: 0, lockedUntil: null, enabled: true }, { merge: true });
    return true;
  });
}

// Admin Ekonomi sekmesi açılışı: kurulum durumu + güncel değerler
exports.economyAdminState = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const [tSnap, cSnap] = await Promise.all([
    db.collection(TOTP_COLL).doc(request.auth.uid).get(),
    db.doc(ECON_REF_PATH).get(),
  ]);
  const econ = await getEcon(db, { fresh: true });
  const c = cSnap.exists ? cSnap.data() : {};
  return {
    totpEnabled: tSnap.exists && tSnap.data().enabled === true,
    values: econ,
    defaults: { ...ECON_DEFAULTS, mpEnabled: MP_ENABLED_DEFAULT },
    limits: ECON_LIMITS,
    updatedAt: c.updatedAt?.toMillis?.() ?? null,
    updatedByName: c.updatedByName || null,
  };
});

// Kurulum 1: yeni sır üret (yalnızca henüz etkin değilse — etkin kurulum ezilemez)
exports.economyTotpBeginSetup = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const ref = db.collection(TOTP_COLL).doc(request.auth.uid);
  const snap = await ref.get();
  if (snap.exists && snap.data().enabled) throw new HttpsError('already-exists', 'Authenticator zaten kurulu.');
  const secret = base32Encode(crypto.randomBytes(20));
  await ref.set({ secret, enabled: false, fails: 0, lastStep: -1, createdAt: FieldValue.serverTimestamp() });
  // Girişteki MFA kaydından ayırt edilsin diye ayrı ad: "Muadilci Ekonomi"
  const issuer = encodeURIComponent('Muadilci Ekonomi');
  const label = `${issuer}:${encodeURIComponent(request.auth.token?.email || request.auth.uid)}`;
  const otpauth = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
  return { secret, otpauth };
});

// Kurulum 2: uygulamadaki ilk kodla doğrula → etkinleştir
exports.economyTotpConfirmSetup = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const ok = await consumeTotp(db, request.auth.uid, request.data?.code, { requireEnabled: false });
  if (!ok) throw new HttpsError('invalid-argument', 'Kod hatalı. Uygulamadaki güncel kodu gir.');
  return { ok: true };
});

// Değerleri kaydet — her kayıtta geçerli Authenticator kodu şart
exports.updateEconomyConfig = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const input = request.data?.values || {};
  const values = {};
  for (const k of Object.keys(ECON_DEFAULTS)) {
    const n = Number(input[k]);
    const [min, max] = ECON_LIMITS[k];
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new HttpsError('invalid-argument', `Geçersiz değer: ${k} (${min}–${max} arası tam sayı olmalı).`);
    }
    values[k] = n;
  }
  // MP sistemi anahtarı: gönderilmezse mevcut durum korunur
  const before = await getEcon(db, { fresh: true });
  values.mpEnabled = typeof input.mpEnabled === 'boolean' ? input.mpEnabled : before.mpEnabled;

  const ok = await consumeTotp(db, request.auth.uid, request.data?.code);
  if (!ok) throw new HttpsError('invalid-argument', 'Authenticator kodu hatalı.');

  const uSnap = await db.collection('users').doc(request.auth.uid).get();
  const u = uSnap.data() || {};
  const updatedByName = u.username ? `@${u.username}` : (u.name || 'admin');
  await db.doc(ECON_REF_PATH).set({
    ...values,
    updatedBy: request.auth.uid,
    updatedByName,
    updatedAt: FieldValue.serverTimestamp(),
  });
  await db.collection('economyConfigLog').add({
    before, after: values,
    by: request.auth.uid, byName: updatedByName,
    at: FieldValue.serverTimestamp(),
  });
  setEconCache(values);
  return { ok: true, values };
});

// ════════════════════════════════════════════════════════════════════════════
//  3) Haftalık liderlik sıfırlaması — Pazartesi 00:00 (İstanbul)
//     Alt sınırı (weeklyMinXp) geçenlerden ilk 3'ü arşivle → XP ödülü (yalnız
//     toplam XP) + 1.'ye şampiyon rozeti → tüm xpWeekly=0
// ════════════════════════════════════════════════════════════════════════════
exports.weeklyLeaderboardReset = onSchedule(
  { schedule: '0 0 * * 1', timeZone: 'Europe/Istanbul', region: REGION },
  async () => {
    const db = admin.firestore();
    const weekId = istanbulDate();   // sıfırlamanın yapıldığı pazartesi
    const econ = await getEcon(db, { fresh: true });

    // Haftalık XP > 0 olan herkesi bir kez çek (hem şampiyon seçimi hem reset için).
    const allSnap = await db.collection('users').where('xpWeekly', '>', 0).get();

    // ── İlk 3'ü seç — ADMIN sıralamaya/şampiyonluğa GİRMEZ (mod girer); alt sınırı
    //    geçmeyen sıralamaya girmez. Sıralama leaderboard JSON'uyla aynı (eşitlikte ada göre). ──
    const byTr = (a, b) => (a.data().name || '').localeCompare(b.data().name || '', 'tr');
    const ranked = allSnap.docs
      .filter((d) => !d.data().deleted && !isLeaderboardExcluded(d.data().role) && (d.data().xpWeekly || 0) >= econ.weeklyMinXp)
      .sort((a, b) => (b.data().xpWeekly || 0) - (a.data().xpWeekly || 0) || byTr(a, b));
    const top3 = ranked.slice(0, 3);
    const rewardFor = [econ.weeklyTop1Xp, econ.weeklyTop2Xp, econ.weeklyTop3Xp];

    // Zamanlayıcı yeniden denerse aynı hafta iki kez ödül verilmesin: arşiv belgesi
    // create() ile yazılır; zaten varsa ödül/rozet adımı atlanır (sıfırlama yine yapılır).
    let firstRun = true;
    if (top3.length) {
      const champions = top3.map((d, i) => {
        const u = d.data();
        return {
          rank: i + 1, uid: d.id,
          username: u.username || null, name: u.name || 'Kullanıcı',
          photoURL: u.photoURL || null, xpWeekly: u.xpWeekly || 0,
          rewardXp: rewardFor[i] || 0,
        };
      });
      try {
        await db.collection('leaderboardChampions').doc(weekId).create({
          weekId, champions, minXp: econ.weeklyMinXp, createdAt: FieldValue.serverTimestamp(),
        });
      } catch (e) {
        if (e.code === 6 /* ALREADY_EXISTS */) firstRun = false;
        else throw e;
      }
    }

    if (firstRun) {
      for (let i = 0; i < top3.length; i++) {
        const ref = top3[i].ref;
        const xp = rewardFor[i] || 0;
        const out = await db.runTransaction(async (tx) => {
          const s = await tx.get(ref);
          const u = s.data() || {};
          const patch = { lastWeeklyReward: { weekId, rank: i + 1, xp } };
          let badges = u.badges || [];
          if (xp > 0) patch.xpTotal = (u.xpTotal || 0) + xp;
          if (i === 0) {
            // 1.'ye kalıcı şampiyon rozeti + sayaç
            badges = mergeBadges(badges, ['weekly-champion']);
            patch.badges = badges;
            patch.weeklyChampionCount = (u.weeklyChampionCount || 0) + 1;
          }
          tx.set(ref, patch, { merge: true });
          return { xpTotal: patch.xpTotal ?? (u.xpTotal || 0), badges, weeklyChampionCount: patch.weeklyChampionCount };
        });
        await mirrorPublic(db, ref.id, {
          uid: ref.id, xpTotal: out.xpTotal, badges: out.badges,
          ...(out.weeklyChampionCount ? { weeklyChampionCount: out.weeklyChampionCount } : {}),
        });
      }
    }

    // ── Tüm xpWeekly'i sıfırla (admin dahil; admin biriktirir ama sıralamada görünmez) ──
    const docs = allSnap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      const pubBatch = db.batch();
      docs.slice(i, i + 400).forEach((d) => {
        batch.set(d.ref, { xpWeekly: 0 }, { merge: true });
        pubBatch.set(db.collection('publicProfiles').doc(d.id), { xpWeekly: 0 }, { merge: true });
      });
      await batch.commit();
      await pubBatch.commit();
    }

    await markLeaderboardDirty(db);
    console.log(`✓ Haftalık liderlik sıfırlandı (${weekId}): ${docs.length} kullanıcı, ${top3.length} ödüllü${firstRun ? '' : ' (ödüller zaten verilmişti, atlandı)'}.`);
  },
);

// ════════════════════════════════════════════════════════════════════════════
//  4) Leaderboard statik JSON — publicProfiles/users'tan üretilip CDN'den servis
//     edilir; ziyaretçi başına Firestore okuması YOK (katalog deseninin aynısı).
// ════════════════════════════════════════════════════════════════════════════
const LEADERBOARD_PATH = 'catalog/leaderboard.json';
const LB_TOP_N = 100;

async function rebuildLeaderboard() {
  const db = admin.firestore();
  const econ = await getEcon(db, { fresh: true });
  const snap = await db.collection('users').where('xpTotal', '>', 0).get();
  const rows = snap.docs
    .map((d) => ({ ...d.data(), uid: d.id }))
    .filter((u) => !u.deleted && !isLeaderboardExcluded(u.role))
    .map((u) => ({
      uid: u.uid,
      username: u.username || null,
      name: u.name || 'Kullanıcı',
      photoURL: u.photoURL || null,
      xpTotal: u.xpTotal || 0,
      xpWeekly: u.xpWeekly || 0,
      badges: u.badges || [],
      weeklyChampionCount: u.weeklyChampionCount || 0,
    }));

  const byTr = (a, b) => (a.name || '').localeCompare(b.name || '', 'tr');
  const allTime = [...rows]
    .sort((a, b) => b.xpTotal - a.xpTotal || byTr(a, b))
    .slice(0, LB_TOP_N);
  const weekly = rows.filter((r) => r.xpWeekly > 0 && r.xpWeekly >= econ.weeklyMinXp)
    .sort((a, b) => b.xpWeekly - a.xpWeekly || byTr(a, b))
    .slice(0, LB_TOP_N);

  const json = JSON.stringify({ generatedAt: Date.now(), weeklyMinXp: econ.weeklyMinXp, allTime, weekly });
  await admin.storage().bucket().file(LEADERBOARD_PATH).save(zlib.gzipSync(Buffer.from(json)), {
    resumable: false,
    metadata: {
      contentType: 'application/json',
      contentEncoding: 'gzip',
      cacheControl: 'public, max-age=120',
    },
  });
  console.log(`✓ Leaderboard üretildi: ${allTime.length} tüm-zamanlar, ${weekly.length} haftalık.`);
}

// 5 dakikada bir: leaderboard kirliyse (veya dosya yoksa) yeniden üret.
exports.rebuildLeaderboardCron = onSchedule(
  { schedule: 'every 5 minutes', region: REGION, timeZone: 'Europe/Istanbul' },
  async () => {
    const db = admin.firestore();
    const metaRef = db.doc('catalogMeta/status');
    const meta = await metaRef.get();
    let needsBuild = !meta.exists || meta.data().leaderboardDirty === true;
    if (!needsBuild) {
      const [exists] = await admin.storage().bucket().file(LEADERBOARD_PATH).exists();
      needsBuild = !exists;
    }
    if (!needsBuild) return;

    const markedBefore = meta.exists ? (meta.data().leaderboardMarkedAt?.toMillis?.() ?? 0) : 0;
    await rebuildLeaderboard();
    await db.runTransaction(async (tx) => {
      const cur = await tx.get(metaRef);
      const markedNow = cur.exists ? (cur.data().leaderboardMarkedAt?.toMillis?.() ?? 0) : 0;
      tx.set(metaRef, { leaderboardDirty: markedNow > markedBefore }, { merge: true });
    });
  },
);

// Leaderboard servisi — Hosting CDN arkasından (bkz. firebase.json rewrite
// /data/leaderboard.json). Katalog servisiyle aynı: 60 sn bellek-içi cache +
// gzip pass-through + edge cache.
const _lbMem = { buf: null, ts: 0 };
const LB_MEM_TTL_MS = 60 * 1000;

exports.leaderboard = onRequest(
  { region: REGION, maxInstances: 5, concurrency: 40 },
  async (req, res) => {
    try {
      if (!_lbMem.buf || Date.now() - _lbMem.ts > LB_MEM_TTL_MS) {
        const [buf] = await admin.storage().bucket().file(LEADERBOARD_PATH).download({ decompress: false });
        _lbMem.buf = buf; _lbMem.ts = Date.now();
      }
      res.set('Content-Type', 'application/json; charset=utf-8');
      res.set('Content-Encoding', 'gzip');
      res.set('Vary', 'Accept-Encoding');
      res.set('Cache-Control', 'public, max-age=120, s-maxage=300');
      res.status(200).end(_lbMem.buf);
    } catch (e) {
      console.error('✗ Leaderboard servis hatası:', e.message);
      res.status(503).json({ error: 'leaderboard unavailable' });
    }
  },
);

// ════════════════════════════════════════════════════════════════════════════
//  4) Admin › Kullanıcılar: elle MP/XP düzenleme + hediye kupon
//     İkisi de her çağrıda geçerli Authenticator (TOTP) kodu ister.
// ════════════════════════════════════════════════════════════════════════════
const ADJUST_MAX = 100000;
const adminDisplayName = (u) => (u?.username ? `@${u.username}` : (u?.name || 'admin'));

// Elle MP/XP: artı ya da eksi. Bakiye 0'ın altına inemez (reddedilir).
// XP yalnızca xpTotal'a işlenir — haftalık yarış (xpWeekly) etkilenmez.
exports.adminAdjustBalance = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const userId = String(request.data?.userId || '').trim();
  const mpDelta = Number(request.data?.mpDelta || 0);
  const xpDelta = Number(request.data?.xpDelta || 0);
  const reason = String(request.data?.reason || '').trim();
  if (!userId) throw new HttpsError('invalid-argument', 'Kullanıcı seçilmedi.');
  for (const [n, label] of [[mpDelta, 'MP'], [xpDelta, 'XP']]) {
    if (!Number.isInteger(n) || Math.abs(n) > ADJUST_MAX) {
      throw new HttpsError('invalid-argument', `${label} değişimi -${ADJUST_MAX} ile ${ADJUST_MAX} arası tam sayı olmalı.`);
    }
  }
  if (!mpDelta && !xpDelta) throw new HttpsError('invalid-argument', 'MP ya da XP için bir değişim gir.');
  if (reason.length < 3 || reason.length > 200) throw new HttpsError('invalid-argument', 'Gerekçe 3–200 karakter olmalı.');
  if (!(await consumeTotp(db, request.auth.uid, request.data?.totpCode))) {
    throw new HttpsError('invalid-argument', 'Authenticator kodu hatalı.');
  }

  const userRef = db.collection('users').doc(userId);
  const adminSnap = await db.collection('users').doc(request.auth.uid).get();
  const byName = adminDisplayName(adminSnap.data());
  const out = await db.runTransaction(async (tx) => {
    const uSnap = await tx.get(userRef);
    if (!uSnap.exists || uSnap.data().deleted) throw new HttpsError('not-found', 'Kullanıcı bulunamadı.');
    const u = uSnap.data();
    const before = { mp: u.mp || 0, xpTotal: u.xpTotal || 0 };
    const after = { mp: before.mp + mpDelta, xpTotal: before.xpTotal + xpDelta };
    if (after.mp < 0) throw new HttpsError('failed-precondition', `Bakiye eksiye düşemez: kullanıcının ${before.mp} MP'si var.`);
    if (after.xpTotal < 0) throw new HttpsError('failed-precondition', `XP eksiye düşemez: kullanıcının ${before.xpTotal} XP'si var.`);
    tx.update(userRef, after);
    tx.set(db.collection('balanceAdjustments').doc(), {
      userId, mpDelta, xpDelta, reason, before, after,
      by: request.auth.uid, byName, at: FieldValue.serverTimestamp(),
    });
    return { ...after, xpWeekly: u.xpWeekly || 0, badges: u.badges || [] };
  });

  if (xpDelta) {
    await mirrorPublic(db, userId, { uid: userId, xpTotal: out.xpTotal });
    await markLeaderboardDirty(db);
  }
  const parts = [];
  if (mpDelta) parts.push(`${mpDelta > 0 ? '+' : ''}${mpDelta} MP`);
  if (xpDelta) parts.push(`${xpDelta > 0 ? '+' : ''}${xpDelta} XP`);
  try {
    await db.collection('notifications').add({
      type: 'balance_adjusted', forStaff: false, userId,
      text: `Hesabında yönetici düzenlemesi yapıldı: ${parts.join(', ')}.`,
      url: '/profil', read: false, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error('Bakiye bildirimi yazılamadı:', e.message);
  }
  return { mp: out.mp, xpTotal: out.xpTotal };
});

// Hediye kupon: admin kodu kendisi yazar; kimsenin MP'si düşmez, firma havuzuna dokunmaz.
// Firma = muadil markası (ad/logo/site markadan). Kullanıcının Kuponlarım'ına gift:true ile düşer.
function giftExpiry(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null;
  const t = new Date(`${d}T23:59:59+03:00`);
  return Number.isNaN(t.getTime()) ? null : Timestamp.fromDate(t);
}
exports.adminGiftCoupon = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const userId = String(request.data?.userId || '').trim();
  const brandId = String(request.data?.brandId || '').trim();
  const code = String(request.data?.couponCode || '').trim();
  const description = String(request.data?.description || '').trim();
  const expiresAt = giftExpiry(String(request.data?.expiresOn || ''));
  if (!userId) throw new HttpsError('invalid-argument', 'Kullanıcı seçilmedi.');
  if (!brandId) throw new HttpsError('invalid-argument', 'Firma seçilmedi.');
  if (code.length < 3 || code.length > 64) throw new HttpsError('invalid-argument', 'Kupon kodu 3–64 karakter olmalı.');
  if (description.length < 3 || description.length > 120) throw new HttpsError('invalid-argument', 'Açıklama 3–120 karakter olmalı.');
  if (!expiresAt) throw new HttpsError('invalid-argument', 'Son kullanma tarihi seçilmedi.');
  if (expiresAt.toMillis() < Date.now()) throw new HttpsError('invalid-argument', 'Son kullanma tarihi geçmiş olamaz.');

  const [uSnap, bSnap, adminSnap] = await Promise.all([
    db.collection('users').doc(userId).get(),
    db.collection('brands').doc(brandId).get(),
    db.collection('users').doc(request.auth.uid).get(),
  ]);
  if (!uSnap.exists || uSnap.data().deleted) throw new HttpsError('not-found', 'Kullanıcı bulunamadı.');
  if (!bSnap.exists) throw new HttpsError('not-found', 'Marka bulunamadı.');
  if (!(await consumeTotp(db, request.auth.uid, request.data?.totpCode))) {
    throw new HttpsError('invalid-argument', 'Authenticator kodu hatalı.');
  }
  const b = bSnap.data();
  const site = String(b.website || '').trim();
  const websiteUrl = !site || site === 'website yok' ? '' : (/^https?:\/\//i.test(site) ? site : `https://${site}`);
  const claimRef = db.collection('couponClaims').doc();
  await claimRef.set({
    userId,
    gift: true,
    partnerId: brandId,
    partnerName: b.name || '',
    partnerLogo: b.logoImage || null,
    discountText: description,
    howToUse: '',
    websiteUrl,
    code,
    costMp: 0,
    expiresAt,
    status: 'active',
    giftedBy: request.auth.uid,
    giftedByName: adminDisplayName(adminSnap.data()),
    createdAt: FieldValue.serverTimestamp(),
  });
  try {
    await db.collection('notifications').add({
      type: 'coupon_gift', forStaff: false, userId,
      text: `Sana hediye kupon tanımlandı: ${b.name || 'Kupon'} — ${description}`,
      url: '/profil?tab=coupons', read: false, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error('Hediye kupon bildirimi yazılamadı:', e.message);
  }
  return { claimId: claimRef.id };
});
