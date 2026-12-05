// Geliştirici Notları — kullanıcıya gösterilen sürüm notları (en yeni en üstte).
// Şimdilik statik; ileride admin panelinden yönetilebilir. Metinler kullanıcı dilinde
// yazılır: teknik ayrıntı (fonksiyon adı, güvenlik önlemi vb.) buraya girmez.
//
// type: 'new' (Yeni) | 'improved' (İyileştirme) | 'fixed' (Düzeltme)
// highlight: true → sürümün öne çıkan maddesi (kartta büyük gösterilir)

export const NOTE_TYPES = {
  new: { label: 'Yeni', color: '#1f8a52', bg: '#eaf7ef', border: '#bfe6cf' },
  improved: { label: 'İyileştirme', color: '#2f6fd1', bg: '#ecf3fd', border: '#c7dbf7' },
  fixed: { label: 'Düzeltme', color: '#b7791f', bg: '#fdf5e6', border: '#f0dbb0' },
};

export const DEV_NOTES = [
  {
    id: '2026-12-05',
    date: '2026-12-05',
    title: 'Profilin artık senin kontrolünde',
    summary: 'Herkese açık profil baştan tasarlandı ve neyin görüneceğini artık sen seçiyorsun.',
    items: [
      { type: 'new', highlight: true, title: 'Gizlilik ayarları', text: 'Profil › Gizlilik sekmesinden hakkında yazını, katılım tarihini, seviyeni, başarımlarını, değerlendirmelerini, listelerini ve favorilerini tek tek açıp kapatabilirsin.' },
      { type: 'new', title: 'Yenilenen herkese açık profil', text: 'Profilini paylaştığında artık seviye halkası, istatistikler, başarımlar, son değerlendirmeler ve listeler sekmeli yeni bir düzende görünüyor.' },
      { type: 'new', title: 'Favorilerini paylaş', text: 'İstersen favori parfümlerini profilinde gösterebilirsin. Bu ayar varsayılan olarak kapalı.' },
      { type: 'new', title: 'Hediye kuponlar', text: 'Muadilci ekibinden sana özel hediye kupon gelebilir. Hediye kuponlar Kuponlarım sekmesinde özel bir tasarımla görünür ve MP harcamaz.' },
      { type: 'improved', title: 'Kuponlarım sekmesi', text: 'MP bakiyen ve Kupon Al butonu artık bu sekmede her zaman görünüyor.' },
      { type: 'improved', title: 'Yorum silerken adil hesap', text: 'Bir değerlendirmeyi silersen o değerlendirmeden ne kadar XP ve MP aldıysan tam o kadarı düşülür.' },
    ],
  },
  {
    id: '2026-12-04',
    date: '2026-12-04',
    title: 'Değerlendirmeni anında sil',
    summary: 'Silme talebi beklemek yok: değerlendirmeni dilediğin an kaldırabilirsin.',
    items: [
      { type: 'new', highlight: true, title: 'Anında silme', text: 'Değerlendirmeni silmek için artık onay beklemene gerek yok. Silme ekranında hesabından düşülecek XP/MP ve etkilenecek rozetler önceden gösterilir.' },
      { type: 'improved', title: 'Adil ödül', text: 'Aynı muadile sonradan yeniden yazdığın değerlendirme yayınlanır ama ikinci kez ödül kazandırmaz.' },
    ],
  },
  {
    id: '2026-10-13',
    date: '2026-10-13',
    title: 'Muadilci Puanı ve indirim kuponları',
    summary: 'Değerlendirmelerin artık gerçek indirime dönüşüyor.',
    items: [
      { type: 'new', highlight: true, title: 'İndirim kuponları', text: '100 MP = 1 İndirim Kodu Hakkı. Profilindeki Kupon Al butonundan anlaşmalı firmaların kodlarını alabilirsin.' },
      { type: 'new', title: '"Kod çalışmadı" bildirimi', text: 'Aldığın kod çalışmazsa ekran görüntüleriyle bildir; incelendikten sonra MP\'n iade edilir.' },
      { type: 'improved', title: 'Değerlendirme ödülleri', text: 'Puan + yorum, yalnızca puan ve yalnızca yorum için ayrı ödüller var. Form, hangisinde ne kazanacağını önceden söylüyor.' },
    ],
  },
  {
    id: '2026-10-03',
    date: '2026-10-03',
    title: 'Yeni profil ve 10 seviye',
    items: [
      { type: 'new', highlight: true, title: '10 seviyelik yolculuk', text: 'Yeni Burun\'dan Efsane Burun\'a uzanan 10 seviye. Profilinde bir sonraki seviyeye ne kadar kaldığını görebilirsin.' },
      { type: 'improved', title: 'Profil tasarımı', text: 'Profil başlığı, istatistik şeridi ve kartlar yenilendi; mobilde daha derli toplu.' },
    ],
  },
  {
    id: '2026-09-28',
    date: '2026-09-28',
    title: 'Başarımlar büyüdü',
    items: [
      { type: 'new', highlight: true, title: '13 başarım, 5 grup', text: 'Keşif, İz Sürücü, Ustalık, Prestij ve Efsanevi gruplarında 13 rozet seni bekliyor.' },
      { type: 'improved', title: 'Rozet görünümü', text: 'Rozetler yeniden çizildi; üzerine gelince hafifçe eğiliyorlar.' },
    ],
  },
  {
    id: '2026-08-29',
    date: '2026-08-29',
    title: 'Topluluk ve XP',
    items: [
      { type: 'new', highlight: true, title: 'XP, MP ve Topluluk sıralaması', text: 'Giriş yaptıkça ve değerlendirme yazdıkça XP ve MP kazan; haftalık ve tüm zamanlar sıralamasında yerini gör.' },
      { type: 'new', title: 'Haftanın Şampiyonu', text: 'Her pazartesi haftanın ilk üçü belirlenir ve şampiyon rozeti kazanır.' },
    ],
  },
  {
    id: '2026-08-27',
    date: '2026-08-27',
    title: 'Küçük ama kullanışlı',
    items: [
      { type: 'improved', title: 'Arama', text: 'Aradığın parfüm bulunamadığında artık açıkça söylüyoruz.' },
      { type: 'improved', title: 'Karşılaştırma ekranı', text: 'Marka ve ürün seçim listelerine arama kutusu eklendi.' },
      { type: 'new', title: 'Sosyal medya', text: 'Instagram, YouTube ve TikTok bağlantıları alt bilgiye ve mobil menüye eklendi.' },
    ],
  },
  {
    id: '2026-08-13',
    date: '2026-08-13',
    title: 'Değerlendirmek daha kolay',
    items: [
      { type: 'new', highlight: true, title: 'Önce yaz, sonra üye ol', text: 'Değerlendirme formunu üye olmadan doldurabilirsin; gönderirken giriş yapman yeterli, yazdıkların kaybolmaz.' },
      { type: 'improved', title: 'Yorum metni isteğe bağlı', text: 'Yalnızca puan vererek de değerlendirme yapabilirsin.' },
    ],
  },
  {
    id: '2026-08-06',
    date: '2026-08-06',
    title: 'Mobil düzeltmeler',
    items: [
      { type: 'fixed', title: 'Açılır listeler', text: 'Mobilde bir liste açıldığında sayfanın kendiliğinden yukarı kayması düzeltildi.' },
      { type: 'fixed', title: 'Yakınlaştırma', text: 'Dokunmatik cihazlarda bir alana dokununca ekranın kendiliğinden yakınlaşması engellendi.' },
    ],
  },
];

// Yakında — kesinleşmiş ama henüz yayınlanmamış işler (tarih verilmez)
export const COMING_SOON = [
  { title: 'Günün parfümü', text: 'Her gün 9 karttan birini seç, şanslıysan MP kazan.' },
  { title: 'Şampiyon rozeti profilde', text: 'Haftanın Şampiyonu olanlar profilinin en üstünde özel bir madalyonla görünecek.' },
  { title: 'Günün karşılaştırması', text: 'Her gün öne çıkan bir orijinal–muadil karşılaştırması geri geliyor.' },
];
