// ════════════════════════════════════════════════════════════════════════════
//  İNDİRİM KUPONLARI — anlaşmalı firmalar, kod havuzu, kupon alma, "kod çalışmadı" talebi
//  ----------------------------------------------------------------------------
//  Veri modeli:
//    partners/{brandId}            → firma = muadil markası (ad, logo, site markadan; indirim başlığı;
//                                    availableCount/assignedCount — sayaçları sunucu tutar)
//    partners/{id}/codes/{hash}    → tek kullanımlık kod + geçerlilik tarihi (yalnız admin okur)
//    couponClaims/{id}             → kullanıcının aldığı kupon (kod + harcanan MP)
//    couponReports/{claimId}       → "kod çalışmadı" talebi (3 görsel kanıt + admin yanıtı)
//  Bedel: her kupon = economyConfig.codeCostMp (1 İndirim Kodu Hakkı). Tüm MP hareketleri
//  sunucuda, transaction içinde yapılır.
// ════════════════════════════════════════════════════════════════════════════

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
// Modüler import: emulator'da admin.firestore.FieldValue proxy'si çalışmıyor
const { FieldValue, Timestamp } = require('firebase-admin/firestore');
const crypto = require('crypto');
const { getEcon } = require('./economy');

const REGION = 'us-central1';
// App Check yalnızca canlıda zorunlu; yerel emulator'da App Check token'ı üretilemez.
const ENFORCE_APP_CHECK = process.env.FUNCTIONS_EMULATOR !== 'true';
const opts = { region: REGION, enforceAppCheck: ENFORCE_APP_CHECK };

const MAX_CODES_PER_UPLOAD = 2000;
const REPORT_IMAGE_COUNT = 3;

async function userRole(db, uid) {
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists || snap.data().deleted) return null;
  return snap.data().role || 'user';
}
async function requireAdmin(db, auth) {
  if (!auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  if (await userRole(db, auth.uid) !== 'admin') throw new HttpsError('permission-denied', 'Bu işlem yalnızca admin içindir.');
}
// Kod belgesi id'si = kodun özeti → aynı kod iki kez yüklenemez
const codeDocId = (code) => crypto.createHash('sha256').update(code).digest('hex').slice(0, 40);

// Geçerlilik tarihi (YYYY-MM-DD) → o günün sonu, İstanbul saatiyle (23:59:59 +03:00)
function expiryFromDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return null;
  const t = new Date(`${d}T23:59:59+03:00`);
  return Number.isNaN(t.getTime()) ? null : Timestamp.fromDate(t);
}
const normalizeUrl = (u) => {
  const s = String(u || '').trim();
  if (!s || s === 'website yok') return '';
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
};

// ════════════════════════════════════════════════════════════════════════════
//  Admin: firmaya kod ekle — firma = muadil markası (ad, logo, site markadan gelir).
//  Firma kaydı (partners/{brandId}) yoksa oluşturulur, varsa indirim başlığı güncellenir.
//  rows: [{ code, expiresOn: 'YYYY-MM-DD' }]
// ════════════════════════════════════════════════════════════════════════════
exports.savePartnerCodes = onCall(opts, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const brandId = String(request.data?.brandId || '').trim();
  const discountText = String(request.data?.discountText || '').trim().slice(0, 60);
  const rows = Array.isArray(request.data?.rows) ? request.data.rows : [];
  if (!brandId) throw new HttpsError('invalid-argument', 'Firma seçilmedi.');
  if (!discountText) throw new HttpsError('invalid-argument', 'İndirim başlığı zorunlu.');
  if (!rows.length) throw new HttpsError('invalid-argument', 'En az bir kod girmelisin.');
  if (rows.length > MAX_CODES_PER_UPLOAD) throw new HttpsError('invalid-argument', `Tek seferde en fazla ${MAX_CODES_PER_UPLOAD} kod eklenebilir.`);

  const bSnap = await db.collection('brands').doc(brandId).get();
  if (!bSnap.exists || bSnap.data().type !== 'muadil') throw new HttpsError('not-found', 'Muadil markası bulunamadı.');
  const brand = bSnap.data();

  // Satırları doğrula: kod 3–64 karakter, tarih geçerli ve geçmişte değil, form içi tekrar yok
  const now = Date.now();
  const seen = new Set();
  const clean = [];
  for (const [i, r] of rows.entries()) {
    const code = String(r?.code ?? '').trim();
    const expiresAt = expiryFromDate(String(r?.expiresOn || ''));
    if (code.length < 3 || code.length > 64) throw new HttpsError('invalid-argument', `${i + 1}. satır: kod 3–64 karakter olmalı.`);
    if (!expiresAt) throw new HttpsError('invalid-argument', `${i + 1}. satır: geçerlilik tarihi seçilmedi.`);
    if (expiresAt.toMillis() < now) throw new HttpsError('invalid-argument', `${i + 1}. satır: geçerlilik tarihi geçmişte olamaz.`);
    if (seen.has(code)) throw new HttpsError('invalid-argument', `"${code}" kodu formda birden fazla kez var.`);
    seen.add(code);
    clean.push({ code, expiresAt });
  }

  const partnerRef = db.collection('partners').doc(brandId);
  const pSnap = await partnerRef.get();
  await partnerRef.set({
    brandId,
    brandSlug: brand.slug || null,
    name: brand.name || '',
    logoUrl: brand.logoImage || null,
    websiteUrl: normalizeUrl(brand.website),
    discountText,
    active: true,
    updatedAt: FieldValue.serverTimestamp(),
    ...(pSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), availableCount: 0, assignedCount: 0 }),
  }, { merge: true });

  const refs = clean.map((c) => partnerRef.collection('codes').doc(codeDocId(c.code)));
  const existing = await db.getAll(...refs);
  const fresh = clean.filter((_, i) => !existing[i].exists);
  const duplicates = clean.filter((_, i) => existing[i].exists).map((c) => c.code);

  for (let i = 0; i < fresh.length; i += 400) {
    const batch = db.batch();
    fresh.slice(i, i + 400).forEach((c) => {
      batch.create(partnerRef.collection('codes').doc(codeDocId(c.code)), {
        code: c.code, expiresAt: c.expiresAt, status: 'available',
        addedBy: request.auth.uid, addedAt: FieldValue.serverTimestamp(),
      });
    });
    await batch.commit();
  }
  if (fresh.length) await partnerRef.update({ availableCount: FieldValue.increment(fresh.length) });
  return { partnerId: brandId, added: fresh.length, duplicates };
});

// ════════════════════════════════════════════════════════════════════════════
//  Admin: kodları sil (tekli / çoklu). Kullanıcıya verilmiş kodun kopyası kuponunda
//  durduğu için silmek kullanıcının kuponunu etkilemez; yalnızca stok düşer.
// ════════════════════════════════════════════════════════════════════════════
exports.deletePartnerCodes = onCall(opts, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const partnerId = String(request.data?.partnerId || '').trim();
  const ids = [...new Set((Array.isArray(request.data?.codeIds) ? request.data.codeIds : []).map(String))].slice(0, 500);
  if (!partnerId || !ids.length) throw new HttpsError('invalid-argument', 'Silinecek kod seçilmedi.');
  const partnerRef = db.collection('partners').doc(partnerId);

  return db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...ids.map((id) => partnerRef.collection('codes').doc(id)));
    const live = snaps.filter((d) => d.exists);
    const availableRemoved = live.filter((d) => d.data().status === 'available').length;
    live.forEach((d) => tx.delete(d.ref));
    if (availableRemoved) tx.update(partnerRef, { availableCount: FieldValue.increment(-availableRemoved) });
    return { deleted: live.length };
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  Kullanıcı: kupon al → codeCostMp düşülür, havuzdan bir kod ayrılır
// ════════════════════════════════════════════════════════════════════════════
exports.claimCoupon = onCall(opts, async (request) => {
  const { auth } = request;
  if (!auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  // Telefon doğrulaması şimdilik yok → en azından doğrulanmış e-posta şart
  if (auth.token?.email_verified !== true) {
    throw new HttpsError('failed-precondition', 'Kupon alabilmek için e-posta adresini doğrulamalısın.');
  }
  const db = admin.firestore();
  const partnerId = String(request.data?.partnerId || '').trim();
  if (!partnerId) throw new HttpsError('invalid-argument', 'Firma seçilmedi.');
  const econ = await getEcon(db);
  if (!econ.mpEnabled) {
    throw new HttpsError('failed-precondition', 'MP sistemi henüz aktif değil. Kuponlar çok yakında açılacak.');
  }
  const cost = econ.codeCostMp;

  const userRef = db.collection('users').doc(auth.uid);
  const partnerRef = db.collection('partners').doc(partnerId);
  const claimRef = db.collection('couponClaims').doc();

  return db.runTransaction(async (tx) => {
    const [uSnap, pSnap, codeSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(partnerRef),
      // Süresi dolmamış kodlardan en erken bitecek olan (composite index: status + expiresAt)
      tx.get(partnerRef.collection('codes').where('status', '==', 'available').where('expiresAt', '>', Timestamp.now()).orderBy('expiresAt').limit(1)),
    ]);
    if (!uSnap.exists || uSnap.data().deleted) throw new HttpsError('failed-precondition', 'Hesabın pasif durumda.');
    if (!pSnap.exists || pSnap.data().active !== true) throw new HttpsError('failed-precondition', 'Bu firma şu an kupon vermiyor.');
    const u = uSnap.data();
    const p = pSnap.data();
    if ((u.mp || 0) < cost) {
      throw new HttpsError('failed-precondition', `Kupon için ${cost} MP gerekiyor; bakiyende ${u.mp || 0} MP var.`);
    }
    if (codeSnap.empty) throw new HttpsError('resource-exhausted', 'Bu firmanın kodları tükendi. Lütfen daha sonra tekrar dene.');

    const codeDoc = codeSnap.docs[0];
    const code = codeDoc.data().code;
    const expiresAt = codeDoc.data().expiresAt || null;
    const mp = (u.mp || 0) - cost;

    tx.update(codeDoc.ref, { status: 'assigned', assignedTo: auth.uid, assignedAt: FieldValue.serverTimestamp(), claimId: claimRef.id });
    tx.update(partnerRef, { availableCount: FieldValue.increment(-1), assignedCount: FieldValue.increment(1) });
    tx.update(userRef, { mp });
    tx.set(claimRef, {
      userId: auth.uid,
      partnerId,
      partnerName: p.name || '',
      partnerLogo: p.logoUrl || null,
      discountText: p.discountText || '',
      howToUse: p.howToUse || '',
      websiteUrl: p.websiteUrl || '',
      code,
      codeDocId: codeDoc.id,
      costMp: cost,
      expiresAt,
      status: 'active',            // active | reported | refunded | report_rejected
      createdAt: FieldValue.serverTimestamp(),
    });
    return {
      claimId: claimRef.id, code, mp, costMp: cost,
      expiresAt: expiresAt ? expiresAt.toMillis() : null,
      partnerName: p.name || '', discountText: p.discountText || '',
      howToUse: p.howToUse || '', websiteUrl: p.websiteUrl || '',
    };
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  Kullanıcı: "Kod çalışmadı" talebi — 3 görsel kanıt (WebP, client'ta sıkıştırılır)
// ════════════════════════════════════════════════════════════════════════════
exports.reportCouponCode = onCall(opts, async (request) => {
  const { auth } = request;
  if (!auth) throw new HttpsError('unauthenticated', 'Giriş yapmalısınız.');
  const db = admin.firestore();
  const claimId = String(request.data?.claimId || '').trim();
  const message = String(request.data?.message || '').trim().slice(0, 1000);
  const images = Array.isArray(request.data?.images) ? request.data.images.map(String) : [];
  if (!claimId) throw new HttpsError('invalid-argument', 'Kupon seçilmedi.');
  if (images.length !== REPORT_IMAGE_COUNT) throw new HttpsError('invalid-argument', `Talep için ${REPORT_IMAGE_COUNT} adet ekran görüntüsü gerekli.`);
  // Görseller yalnızca kullanıcının kendi kanıt klasöründen olabilir
  const ownPrefix = encodeURIComponent(`couponReports/${auth.uid}/`);
  if (!images.every((u) => u.includes(`/o/${ownPrefix}`))) {
    throw new HttpsError('invalid-argument', 'Geçersiz görsel.');
  }

  const claimRef = db.collection('couponClaims').doc(claimId);
  const reportRef = db.collection('couponReports').doc(claimId);
  const out = await db.runTransaction(async (tx) => {
    const [cSnap, rSnap, uSnap] = await Promise.all([tx.get(claimRef), tx.get(reportRef), tx.get(db.collection('users').doc(auth.uid))]);
    if (!cSnap.exists || cSnap.data().userId !== auth.uid) throw new HttpsError('not-found', 'Kupon bulunamadı.');
    const u = uSnap.exists ? uSnap.data() : {};
    const c = cSnap.data();
    // Hediye kuponda MP harcanmadı → iade edilecek bir şey yok, talep açılmaz
    if (c.gift === true) throw new HttpsError('failed-precondition', 'Hediye kuponlar için talep açılamaz.');
    if (c.status !== 'active' || rSnap.exists) throw new HttpsError('failed-precondition', 'Bu kupon için zaten bir talep gönderilmiş.');
    tx.update(claimRef, { status: 'reported' });
    tx.set(reportRef, {
      claimId, userId: auth.uid,
      userName: u.username ? `@${u.username}` : (u.name || ''), userEmail: u.email || null,
      partnerId: c.partnerId, partnerName: c.partnerName, code: c.code, costMp: c.costMp,
      message, images,
      status: 'pending',          // pending | approved (MP iade) | rejected
      createdAt: FieldValue.serverTimestamp(),
    });
    return c;
  });

  try {
    await db.collection('notifications').add({
      type: 'coupon_report', forStaff: true, userId: null,
      text: `Kupon talebi: ${out.partnerName} kodu çalışmadı`,
      url: '/admin?tab=coupon-reports',
      readBy: [], read: false, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error('Kupon talebi bildirimi yazılamadı:', e.message);
  }
  return { ok: true };
});

// ════════════════════════════════════════════════════════════════════════════
//  Admin: talebi yanıtla — onay → MP iade (kod geçersiz işaretlenir), red → kod kullanıcıda kalır
// ════════════════════════════════════════════════════════════════════════════
exports.resolveCouponReport = onCall(opts, async (request) => {
  const db = admin.firestore();
  await requireAdmin(db, request.auth);
  const claimId = String(request.data?.claimId || '').trim();
  const approve = request.data?.approve === true;
  const reply = String(request.data?.reply || '').trim().slice(0, 1000);
  if (!claimId) throw new HttpsError('invalid-argument', 'Talep seçilmedi.');
  if (reply.length < 3) throw new HttpsError('invalid-argument', 'Kullanıcıya bir yanıt yazmalısın.');

  const reportRef = db.collection('couponReports').doc(claimId);
  const claimRef = db.collection('couponClaims').doc(claimId);
  const res = await db.runTransaction(async (tx) => {
    const [rSnap, cSnap] = await Promise.all([tx.get(reportRef), tx.get(claimRef)]);
    if (!rSnap.exists || rSnap.data().status !== 'pending') throw new HttpsError('failed-precondition', 'Bu talep artık beklemede değil.');
    const r = rSnap.data();
    const userRef = db.collection('users').doc(r.userId);
    const uSnap = await tx.get(userRef);
    const resolved = { reply, resolvedBy: request.auth.uid, resolvedAt: FieldValue.serverTimestamp() };

    if (approve) {
      tx.update(reportRef, { status: 'approved', refundedMp: r.costMp || 0, ...resolved });
      if (cSnap.exists) {
        tx.update(claimRef, { status: 'refunded' });
        const codeRef = db.collection('partners').doc(r.partnerId).collection('codes').doc(cSnap.data().codeDocId);
        tx.set(codeRef, { status: 'invalid', invalidatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      if (uSnap.exists && !uSnap.data().deleted) {
        tx.update(userRef, { mp: (uSnap.data().mp || 0) + (r.costMp || 0) });
      }
    } else {
      tx.update(reportRef, { status: 'rejected', ...resolved });
      if (cSnap.exists) tx.update(claimRef, { status: 'report_rejected' });
    }
    return r;
  });

  try {
    await db.collection('notifications').add({
      type: 'coupon_report_resolved', forStaff: false, userId: res.userId,
      text: approve
        ? `${res.partnerName} kupon talebin onaylandı, ${res.costMp || 0} MP iade edildi.`
        : `${res.partnerName} kupon talebin yanıtlandı.`,
      url: '/profil?tab=requests',
      read: false, createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error('Talep yanıt bildirimi yazılamadı:', e.message);
  }
  return { ok: true };
});
