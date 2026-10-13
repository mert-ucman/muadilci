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
//    • Kullanıcı ödüllü değerlendirmesini doğrudan silemez → silme talebi gönderir.
//      Talep anında türün BUGÜNKÜ değeri bakiyeden ayrılır; red → iade.
//    • Mod/admin doğrudan silerse aynı tutar düşülür, bakiye eksiye düşebilir.
// ════════════════════════════════════════════════════════════════════════════

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten, onDocumentDeleted } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const admin = require('firebase-admin');
// Modüler import: emulator'da admin.firestore.FieldValue proxy'si çalışmıyor
const { FieldValue } = require('firebase-admin/firestore');
const crypto = require('crypto');
const zlib = require('zlib');

const REGION = 'us-central1';

// App Check yalnızca canlıda zorunlu; yerel emulator'da App Check token'ı üretilemez.
const ENFORCE_APP_CHECK = process.env.FUNCTIONS_EMULATOR !== 'true';

const { ECON_DEFAULTS, ECON_LIMITS, ECON_REF_PATH, getEcon, setEconCache } = require('./economy');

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
  return { xp: econ[`${kind}Xp`] || 0, mp: econ[`${kind}Mp`] || 0 };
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
    const xpTotal  = (u.xpTotal  || 0) + econ.loginXp;
    const xpWeekly = (u.xpWeekly || 0) + econ.loginXp;
    const mp       = (u.mp       || 0) + econ.loginMp;
    tx.set(userRef, { xpTotal, xpWeekly, mp, daily }, { merge: true });
    return {
      alreadyClaimed: false,
      awardedXp: econ.loginXp, awardedMp: econ.loginMp,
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
async function awardReview(db, reviewId, econ) {
  const reviewRef = db.collection('reviews').doc(reviewId);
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
    const uSnap = userRef ? await tx.get(userRef) : null;

    const kind = reviewKind(r);
    const value = valueOf(econ, kind);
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
    });
    if (!u) return null;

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
//  2b) Değerlendirme silme — talep / onay / doğrudan silme
// ════════════════════════════════════════════════════════════════════════════
const DEL_REQ = 'reviewDeletionRequests';

// Silinirse kullanıcıdan düşülecek tutar: türün BUGÜNKÜ değeri; ama yalnızca o
// yorumdan gerçekten XP / MP alınmışsa (günlük tavan yüzünden 0 MP aldıysa MP düşülmez).
// Haftalık XP: ödül bu hafta verildiyse haftalık sıralamadan da düşülür.
function deletionCost(econ, r, u, now = Date.now()) {
  if (r.rewarded !== true) return { xp: 0, mp: 0, weeklyXp: 0, kind: null };
  const kind = r.rewardType || reviewKind(r);
  const value = valueOf(econ, kind);
  const xp = (r.rewardedXp || 0) > 0 ? value.xp : 0;
  const mp = (r.rewardedMp || 0) > 0 ? value.mp : 0;
  const rewardedMs = r.rewardedAt?.toMillis?.() ?? 0;
  const weeklyXp = rewardedMs >= istanbulWeekStartMs(now) ? Math.min(xp, Math.max(0, u?.xpWeekly || 0)) : 0;
  return { xp, mp, weeklyXp, kind };
}
function deletionEffects(econ, r, u) {
  const cost = deletionCost(econ, r, u);
  const count = u?.approvedReviewCount || 0;
  const newCount = r.rewarded === true ? Math.max(0, count - 1) : count;
  const newBadges = badgesForCount(u?.badges, newCount);
  const badgesLost = (u?.badges || []).filter((id) => !newBadges.includes(id));
  return { ...cost, newCount, newBadges, badgesLost };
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

// Talep öncesi önizleme: ne kadar düşülecek, hangi rozetler gidecek, bakiye yetiyor mu?
exports.previewReviewDeletion = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const uid = request.auth.uid;
  const db = admin.firestore();
  const { id, r } = await loadOwnedReview(db, uid, request.data?.reviewId);
  const [uSnap, reqSnap, econ] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection(DEL_REQ).doc(id).get(),
    getEcon(db),
  ]);
  const u = uSnap.exists ? uSnap.data() : {};
  const fx = deletionEffects(econ, r, u);
  return {
    reviewId: id,
    status: r.status,
    rewarded: r.rewarded === true,
    pendingRequest: reqSnap.exists && reqSnap.data().status === 'pending',
    xp: fx.xp, mp: fx.mp, weeklyXp: fx.weeklyXp, kind: fx.kind,
    badgesLost: fx.badgesLost,
    balance: { xp: u.xpTotal || 0, mp: u.mp || 0 },
    canAfford: (u.xpTotal || 0) >= fx.xp && (u.mp || 0) >= fx.mp,
  };
});

// Talep: bakiye yetiyorsa tutar HEMEN ayrılır (düşülür) ve mod/admin onayı beklenir.
exports.requestReviewDeletion = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const uid = request.auth.uid;
  const db = admin.firestore();
  const reviewId = String(request.data?.reviewId || '').trim();
  if (!reviewId) throw new HttpsError('invalid-argument', 'Geçersiz değerlendirme.');
  const econ = await getEcon(db);
  const reviewRef = db.collection('reviews').doc(reviewId);
  const userRef = db.collection('users').doc(uid);
  const reqRef = db.collection(DEL_REQ).doc(reviewId);

  const out = await db.runTransaction(async (tx) => {
    const [rSnap, uSnap, reqSnap] = await Promise.all([tx.get(reviewRef), tx.get(userRef), tx.get(reqRef)]);
    if (!rSnap.exists) throw new HttpsError('not-found', 'Değerlendirme bulunamadı.');
    const r = rSnap.data();
    if (r.userId !== uid) throw new HttpsError('permission-denied', 'Bu değerlendirme sana ait değil.');
    if (!uSnap.exists || uSnap.data().deleted) throw new HttpsError('failed-precondition', 'Hesabın pasif durumda.');
    if (reqSnap.exists && reqSnap.data().status === 'pending') {
      throw new HttpsError('already-exists', 'Bu değerlendirme için zaten bekleyen bir silme talebin var.');
    }
    if (r.status === 'pending') {
      throw new HttpsError('failed-precondition', 'Onay bekleyen değerlendirmeni talep göndermeden doğrudan silebilirsin.');
    }
    if (r.rewarded !== true) {
      throw new HttpsError('failed-precondition', 'Değerlendirmenin ödülü henüz işlenmedi. Birkaç dakika sonra tekrar dene.');
    }
    const u = uSnap.data();
    const fx = deletionEffects(econ, r, u);
    if ((u.xpTotal || 0) < fx.xp || (u.mp || 0) < fx.mp) {
      throw new HttpsError('failed-precondition',
        `Bu değerlendirmeyi silmek için bakiyende en az ${fx.xp} XP ve ${fx.mp} MP olmalı.`);
    }

    const xpTotal  = (u.xpTotal  || 0) - fx.xp;
    const xpWeekly = Math.max(0, (u.xpWeekly || 0) - fx.weeklyXp);
    const mp       = (u.mp       || 0) - fx.mp;
    tx.set(userRef, { xpTotal, xpWeekly, mp }, { merge: true });
    tx.update(reviewRef, { deletionRequested: true });
    tx.set(reqRef, {
      reviewId,
      userId: uid,
      userName: r.userName || null,
      muadilId: r.muadilId || null,
      review: {
        text: r.text || '',
        similarity: isScore(r.similarity) ? r.similarity : null,
        projection: isScore(r.projection) ? r.projection : null,
        longevity:  isScore(r.longevity)  ? r.longevity  : null,
        createdAt: r.createdAt || null,
      },
      reserved: { xp: fx.xp, mp: fx.mp, weeklyXp: fx.weeklyXp, weekStartMs: istanbulWeekStartMs() },
      kind: fx.kind,
      badgesLost: fx.badgesLost,
      reason: String(request.data?.reason || '').trim().slice(0, 500),
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
    return { uid, xpTotal, xpWeekly, badges: u.badges || [], muadilId: r.muadilId || null };
  });

  // Mod/admin'e bildirim (bildirim hatası talebi engellemesin)
  try {
    await db.collection('notifications').add({
      type: 'review_deletion_request',
      forStaff: true,
      text: 'Yeni yorum silme talebi',
      url: '/moderasyon',
      userId: null,
      reviewId,
      muadilId: out.muadilId,
      readBy: [],
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error('Silme talebi bildirimi yazılamadı:', e.message);
  }
  await mirrorPublic(db, uid, { uid, xpTotal: out.xpTotal, xpWeekly: out.xpWeekly });
  await markLeaderboardDirty(db);
  return { ok: true };
});

// Mod/admin kararı: onay → yorum silinir, sayaç/rozet güncellenir (XP/MP zaten ayrılmıştı);
// red → ayrılan tutar iade edilir.
exports.resolveReviewDeletion = onCall({ region: REGION, enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const db = admin.firestore();
  const role = await getRole(db, request.auth.uid);
  if (role !== 'admin' && role !== 'moderator') throw new HttpsError('permission-denied', 'Yetkiniz yok.');
  const reviewId = String(request.data?.reviewId || '').trim();
  const approve = request.data?.approve === true;
  if (!reviewId) throw new HttpsError('invalid-argument', 'Geçersiz talep.');

  const reqRef = db.collection(DEL_REQ).doc(reviewId);
  const reviewRef = db.collection('reviews').doc(reviewId);

  const out = await db.runTransaction(async (tx) => {
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists || reqSnap.data().status !== 'pending') {
      throw new HttpsError('failed-precondition', 'Bu talep artık beklemede değil.');
    }
    const q = reqSnap.data();
    const userRef = db.collection('users').doc(q.userId);
    const [rSnap, uSnap] = await Promise.all([tx.get(reviewRef), tx.get(userRef)]);
    const muadilRef = rSnap.exists && rSnap.data().muadilId ? db.collection('muadils').doc(rSnap.data().muadilId) : null;
    const mSnap = muadilRef ? await tx.get(muadilRef) : null;
    const u = uSnap.exists ? uSnap.data() : null;
    const resolved = {
      resolvedBy: request.auth.uid,
      resolvedAt: FieldValue.serverTimestamp(),
    };

    if (approve) {
      tx.update(reqRef, { status: 'approved', ...resolved });
      if (rSnap.exists) tx.delete(reviewRef);
      if (mSnap && mSnap.exists) {
        tx.update(muadilRef, { reviewCount: Math.max(0, (mSnap.data().reviewCount || 1) - 1) });
      }
      if (!u || u.deleted) return null;
      const newCount = Math.max(0, (u.approvedReviewCount || 0) - 1);
      const badges = badgesForCount(u.badges, newCount);
      tx.set(userRef, { approvedReviewCount: newCount, badges }, { merge: true });
      return { uid: q.userId, xpTotal: u.xpTotal || 0, xpWeekly: u.xpWeekly || 0, badges };
    }

    // Red → iade. Haftalık XP yalnızca aynı hafta içindeyse iade edilir
    // (hafta döndüyse haftalık sıralama zaten sıfırlandı).
    tx.update(reqRef, { status: 'rejected', ...resolved });
    if (rSnap.exists) tx.update(reviewRef, { deletionRequested: false });
    if (!u || u.deleted) return null;
    const res = q.reserved || {};
    const sameWeek = res.weekStartMs === istanbulWeekStartMs();
    const xpTotal  = (u.xpTotal  || 0) + (res.xp || 0);
    const xpWeekly = (u.xpWeekly || 0) + (sameWeek ? (res.weeklyXp || 0) : 0);
    const mp       = (u.mp       || 0) + (res.mp || 0);
    tx.set(userRef, { xpTotal, xpWeekly, mp }, { merge: true });
    return { uid: q.userId, xpTotal, xpWeekly, badges: u.badges || [] };
  });

  if (out) {
    await mirrorPublic(db, out.uid, { uid: out.uid, xpTotal: out.xpTotal, xpWeekly: out.xpWeekly, badges: out.badges });
    await markLeaderboardDirty(db);
  }
  return { ok: true };
});

// Talep dışı silme (mod/admin doğrudan siler): ödüllü yorumsa bugünkü değer düşülür,
// bakiye eksiye düşebilir. Onaylanmış talep yolu bunu zaten hallettiği için atlanır;
// bekleyen talep varken silindiyse ayrılan tutar düşülmüş sayılır, talep kapatılır.
exports.onReviewDeleted = onDocumentDeleted({ document: 'reviews/{id}', region: REGION }, async (event) => {
  const r = event.data?.data();
  if (!r || r.rewarded !== true) return;
  const uid = r.userId;
  if (!uid || uid === 'deleted') return;
  const db = admin.firestore();
  const reviewId = event.params.id;
  const reqRef = db.collection(DEL_REQ).doc(reviewId);
  const userRef = db.collection('users').doc(uid);
  const econ = await getEcon(db);

  const out = await db.runTransaction(async (tx) => {
    const [reqSnap, uSnap] = await Promise.all([tx.get(reqRef), tx.get(userRef)]);
    const reqStatus = reqSnap.exists ? reqSnap.data().status : null;
    if (reqStatus === 'approved') return null;            // resolveReviewDeletion halletti
    if (!uSnap.exists || uSnap.data().deleted) return null; // hesap silme kaskadı
    const u = uSnap.data();
    const fx = deletionEffects(econ, r, u);
    const patch = { approvedReviewCount: fx.newCount, badges: fx.newBadges };

    if (reqStatus === 'pending') {
      // Tutar talep anında ayrılmıştı → tekrar düşme, talebi kapat
      tx.update(reqRef, { status: 'approved', resolvedBy: 'direct-delete', resolvedAt: FieldValue.serverTimestamp() });
    } else {
      patch.xpTotal  = (u.xpTotal  || 0) - fx.xp;
      patch.xpWeekly = Math.max(0, (u.xpWeekly || 0) - fx.weeklyXp);
      patch.mp       = (u.mp       || 0) - fx.mp;
    }
    tx.set(userRef, patch, { merge: true });
    return {
      uid,
      xpTotal: patch.xpTotal ?? (u.xpTotal || 0),
      xpWeekly: patch.xpWeekly ?? (u.xpWeekly || 0),
      badges: fx.newBadges,
    };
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
    defaults: ECON_DEFAULTS,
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
  const ok = await consumeTotp(db, request.auth.uid, request.data?.code);
  if (!ok) throw new HttpsError('invalid-argument', 'Authenticator kodu hatalı.');

  const before = await getEcon(db, { fresh: true });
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
//     İlk 3'ü arşivle → şampiyona rozet/sayaç → tüm xpWeekly=0
// ════════════════════════════════════════════════════════════════════════════
exports.weeklyLeaderboardReset = onSchedule(
  { schedule: '0 0 * * 1', timeZone: 'Europe/Istanbul', region: REGION },
  async () => {
    const db = admin.firestore();
    const weekId = istanbulDate();   // sıfırlamanın yapıldığı pazartesi

    // Haftalık XP > 0 olan herkesi bir kez çek (hem şampiyon seçimi hem reset için).
    const allSnap = await db.collection('users').where('xpWeekly', '>', 0).get();

    // ── İlk 3'ü seç ve arşivle — ADMIN sıralamaya/şampiyonluğa GİRMEZ (mod girer) ──
    const ranked = allSnap.docs
      .filter((d) => !isLeaderboardExcluded(d.data().role))
      .sort((a, b) => (b.data().xpWeekly || 0) - (a.data().xpWeekly || 0));
    const top3 = ranked.slice(0, 3);

    if (top3.length) {
      const champions = top3.map((d, i) => {
        const u = d.data();
        return {
          rank: i + 1, uid: d.id,
          username: u.username || null, name: u.name || 'Kullanıcı',
          photoURL: u.photoURL || null, xpWeekly: u.xpWeekly || 0,
        };
      });
      await db.collection('leaderboardChampions').doc(weekId).set({
        weekId, champions, createdAt: FieldValue.serverTimestamp(),
      });

      // 1.'ye kalıcı şampiyon rozeti + sayaç
      const winner = top3[0];
      const w = winner.data();
      const wBadges = mergeBadges(w.badges, ['weekly-champion']);
      await winner.ref.set({
        weeklyChampionCount: (w.weeklyChampionCount || 0) + 1,
        badges: wBadges,
      }, { merge: true });
      await mirrorPublic(db, winner.id, {
        uid: winner.id, badges: wBadges, weeklyChampionCount: (w.weeklyChampionCount || 0) + 1,
      });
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
    console.log(`✓ Haftalık liderlik sıfırlandı (${weekId}): ${docs.length} kullanıcı, ${top3.length} şampiyon.`);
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
  const weekly = rows.filter((r) => r.xpWeekly > 0)
    .sort((a, b) => b.xpWeekly - a.xpWeekly || byTr(a, b))
    .slice(0, LB_TOP_N);

  const json = JSON.stringify({ generatedAt: Date.now(), allTime, weekly });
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
