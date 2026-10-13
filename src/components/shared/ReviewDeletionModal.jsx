import { useEffect, useState } from 'react';
import { Modal, Btn } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { BADGES, previewReviewDeletionFn, requestReviewDeletionFn } from '@/lib/gamification';

const KIND_LABEL = { full: 'Puan + yorum', scoreOnly: 'Sadece puan', textOnly: 'Sadece yorum' };

// Yayınlanmış (ödüllü) değerlendirme doğrudan silinemez: kullanıcı önce neyi
// kaybedeceğini görür, bakiyesi yetiyorsa talep gönderir. Talep anında tutar
// bakiyeden ayrılır ve mod/admin onayı beklenir (red → iade).
export function ReviewDeletionModal({ reviewId, open, onClose, onRequested }) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !reviewId) return;
    let alive = true;
    setPreview(null); setError(''); setReason(''); setLoading(true);
    previewReviewDeletionFn({ reviewId })
      .then((r) => { if (alive) setPreview(r.data); })
      .catch((e) => { if (alive) setError(e?.message || 'Bilgiler alınamadı. Lütfen tekrar deneyin.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, reviewId]);

  const send = async () => {
    setSending(true); setError('');
    try {
      await requestReviewDeletionFn({ reviewId, reason });
      onRequested?.();
      onClose();
    } catch (e) {
      setError(e?.message || 'Talep gönderilemedi. Lütfen tekrar deneyin.');
    } finally {
      setSending(false);
    }
  };

  const p = preview;
  const blocked = p && (p.pendingRequest || !p.rewarded || !p.canAfford);

  return (
    <Modal open={open} onClose={onClose} title="Değerlendirme silme talebi" width="460px">
      <div style={{ fontFamily: F }}>
        {loading && <div className="text-[13px] py-6 text-center" style={{ color: C.textLight }}>Hesaplanıyor…</div>}

        {p && (
          <>
            <p className="text-[13px] mt-0 mb-3" style={{ color: C.textMid }}>
              Her değerlendirme topluluğa bir katkı sağlar. Katkını geri alırsan, bu değerlendirmenin bugünkü değeri kadar
              XP ve MP hesabından düşülür. Talebin moderatör onayından sonra uygulanır.
            </p>

            <div className="rounded-[12px] border px-4 py-3 mb-3" style={{ borderColor: C.redBorder, background: C.redBg }}>
              <div className="text-[11px] font-bold uppercase tracking-[.05em] mb-2" style={{ color: C.red }}>Etkilenecekler</div>
              <ul className="m-0 pl-4 text-[13px] flex flex-col gap-1" style={{ color: C.text }}>
                {p.kind && <li>Değerlendirme türü: <b>{KIND_LABEL[p.kind]}</b></li>}
                <li><b>-{p.xp} XP</b> (toplam XP)</li>
                {p.weeklyXp > 0 && <li><b>-{p.weeklyXp} XP</b> haftalık sıralamadan</li>}
                <li><b>-{p.mp} MP</b></li>
                <li>Onaylı değerlendirme sayın 1 azalır</li>
                {p.badgesLost.length > 0 && (
                  <li>Kaybedilecek rozet{p.badgesLost.length > 1 ? 'ler' : ''}: <b>{p.badgesLost.map((id) => BADGES[id]?.label || id).join(', ')}</b></li>
                )}
              </ul>
            </div>

            <div className="text-[12px] mb-3" style={{ color: C.textMid }}>
              Bakiyen: <b>{p.balance.xp} XP</b> · <b>{p.balance.mp} MP</b>
            </div>

            {p.pendingRequest && <Notice>Bu değerlendirme için zaten bekleyen bir silme talebin var.</Notice>}
            {!p.pendingRequest && !p.rewarded && <Notice>Değerlendirmenin ödülü henüz işlenmedi. Birkaç dakika sonra tekrar dene.</Notice>}
            {!p.pendingRequest && p.rewarded && !p.canAfford && (
              <Notice>Bakiyen yetersiz: bu değerlendirmeyi silebilmek için en az {p.xp} XP ve {p.mp} MP gerekiyor.</Notice>
            )}

            {!blocked && (
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Silme nedenin (opsiyonel)"
                maxLength={500}
                rows={2}
                className="w-full rounded-lg px-3 py-2 text-[13px] outline-none resize-none box-border mb-3"
                style={{ border: `1px solid ${C.border}`, color: C.text, fontFamily: F }}
              />
            )}
          </>
        )}

        {error && <Notice>{error}</Notice>}

        <div className="flex gap-2 justify-end">
          <Btn variant="secondary" size="sm" onClick={onClose} disabled={sending}>Vazgeç</Btn>
          <Btn variant="danger" size="sm" onClick={send} disabled={!p || blocked || sending}>
            {sending ? 'Gönderiliyor…' : 'Silme talebi gönder'}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

function Notice({ children }) {
  return (
    <div className="text-[12px] font-semibold rounded-lg px-3 py-2 mb-3" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>
      {children}
    </div>
  );
}
