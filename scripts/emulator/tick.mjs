/**
 * scripts/emulator/tick.mjs — Emulator zamanlanmış fonksiyonları kendiliğinden çalıştırmaz.
 * Bu betik, canlıdaki cron'ların yerine geçer: her N saniyede bir ilgili fonksiyonu çağırır.
 * (v2 onSchedule fonksiyonları emulator'da "<ad>-0" HTTP uç noktası olarak açılır.)
 *
 *   awardMaturedReviewsCron → onay + 5 dk sonra ödül
 *   rebuildLeaderboardCron  → Topluluk sıralaması dosyası
 *
 * Kullanım: node scripts/emulator/tick.mjs [saniye=30]   (Ctrl+C ile durdur)
 */
const BASE = 'http://127.0.0.1:5001/muadilci-890e4/us-central1';
const JOBS = ['awardMaturedReviewsCron', 'rebuildLeaderboardCron'];
const everySec = Number(process.argv[2]) || 30;

async function tick() {
  for (const fn of JOBS) {
    try {
      const r = await fetch(`${BASE}/${fn}-0`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!r.ok) console.error(`✗ ${fn}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    } catch (e) {
      console.error(`✗ ${fn}: Functions emulator'a ulaşılamadı (${e.message})`);
    }
  }
  console.log(`${new Date().toLocaleTimeString('tr-TR')} · cron tetiklendi`);
}

tick();
setInterval(tick, everySec * 1000);
