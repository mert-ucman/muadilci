// Kullanıcı Çekme Planı — client tarafı yardımcılar (Faz 1)
// Callable sarmalayıcılar + rozet/seviye tanımları + leaderboard URL'i.
import { getFunctions, httpsCallable } from 'firebase/functions';
import { doc, getDoc } from 'firebase/firestore';
import { db, USE_EMULATORS } from '@/lib/firebase';

const fns = getFunctions(undefined, 'us-central1');

// Günlük giriş ödülü (sunucu idempotent: aynı gün ikinci çağrı puan vermez)
export const claimDailyLoginFn = httpsCallable(fns, 'claimDailyLogin');

// Değerlendirme silme: önizleme (ne düşülecek) → anında silme (bakiye sunucuda kontrol edilir)
export const previewReviewDeletionFn = httpsCallable(fns, 'previewReviewDeletion');
export const deleteMyReviewFn = httpsCallable(fns, 'deleteMyReview');

// Kullanıcı bu muadil için daha önce ödül aldı mı? (yorumunu silip yeniden yazıyorsa
// yeni değerlendirme XP/MP kazandırmaz — bkz. functions/gamification.js › LEDGER)
export async function hasRewardedBefore(uid, muadilId) {
  if (!uid || !muadilId) return false;
  try {
    return (await getDoc(doc(db, 'reviewRewardLedger', `${uid}_${muadilId}`))).exists();
  } catch {
    return false;   // okunamadıysa uyarıyı gösterme; sunucu yine doğru davranır
  }
}

// Admin Ekonomi sekmesi (Authenticator korumalı)
export const economyAdminStateFn = httpsCallable(fns, 'economyAdminState');
export const economyTotpBeginSetupFn = httpsCallable(fns, 'economyTotpBeginSetup');
export const economyTotpConfirmSetupFn = httpsCallable(fns, 'economyTotpConfirmSetup');
export const updateEconomyConfigFn = httpsCallable(fns, 'updateEconomyConfig');

// ── Ekonomi değerleri ────────────────────────────────────────────────────────
// Sunucudaki functions/gamification.js → ECON_DEFAULTS ile birebir aynı alanlar.
// Gerçek değerler economyConfig/current belgesinden okunur (admin değiştirebilir);
// burası yalnızca belge yokken / okunamazken kullanılan yedek.
export const ECON_DEFAULTS = {
  loginXp: 1, loginMp: 1,
  fullXp: 5, fullMp: 2,
  scoreOnlyXp: 3, scoreOnlyMp: 1,
  textOnlyXp: 1, textOnlyMp: 0,
  reviewDailyMpCap: 10,
  codeCostMp: 100,
  weeklyMinXp: 15,
  weeklyTop1Xp: 15, weeklyTop2Xp: 10, weeklyTop3Xp: 5,
};

// Admin Ekonomi formu için izin verilen aralıklar (sunucudaki ECON_LIMITS ile aynı)
export const ECON_LIMITS = {
  loginXp: [0, 100], loginMp: [0, 100],
  fullXp: [0, 100], fullMp: [0, 100],
  scoreOnlyXp: [0, 100], scoreOnlyMp: [0, 100],
  textOnlyXp: [0, 100], textOnlyMp: [0, 100],
  reviewDailyMpCap: [0, 1000],
  codeCostMp: [1, 100000],
  weeklyMinXp: [0, 1000],
  weeklyTop1Xp: [0, 1000], weeklyTop2Xp: [0, 1000], weeklyTop3Xp: [0, 1000],
};

// MP sistemi açık mı? (sunucudaki functions/economy.js › MP_ENABLED_DEFAULT ile aynı)
// Kapalıyken MP kazanılmaz, kupon alınamaz; arayüz MP'yi "Yakında" olarak gösterir.
export const MP_ENABLED_DEFAULT = false;
export const MP_SOON_TEXT =
  "MP sistemi henüz aktif değil. Çok yakında yorum yaparak MP kazanmaya ve biriktirdiğin MP'leri anlaşmalı firmalarda indirim kodlarına çevirmeye başlayabileceksin.";

// Ziyaretçi başına okuma olmasın diye yalnızca ihtiyaç anında (form/profil) ve
// sekme başına bir kez okunur.
let _econPromise = null;
export function getEconomy() {
  if (!_econPromise) {
    _econPromise = getDoc(doc(db, 'economyConfig', 'current'))
      .then((s) => {
        const d = s.exists() ? s.data() : {};
        const v = { ...ECON_DEFAULTS };
        for (const k of Object.keys(ECON_DEFAULTS)) if (Number.isInteger(d[k])) v[k] = d[k];
        v.mpEnabled = typeof d.mpEnabled === 'boolean' ? d.mpEnabled : MP_ENABLED_DEFAULT;
        return v;
      })
      .catch(() => { _econPromise = null; return { ...ECON_DEFAULTS, mpEnabled: MP_ENABLED_DEFAULT }; });
  }
  return _econPromise;
}
// Admin kaydettikten sonra bir sonraki okumada tazelensin
export function invalidateEconomy() { _econPromise = null; }

// Değerlendirme türü: puan+yorum / sadece puan / sadece yorum
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const hasAllScores = (r) => isNum(r?.similarity) && isNum(r?.projection) && isNum(r?.longevity);
export function reviewKind(r) {
  const s = hasAllScores(r);
  const t = typeof r?.text === 'string' && r.text.trim().length > 0;
  return s && t ? 'full' : s ? 'scoreOnly' : t ? 'textOnly' : null;
}
export function rewardFor(econ, kind) {
  if (!kind) return { xp: 0, mp: 0 };
  return { xp: econ[`${kind}Xp`] || 0, mp: econ.mpEnabled ? (econ[`${kind}Mp`] || 0) : 0 };
}
// Biriken indirim kodu hakkı: her codeCostMp = 1 hak
export const codeRights = (mp, econ = ECON_DEFAULTS) => Math.max(0, Math.floor((mp || 0) / econ.codeCostMp));

// Europe/Istanbul "bugün" (YYYY-MM-DD) — yalnızca client tarafı guard içindir
// (gerçek reset kararı sunucuda verilir).
export const istanbulToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

// ── Rozet sistemi ─────────────────────────────────────────────────────────────
// 13 kilometre taşı (onaylı yorum sayısına göre), 4 gruba ayrılır. Her grubun bir
// ÇERÇEVE ŞEKLİ (shape) ve renk kimliği; grup içindeki her rozetin ise kendi
// AMBLEMİ (emblem) vardır. (Emoji YOK — metal kademeler çizili madalyon/taç ile.)
export const BADGE_GROUPS = [
  {
    key: 'kesif', name: 'Keşif', meta: 'Yolculuğun başlangıcı', shape: 'circle',
    desc: 'İlk değerlendirmenle kapı aralanır. Kokladıkça ve yazdıkça muadil dünyasını keşfetmeye başlarsın.',
    c1: '#46c684', c2: '#0f7a3e',
    badges: [
      { id: 'ilk-kesif',      label: 'İlk Keşif',      need: 1,  emblem: 'bottlecompass' },
      { id: 'koku-meraklisi', label: 'Koku Meraklısı', need: 5,  emblem: 'nose' },
      { id: 'muadil-ciragi',  label: 'Muadil Çırağı',  need: 10, emblem: 'twobottle' },
    ],
  },
  {
    key: 'iz-surucu', name: 'İz Sürücü', meta: 'Kokunun peşinde', shape: 'shield',
    desc: 'Tester kovalayan, notaların izini süren burunlar için. Kör alışın riskini başkaları adına sen göğüslersin.',
    c1: '#4bb4f0', c2: '#14508f',
    badges: [
      { id: 'tester-avcisi',       label: 'Tester Avcısı',       need: 25, emblem: 'crosshair' },
      { id: 'koku-dedektifi',      label: 'Koku Dedektifi',      need: 50, emblem: 'magnifier' },
      { id: 'blind-buy-kahramani', label: 'Kör Alış Kahramanı', need: 75, emblem: 'blindbuy' },
    ],
  },
  {
    key: 'ustalik', name: 'Ustalık', meta: 'Burnun artık bir uzman', shape: 'hex',
    desc: 'Yüzlerce karşılaştırmanın birikimi. Bir kokuyu tek nefeste notalarına ayırabilir, muadilini ilk dokunuşta tanırsın.',
    c1: '#a978f0', c2: '#46188f',
    badges: [
      { id: 'muadil-uzmani', label: 'Muadil Uzmanı', need: 100, emblem: 'diploma' },
      { id: 'koku-kasifi',   label: 'Koku Kâşifi',   need: 150, emblem: 'kasif' },
      { id: 'nota-ustasi',   label: 'Nota Ustası',   need: 200, emblem: 'molecule' },
    ],
  },
  {
    key: 'prestij', name: 'Prestij', meta: 'Bronzdan altına', shape: 'laurel',
    desc: 'Topluluğun emektar burunlarına ayrılmış metal kademeler. Her basamakta madalyon biraz daha parlar.',
    // Kademe kademe görkem artar (deco): ışın sayısı, iç halka, mücevher ve parıltı
    // arttıkça rozet daha "şaşaalı" olur.
    badges: [
      { id: 'bronz-burun',       label: 'Bronz Burun',       need: 250,  emblem: 'star',  c1: '#e8a768', c2: '#8a4f1e', deco: { rays: 0,  ring: 1, gems: 0, sparks: 0 } },
      { id: 'gumus-burun',       label: 'Gümüş Burun',       need: 500,  emblem: 'star',  c1: '#eef2f6', c2: '#8b97a6', deco: { rays: 0,  ring: 2, gems: 2, sparks: 1 } },
      { id: 'altin-burun',       label: 'Altın Burun',       need: 750,  emblem: 'star',  c1: '#ffd766', c2: '#a8760c', deco: { rays: 12, ring: 2, gems: 3, sparks: 2 } },
    ],
  },
  {
    key: 'efsanevi', name: 'Efsanevi', meta: 'Zirvedeki isim', shape: 'laurel',
    desc: 'Bin değerlendirmeyle adını Muadilci tarihine yazdırırsın. Altından da değerli, yalnızca en tutkulu burunlara.',
    badges: [
      // Efsane: metal değil MÜCEVHER — altından da değerli, zümrüt yeşili; tepede taç + en yoğun süsleme
      { id: 'muadilci-efsanesi', label: 'Muadilci Efsanesi', need: 1000, emblem: 'crown', c1: '#3fe0a0', c2: '#0a5e3e', deco: { rays: 16, ring: 2, gems: 5, sparks: 4 } },
    ],
  },
];

// Sıralı 13 review rozet id'si (kilometre taşı sırası)
export const BADGE_ORDER = BADGE_GROUPS.flatMap((g) => g.badges.map((b) => b.id));

// id → meta (grup şekli/rengi çözülmüş). Champion aşağıda ayrıca eklenir.
export const BADGES = {};
for (const g of BADGE_GROUPS) {
  for (const b of g.badges) {
    BADGES[b.id] = {
      ...b, metric: 'reviews', groupKey: g.key, shape: g.shape,
      c1: b.c1 || g.c1, c2: b.c2 || g.c2,
    };
  }
}

// Haftanın Şampiyonu — ÖZEL rozet (metric: champion). Kilometre taşı grid'inde
// değil; profil üstünde ayrıca gösterilecek (SONRA). Tanım burada durur ki her
// yerde etiket/görsel çözümlenebilsin ve kazanım mantığı bozulmasın.
export const CHAMPION_BADGE = {
  id: 'weekly-champion', label: 'Haftanın Şampiyonu', metric: 'champion',
  shape: 'laurel', emblem: 'trophy', c1: '#ffd35a', c2: '#a86a0c',
};
BADGES[CHAMPION_BADGE.id] = CHAMPION_BADGE;

// ── Seviye sistemi (xpTotal'a göre) ──────────────────────────────────────────
export const LEVELS = [
  { lvl: 1,  min: 0,    title: 'Yeni Burun' },
  { lvl: 2,  min: 25,   title: 'Meraklı' },
  { lvl: 3,  min: 75,   title: 'Kokucu' },
  { lvl: 4,  min: 150,  title: 'Amatör Burun' },
  { lvl: 5,  min: 275,  title: 'Deneyimli Burun' },
  { lvl: 6,  min: 425,  title: 'Uzman Burun' },
  { lvl: 7,  min: 600,  title: 'Koku Avcısı' },
  { lvl: 8,  min: 775,  title: 'Koku Ustası' },
  { lvl: 9,  min: 900,  title: 'Koku Üstadı' },
  { lvl: 10, min: 1000, title: 'Efsane Burun' },
];

// xpTotal → { lvl, title, min, next, progress(0..1) }
export function levelFor(xp = 0) {
  let cur = LEVELS[0];
  for (const l of LEVELS) if (xp >= l.min) cur = l;
  const next = LEVELS.find((l) => l.min > xp) || null;
  const span = next ? next.min - cur.min : 1;
  const progress = next ? Math.min(1, (xp - cur.min) / span) : 1;
  return { ...cur, next, progress, xp };
}

// ── Leaderboard statik JSON URL'i (katalog deseniyle aynı) ───────────────────
// Emulator modunda dosya yerel Storage emulator'ından okunur
const storageHost = USE_EMULATORS ? 'http://127.0.0.1:9199' : 'https://firebasestorage.googleapis.com';
const catalogFileUrl = (name) =>
  `${storageHost}/v0/b/${import.meta.env.VITE_FIREBASE_STORAGE_BUCKET}/o/${encodeURIComponent(`catalog/${name}`)}?alt=media`;
export const LEADERBOARD_URL = import.meta.env.PROD ? '/data/leaderboard.json' : catalogFileUrl('leaderboard.json');
