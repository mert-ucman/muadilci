// Ekonomi değerleri — gamification.js ve coupons.js ortak kullanır.

// ── Ekonomi değerleri ────────────────────────────────────────────────────────
// Kaynak: economyConfig/current (admin "Ekonomi" sekmesinden, Authenticator
// koduyla değiştirilir). Belge yoksa / alan eksikse aşağıdaki varsayılanlar.
// NOT: alan adları src/lib/gamification.js → ECON_DEFAULTS ile birebir aynı.
const ECON_DEFAULTS = {
  loginXp: 1,
  loginMp: 1,
  fullXp: 5,          // puan + yorum
  fullMp: 2,
  scoreOnlyXp: 3,     // sadece puan
  scoreOnlyMp: 1,
  textOnlyXp: 1,      // sadece yorum
  textOnlyMp: 0,
  reviewDailyMpCap: 10,  // yorumlardan günde en fazla (giriş MP'si hariç)
  codeCostMp: 100,       // 1 İndirim Kodu Hakkı
  // Haftalık sıralama (pazartesi 00:00 sıfırlamasında dağıtılır, yalnızca toplam XP'ye eklenir)
  weeklyMinXp: 15,       // haftalık sıralamaya girmek için o hafta en az bu kadar XP
  weeklyTop1Xp: 15,
  weeklyTop2Xp: 10,
  weeklyTop3Xp: 5,
};
// Her alan için izin verilen aralık (admin yanlışlıkla uçuk değer giremesin)
const ECON_LIMITS = {
  loginXp: [0, 100], loginMp: [0, 100],
  fullXp: [0, 100], fullMp: [0, 100],
  scoreOnlyXp: [0, 100], scoreOnlyMp: [0, 100],
  textOnlyXp: [0, 100], textOnlyMp: [0, 100],
  reviewDailyMpCap: [0, 1000],
  codeCostMp: [1, 100000],
  weeklyMinXp: [0, 1000],
  weeklyTop1Xp: [0, 1000], weeklyTop2Xp: [0, 1000], weeklyTop3Xp: [0, 1000],
};

// MP sistemi açık mı? Kapalıyken (varsayılan) hiçbir kaynaktan MP verilmez ve kupon
// alınamaz; arayüz MP'yi "Yakında" olarak gösterir. Oranlar (yukarıdaki *Mp alanları)
// saklanır, anahtar açılınca o oranlarla kazanım başlar. Admin › Ekonomi'den açılır.
const MP_ENABLED_DEFAULT = false;

const ECON_REF_PATH = 'economyConfig/current';
const _econMem = { v: null, ts: 0 };
const ECON_MEM_TTL_MS = 60 * 1000;

async function getEcon(db, { fresh = false } = {}) {
  if (!fresh && _econMem.v && Date.now() - _econMem.ts < ECON_MEM_TTL_MS) return _econMem.v;
  let stored = {};
  try {
    const snap = await db.doc(ECON_REF_PATH).get();
    if (snap.exists) stored = snap.data() || {};
  } catch (e) {
    console.error('Ekonomi ayarı okunamadı, varsayılanlar kullanılıyor:', e.message);
  }
  const v = { ...ECON_DEFAULTS };
  for (const k of Object.keys(ECON_DEFAULTS)) {
    if (Number.isInteger(stored[k])) v[k] = stored[k];
  }
  v.mpEnabled = typeof stored.mpEnabled === 'boolean' ? stored.mpEnabled : MP_ENABLED_DEFAULT;
  _econMem.v = v; _econMem.ts = Date.now();
  return v;
}

// Kazanımda verilecek MP: sistem kapalıysa her zaman 0
const mpRate = (econ, key) => (econ.mpEnabled ? (econ[key] || 0) : 0);

// updateEconomyConfig kaydettikten sonra bellek önbelleğini tazeler
function setEconCache(v) { _econMem.v = v; _econMem.ts = Date.now(); }

module.exports = { ECON_DEFAULTS, ECON_LIMITS, ECON_REF_PATH, MP_ENABLED_DEFAULT, getEcon, setEconCache, mpRate };
