// Herkese açık profil + gizlilik ayarları
// ----------------------------------------------------------------------------
// users/{uid}.privacy      → kullanıcının kendi seçimi (gizli belge)
// publicProfiles/{uid}     → herkese açık yansıma: privacy haritası + izin verilen alanlar
//
// Gizli belgeden gelen alanlar (hakkında, katılım tarihi, favoriler) herkese açık
// belgeye YALNIZCA ayar açıkken yazılır; kapatılınca silinir — yani gerçekten gizlenir.
// Listeler Firestore kuralıyla korunur (publicProfiles.privacy.lists == false ise
// sahibinden başkası okuyamaz). Seviye/rozet/değerlendirme ise profil sayfasında
// gizlenir (XP topluluk sıralamasında, yorumlar parfüm sayfalarında zaten herkese açık).
import { doc, getDoc, setDoc, deleteField } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export const PRIVACY_DEFAULTS = {
  bio: true,        // Hakkında yazısı
  joinedAt: true,   // Katılım tarihi
  level: true,      // Seviye ve XP
  badges: true,     // Başarımlar
  reviewCount: true, // Değerlendirme sayısı
  reviews: true,    // Yazılı değerlendirmeler (liste)
  lists: true,      // Parfüm listeleri
  favorites: false, // Favori parfümler (varsayılan gizli)
};

export const PRIVACY_ITEMS = [
  { k: 'bio', title: 'Hakkında yazısı', desc: 'Profiline yazdığın kısa tanıtım.' },
  { k: 'joinedAt', title: 'Katılım tarihi', desc: '"… tarihinden beri üye" bilgisi.' },
  { k: 'level', title: 'Seviye ve XP', desc: 'Seviyen, unvanın ve toplam XP\'n.', note: 'Topluluk sıralamasına girdiysen orada yine görünür.' },
  { k: 'badges', title: 'Başarımlar', desc: 'Kazandığın rozetler.' },
  { k: 'reviewCount', title: 'Değerlendirme sayısı', desc: 'Kaç değerlendirme yaptığını gösteren sayı.' },
  { k: 'reviews', title: 'Değerlendirmelerim', desc: 'Yazdığın değerlendirmelerin listesi (puanlar ve yorum metinleri).', note: 'Yorumların parfüm sayfalarında yine görünür.' },
  { k: 'lists', title: 'Parfüm listeleri', desc: 'Oluşturduğun listeler (yalnızca üyeler görebilir).', note: 'Kapalıyken paylaştığın liste bağlantıları da açılmaz.' },
  { k: 'favorites', title: 'Favori parfümler', desc: 'Favorilerine eklediğin orijinal ve muadil parfümler.' },
];

export const privacyOf = (data) => ({ ...PRIVACY_DEFAULTS, ...(data?.privacy || {}) });

// users belgesinin verisinden herkese açık alanları hesaplar (kapalı olanlar silinir)
export function publicFieldsFrom(uid, d) {
  const p = privacyOf(d);
  return {
    uid,
    privacy: p,
    bio: p.bio && d.bio ? d.bio : deleteField(),
    joinedAt: p.joinedAt && d.createdAt ? d.createdAt : deleteField(),
    favPerfumes: p.favorites ? (d.favPerfumes || []) : deleteField(),
    favMuadils: p.favorites ? (d.favMuadils || []) : deleteField(),
  };
}

// users verisi elde ise doğrudan, yoksa belgeyi okuyup herkese açık profile yansıtır
export async function syncPublicPrivacy(uid, data) {
  let d = data;
  if (!d) {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return;
    d = snap.data();
  }
  await setDoc(doc(db, 'publicProfiles', uid), publicFieldsFrom(uid, d), { merge: true });
}
