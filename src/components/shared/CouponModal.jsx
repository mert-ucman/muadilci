import { useEffect, useState } from 'react';
import { Modal, Btn } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { fetchActivePartners, claimCouponFn } from '@/lib/coupons';
import { codeRights } from '@/lib/gamification';

// "Kupon Al" akışı: anlaşmalı firmalar → seçilen firma için onay → verilen kod.
// Firmalar MP yetersiz olsa da her zaman listelenir (kullanıcı neye biriktirdiğini görsün).
export function CouponModal({ open, onClose, mp = 0, econ, onClaimed, onShowCoupons }) {
  const [partners, setPartners] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [selected, setSelected] = useState(null);   // onay adımındaki firma
  const [result, setResult] = useState(null);       // claimCoupon sonucu
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const cost = econ.codeCostMp;
  const rights = codeRights(mp, econ);
  const missing = Math.max(0, cost - mp);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setSelected(null); setResult(null); setError(''); setCopied(false); setLoadErr('');
    fetchActivePartners()
      .then((list) => { if (alive) setPartners(list.length || !import.meta.env.DEV ? list : DEMO_PARTNERS); })
      .catch(() => {
        if (!alive) return;
        // Yerel önizleme: kurallar/firmalar henüz canlıda yokken tasarım görülebilsin
        if (import.meta.env.DEV) { setPartners(DEMO_PARTNERS); return; }
        setPartners([]); setLoadErr('Firmalar yüklenemedi. Lütfen tekrar deneyin.');
      });
    return () => { alive = false; };
  }, [open]);

  const claim = async () => {
    if (selected?.demo) { setError('Bu bir önizleme örneği; gerçek kupon için admin panelinden firma eklenmeli.'); return; }
    setBusy(true); setError('');
    try {
      const r = await claimCouponFn({ partnerId: selected.id });
      setResult(r.data);
      onClaimed?.(r.data);
    } catch (e) {
      setError(e?.message || 'Kupon alınamadı. Lütfen tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(result.code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* izin yok */ }
  };

  const title = result ? 'Kuponun hazır' : selected ? 'Kuponu onayla' : 'Kupon Al';

  return (
    <Modal open={open} onClose={onClose} title={title} width="560px">
      <div style={{ fontFamily: F }}>
        {/* Bakiye şeridi */}
        {!result && (
          <div className="flex items-center justify-between gap-3 flex-wrap rounded-[12px] px-4 py-3 mb-4" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}` }}>
            <div className="text-[13px]" style={{ color: C.textMid }}>
              Bakiyen: <b style={{ color: C.text }}>{mp} MP</b> · <b style={{ color: rights > 0 ? C.green : C.textMid }}>{rights} kupon hakkı</b>
            </div>
            <div className="text-[12px] font-semibold" style={{ color: C.gold }}>{cost} MP = 1 İndirim Kodu Hakkı</div>
          </div>
        )}

        {/* 1) Firma listesi */}
        {!selected && !result && (
          <>
            {partners === null && <div className="text-[13px] py-8 text-center" style={{ color: C.textLight }}>Firmalar yükleniyor…</div>}
            {loadErr && <Notice>{loadErr}</Notice>}
            {partners && !partners.length && !loadErr && (
              <div className="text-[13px] py-8 text-center" style={{ color: C.textLight }}>
                Henüz anlaşmalı firma yok. Çok yakında burada olacak.
              </div>
            )}
            {partners && partners.length > 0 && (
              <div className="flex flex-col gap-3 max-h-[52vh] overflow-y-auto pr-1">
                {partners.map((p) => {
                  const inStock = (p.availableCount || 0) > 0;
                  return (
                    <div key={p.id} className="rounded-[14px] border p-4 flex gap-3 items-start" style={{ borderColor: C.border, background: C.card }}>
                      <PartnerLogo p={p} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="text-[15px] font-bold text-(--color-navy)">{p.name}</div>
                          {p.discountText && (
                            <div className="text-[12px] font-bold rounded-full px-[10px] py-[3px]" style={{ background: C.greenBg, color: C.green, border: `1px solid ${C.greenBorder}` }}>
                              {p.discountText}
                            </div>
                          )}
                        </div>
                        {p.description && <p className="text-[13px] mt-1 mb-0" style={{ color: C.textMid }}>{p.description}</p>}
                        <div className="flex items-center justify-between gap-2 flex-wrap mt-3">
                          <span className="text-[12px] font-semibold" style={{ color: inStock ? C.textLight : C.red }}>
                            {inStock ? 'Kod mevcut' : 'Kodlar tükendi'}
                          </span>
                          <Btn size="sm" disabled={!inStock} onClick={() => { setSelected(p); setError(''); }}>
                            Bu firmadan al
                          </Btn>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* 2) Onay */}
        {selected && !result && (
          <>
            <div className="rounded-[14px] border p-4 flex gap-3 items-center mb-4" style={{ borderColor: C.border }}>
              <PartnerLogo p={selected} />
              <div>
                <div className="text-[15px] font-bold text-(--color-navy)">{selected.name}</div>
                {selected.discountText && <div className="text-[13px] font-semibold" style={{ color: C.green }}>{selected.discountText}</div>}
              </div>
            </div>
            {missing > 0 ? (
              <Notice>Bu kupon için {cost} MP gerekiyor. {missing} MP daha biriktirmelisin.</Notice>
            ) : (
              <p className="text-[14px] mt-0 mb-4" style={{ color: C.text }}>
                Bakiyenden <b>{cost} MP</b> düşülecek ve sana tek kullanımlık bir indirim kodu verilecek.
                Kalan bakiye: <b>{mp - cost} MP</b>. Emin misin?
              </p>
            )}
            {error && <Notice>{error}</Notice>}
            <div className="flex gap-2 justify-end">
              <Btn variant="secondary" size="sm" disabled={busy} onClick={() => { setSelected(null); setError(''); }}>Geri dön</Btn>
              <Btn size="sm" disabled={busy || missing > 0} onClick={claim}>{busy ? 'Kod alınıyor…' : `${cost} MP harca ve kodu al`}</Btn>
            </div>
          </>
        )}

        {/* 3) Kod */}
        {result && (
          <>
            <p className="text-[13px] mt-0 mb-3" style={{ color: C.textMid }}>
              <b style={{ color: C.text }}>{result.partnerName}</b>{result.discountText ? ` · ${result.discountText}` : ''} için indirim kodun:
            </p>
            <div className="flex items-stretch gap-2 mb-4">
              <div className="flex-1 rounded-[12px] px-4 py-3 text-center text-[20px] font-black tracking-[.08em] select-all break-all"
                style={{ background: C.goldBg, border: `1px dashed ${C.gold}`, color: C.text, fontVariantNumeric: 'tabular-nums' }}>
                {result.code}
              </div>
              <Btn variant="secondary" onClick={copy} style={{ justifyContent: 'center' }}>{copied ? 'Kopyalandı' : 'Kopyala'}</Btn>
            </div>
            {result.howToUse && (
              <div className="rounded-[12px] px-4 py-3 mb-3 text-[13px] whitespace-pre-line" style={{ background: C.surface, color: C.textMid }}>
                <div className="font-bold mb-1" style={{ color: C.text }}>Nasıl kullanılır?</div>
                {result.howToUse}
              </div>
            )}
            {result.websiteUrl && /^https?:\/\//.test(result.websiteUrl) && (
              <a href={result.websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-[13px] font-semibold mb-3" style={{ color: C.gold }}>
                {result.partnerName} sitesine git →
              </a>
            )}
            <p className="text-[12px] mt-0 mb-4" style={{ color: C.textLight }}>
              {result.expiresAt && <><b style={{ color: C.text }}>Son kullanma: {new Date(result.expiresAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}</b>. </>}
              Kalan bakiyen: {result.mp} MP. Kodu Profil › Kuponlarım'da her zaman görebilirsin; kod çalışmazsa oradan talep gönderebilirsin.
            </p>
            <div className="flex gap-2 justify-end">
              <Btn variant="secondary" size="sm" onClick={() => { onClose(); onShowCoupons?.(); }}>Kuponlarım</Btn>
              <Btn size="sm" onClick={onClose}>Tamam</Btn>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// YALNIZCA geliştirme ortamında, gerçek firma yokken gösterilen örnek kartlar
const DEMO_PARTNERS = [
  { id: 'demo-1', demo: true, name: 'Örnek Parfümeri', discountText: '%15 indirim', description: 'Tüm muadil parfümlerde geçerli. (Yerel önizleme örneği)', availableCount: 12 },
  { id: 'demo-2', demo: true, name: 'Koku Atölyesi', discountText: '50 TL indirim', description: '500 TL ve üzeri siparişlerde. (Yerel önizleme örneği)', availableCount: 0 },
];

export function PartnerLogo({ p, size = 48 }) {
  return (
    <div className="rounded-[12px] shrink-0 overflow-hidden flex items-center justify-center font-black"
      style={{ width: size, height: size, background: C.surface, border: `1px solid ${C.border}`, color: C.gold, fontSize: size * 0.4 }}>
      {p.logoUrl
        ? <img src={p.logoUrl} alt={p.name} className="w-full h-full object-contain" />
        : (p.name || '?').charAt(0).toLocaleUpperCase('tr-TR')}
    </div>
  );
}

function Notice({ children }) {
  return (
    <div className="text-[12px] font-semibold rounded-lg px-3 py-2 mb-3" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>
      {children}
    </div>
  );
}
