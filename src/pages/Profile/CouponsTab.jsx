import { useEffect, useRef, useState } from 'react';
import { Card, Badge, Btn, Modal } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { fileToResizedDataURL } from '@/utils/image';
import { uploadDataURL } from '@/lib/storage';
import { listenMyClaims, reportCouponCodeFn, CLAIM_STATUS, REPORT_IMAGE_COUNT } from '@/lib/coupons';
import { PartnerLogo } from '@/components/shared/CouponModal';
import { codeRights, MP_SOON_TEXT } from '@/lib/gamification';
import { SoonPill } from '@/components/shared/SoonPill';
import { Gift } from 'lucide-react';

const fmtDate = (ts) => (ts?.toDate ? ts.toDate().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

// Profil › Kuponlarım — bakiye + "Kupon Al" (her zaman), alınan kodlar + "Kod çalışmadı" talebi
export function CouponsTab({ userId, sm, mp = 0, econ, onOpenCouponModal, onShowRequests }) {
  const [claims, setClaims] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [reportFor, setReportFor] = useState(null);

  useEffect(() => listenMyClaims(userId, setClaims), [userId]);

  const copy = async (c) => {
    try { await navigator.clipboard.writeText(c.code); setCopiedId(c.id); setTimeout(() => setCopiedId(null), 2000); } catch { /* izin yok */ }
  };

  const rights = codeRights(mp, econ);

  return (
    <div className="flex flex-col gap-3" style={{ fontFamily: F }}>
      {/* MP sistemi kapalı: bakiye yerine "Yakında" notu, kupon alınamaz */}
      {!econ.mpEnabled ? (
        <div className="rounded-[14px]" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}`, padding: sm ? '12px 14px' : '14px 18px' }}>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="text-[11px] font-semibold uppercase tracking-[.05em]" style={{ color: C.gold }}>Muadilci Puanı</div>
            <SoonPill />
          </div>
          <p className="text-[13px] leading-[1.55] mt-2 mb-0" style={{ color: C.textMid }}>{MP_SOON_TEXT}</p>
        </div>
      ) : (
      /* Bakiye şeridi — kupon alınmış olsa da her zaman görünür */
      <div className="flex items-center justify-between gap-3 flex-wrap rounded-[14px]"
        style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}`, padding: sm ? '12px 14px' : '14px 18px' }}>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[.05em]" style={{ color: C.gold }}>Muadilci Puanı</div>
          <div className="text-[20px] font-black text-(--color-navy)" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {mp} <span className="text-[12px] font-semibold text-(--color-text-light)">MP</span>
          </div>
          <div className="text-[12px] font-semibold mt-[2px]" style={{ color: rights > 0 ? C.green : C.textLight }}>
            {rights > 0 ? `${rights} indirim kodu hakkın var` : `${econ.codeCostMp} MP = 1 İndirim Kodu Hakkı`}
          </div>
        </div>
        <Btn size="sm" onClick={onOpenCouponModal}>Kupon Al</Btn>
      </div>
      )}

      {claims === null && <div className="text-center py-10 text-[13px]" style={{ color: C.textLight }}>Yükleniyor…</div>}
      {claims && !claims.length && (
        <div className="text-center text-[13px]" style={{ padding: sm ? '32px 20px' : '48px', color: C.textLight }}>
          {econ.mpEnabled ? 'Henüz kupon almadın.' : 'Henüz kuponun yok.'}
        </div>
      )}
      {(claims || []).map((c) => {
        if (c.gift) return <GiftCouponCard key={c.id} c={c} sm={sm} copied={copiedId === c.id} onCopy={() => copy(c)} />;
        const st = CLAIM_STATUS[c.status] || CLAIM_STATUS.active;
        const usable = c.status === 'active' || c.status === 'report_rejected';
        return (
          <Card key={c.id} style={{ padding: sm ? '14px 16px' : '18px 22px' }}>
            <div className="flex gap-3 items-start">
              <PartnerLogo p={{ name: c.partnerName, logoUrl: c.partnerLogo }} size={44} />
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-center gap-2 flex-wrap">
                  <span className="font-bold text-(--color-navy) text-[15px]">{c.partnerName}</span>
                  <Badge color={st.color}>{st.label}</Badge>
                </div>
                <div className="text-[12px] mt-[2px]" style={{ color: C.textLight }}>
                  {c.discountText ? `${c.discountText} · ` : ''}{fmtDate(c.createdAt)} · {c.costMp} MP
                  {c.expiresAt && (
                    <span style={{ color: usable && c.expiresAt.toMillis() < Date.now() ? C.red : C.textLight }}>
                      {' · '}Son kullanma: {fmtDate(c.expiresAt)}{usable && c.expiresAt.toMillis() < Date.now() ? ' (süresi doldu)' : ''}
                    </span>
                  )}
                </div>
                <div className="flex items-stretch gap-2 mt-3 flex-wrap">
                  <div className="flex-1 min-w-[160px] rounded-[10px] px-3 py-2 text-[16px] font-black tracking-[.06em] select-all break-all"
                    style={{ background: C.goldBg, border: `1px dashed ${C.goldBorder}`, color: usable ? C.text : C.textLight, textDecoration: c.status === 'refunded' ? 'line-through' : 'none' }}>
                    {c.code}
                  </div>
                  {usable && <Btn variant="secondary" size="sm" onClick={() => copy(c)}>{copiedId === c.id ? 'Kopyalandı' : 'Kopyala'}</Btn>}
                </div>
                {c.howToUse && usable && (
                  <div className="text-[12px] mt-2 whitespace-pre-line" style={{ color: C.textMid }}>{c.howToUse}</div>
                )}
                <div className="flex gap-3 items-center flex-wrap mt-3">
                  {c.websiteUrl && /^https?:\/\//.test(c.websiteUrl) && usable && (
                    <a href={c.websiteUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold" style={{ color: C.gold }}>Siteye git →</a>
                  )}
                  {c.status === 'active' && (
                    <button onClick={() => setReportFor(c)} className="bg-transparent border-0 p-0 cursor-pointer text-[12px] font-semibold underline" style={{ color: C.red, fontFamily: F }}>
                      Kod çalışmadı
                    </button>
                  )}
                  {(c.status === 'reported' || c.status === 'refunded' || c.status === 'report_rejected') && (
                    <button onClick={onShowRequests} className="bg-transparent border-0 p-0 cursor-pointer text-[12px] font-semibold underline" style={{ color: C.textMid, fontFamily: F }}>
                      Talebi gör
                    </button>
                  )}
                </div>
              </div>
            </div>
          </Card>
        );
      })}

      <ReportModal claim={reportFor} userId={userId} onClose={() => setReportFor(null)} onSent={onShowRequests} />
    </div>
  );
}

// Admin'in gönderdiği hediye kupon: koyu bilet başlığı + altın gövde. MP harcanmadığı için
// "Kod çalışmadı" talebi yok.
function GiftCouponCard({ c, sm, copied, onCopy }) {
  const expired = c.expiresAt && c.expiresAt.toMillis() < Date.now();
  const pad = sm ? '14px 16px' : '18px 22px';
  return (
    <div className="rounded-[16px] overflow-hidden" style={{ border: `1px solid ${C.goldBorder}`, boxShadow: '0 6px 20px rgba(184,150,90,.18)', opacity: expired ? 0.7 : 1 }}>
      {/* Bilet başlığı */}
      <div className="flex items-center justify-between gap-2" style={{ background: `linear-gradient(120deg,${C.navy},${C.navyLight})`, padding: sm ? '9px 16px' : '10px 22px' }}>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center justify-center rounded-full w-[24px] h-[24px]" style={{ background: `linear-gradient(135deg,${C.gold},${C.goldLight})` }}>
            <Gift size={13} color="#fff" strokeWidth={2.4} />
          </span>
          <span className="text-[11px] font-bold uppercase tracking-[.14em]" style={{ color: C.goldLight }}>Hediye Kupon</span>
        </div>
        <span className="text-[11px] font-semibold" style={{ color: 'rgba(255,255,255,.65)' }}>Muadilci'den sana</span>
      </div>
      {/* Bilet delikleri: başlık ile gövde arasındaki kesik çizgi */}
      <div className="relative h-0" style={{ borderTop: `1px dashed ${C.goldBorder}` }}>
        <span className="absolute -left-[9px] -top-[9px] w-[18px] h-[18px] rounded-full" style={{ background: 'var(--color-bg, #faf9f7)', border: `1px solid ${C.goldBorder}` }} />
        <span className="absolute -right-[9px] -top-[9px] w-[18px] h-[18px] rounded-full" style={{ background: 'var(--color-bg, #faf9f7)', border: `1px solid ${C.goldBorder}` }} />
      </div>
      <div style={{ background: `linear-gradient(160deg,#fffdf9,${C.goldBg})`, padding: pad }}>
        <div className="flex gap-3 items-start">
          <PartnerLogo p={{ name: c.partnerName, logoUrl: c.partnerLogo }} size={44} />
          <div className="flex-1 min-w-0">
            <div className="font-bold text-(--color-navy) text-[15px]">{c.partnerName}</div>
            {c.discountText && <div className="text-[18px] font-black mt-[2px]" style={{ color: C.gold }}>{c.discountText}</div>}
            <div className="text-[12px] mt-[2px]" style={{ color: C.textLight }}>
              {fmtDate(c.createdAt)}
              {c.expiresAt && (
                <span style={{ color: expired ? C.red : C.textLight }}>
                  {' · '}Son kullanma: {fmtDate(c.expiresAt)}{expired ? ' (süresi doldu)' : ''}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-stretch gap-2 mt-3 flex-wrap">
          <div className="flex-1 min-w-[160px] rounded-[10px] px-3 py-2 text-[16px] font-black tracking-[.08em] select-all break-all"
            style={{ background: '#fff', border: `1.5px dashed ${C.gold}`, color: expired ? C.textLight : C.text }}>
            {c.code}
          </div>
          {!expired && <Btn size="sm" onClick={onCopy}>{copied ? 'Kopyalandı' : 'Kopyala'}</Btn>}
        </div>
        {c.websiteUrl && /^https?:\/\//.test(c.websiteUrl) && !expired && (
          <a href={c.websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-[12px] font-semibold mt-3" style={{ color: C.gold }}>Siteye git →</a>
        )}
      </div>
    </div>
  );
}

// "Kod çalışmadı" talebi: açıklama + 3 ekran görüntüsü (WebP'ye sıkıştırılır)
function ReportModal({ claim, userId, onClose, onSent }) {
  const [message, setMessage] = useState('');
  const [images, setImages] = useState([]);   // dataURL[]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const slotRef = useRef(0);

  useEffect(() => { if (claim) { setMessage(''); setImages([]); setError(''); } }, [claim?.id]);

  const pick = (i) => { slotRef.current = i; inputRef.current?.click(); };
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type?.startsWith('image/')) { setError('Sadece görsel yükleyebilirsin.'); return; }
    if (file.size > 15 * 1024 * 1024) { setError('Görsel 15MB sınırını aşıyor.'); return; }
    setError('');
    try {
      // Ekran görüntüsü okunaklı kalsın diye 1600px; WebP %80 → genelde 100–400KB
      const dataUrl = await fileToResizedDataURL(file, 1600, 0.8);
      setImages((prev) => { const next = [...prev]; next[slotRef.current] = dataUrl; return next; });
    } catch {
      setError('Görsel işlenemedi.');
    }
  };

  const ready = images.filter(Boolean).length === REPORT_IMAGE_COUNT;

  const send = async () => {
    setBusy(true); setError('');
    try {
      const urls = [];
      for (const img of images) urls.push(await uploadDataURL(img, `couponReports/${userId}`));
      await reportCouponCodeFn({ claimId: claim.id, message, images: urls });
      onClose();
      onSent?.();
    } catch (e) {
      setError(e?.message || 'Talep gönderilemedi. Lütfen tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!claim} onClose={busy ? () => {} : onClose} title="Kod çalışmadı" width="520px">
      {claim && (
        <div style={{ fontFamily: F }}>
          <p className="text-[13px] mt-0 mb-3" style={{ color: C.textMid }}>
            <b style={{ color: C.text }}>{claim.partnerName}</b> kodu (<b>{claim.code}</b>) çalışmadıysa durumu anlatıp
            <b> {REPORT_IMAGE_COUNT} ekran görüntüsü</b> ekle. Talebin admin tarafından incelenir; onaylanırsa
            <b> {claim.costMp} MP</b> hesabına iade edilir. Yanıtı Profil › Taleplerim'de görürsün.
          </p>
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} rows={3}
            placeholder="Ne oldu? (ör. ödeme sayfasında 'geçersiz kod' uyarısı çıktı)"
            className="w-full rounded-lg px-3 py-2 text-[13px] outline-none resize-none box-border mb-3"
            style={{ border: `1px solid ${C.border}`, color: C.text, fontFamily: F }} />
          <input ref={inputRef} type="file" accept="image/*" onChange={onFile} className="hidden" />
          <div className="grid grid-cols-3 gap-2 mb-3">
            {Array.from({ length: REPORT_IMAGE_COUNT }).map((_, i) => (
              <button key={i} type="button" onClick={() => pick(i)} disabled={busy}
                className="relative rounded-[10px] overflow-hidden cursor-pointer flex items-center justify-center text-[12px] font-semibold"
                style={{ aspectRatio: '3/4', border: `1px dashed ${images[i] ? C.gold : C.border}`, background: C.surface, color: C.textLight, fontFamily: F }}>
                {images[i]
                  ? <img src={images[i]} alt={`Kanıt ${i + 1}`} className="w-full h-full object-cover" />
                  : <span>{i + 1}. görsel<br />ekle</span>}
              </button>
            ))}
          </div>
          <div className="text-[11px] mb-3" style={{ color: C.textLight }}>
            Görseller yüklenmeden önce sıkıştırılır ve WebP'ye çevrilir. Yalnızca sen ve admin görebilir.
          </div>
          {error && <div className="text-[12px] font-semibold rounded-lg px-3 py-2 mb-3" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>{error}</div>}
          <div className="flex gap-2 justify-end">
            <Btn variant="secondary" size="sm" disabled={busy} onClick={onClose}>Vazgeç</Btn>
            <Btn variant="danger" size="sm" disabled={!ready || busy} onClick={send}>
              {busy ? 'Gönderiliyor…' : ready ? 'Talebi gönder' : `${images.filter(Boolean).length}/${REPORT_IMAGE_COUNT} görsel`}
            </Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}
