import { useEffect, useState } from 'react';
import { Modal, Btn } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { BADGES, previewReviewDeletionFn } from '@/lib/gamification';
import { useData } from '@/contexts/DataContext';

const KIND_LABEL = { full: 'Puan + yorum', scoreOnly: 'Sadece puan', textOnly: 'Sadece yorum' };

// Değerlendirme silme: kullanıcı önce neyi kaybedeceğini görür; bakiyesi (MP/XP)
// yetiyorsa yorum ANINDA ve kalıcı olarak silinir. Bakiye kontrolü ve düşme
// sunucuda tek işlemde yapılır (deleteMyReview); arayüzdeki kontrol yalnızca bilgi içindir.
export function ReviewDeletionModal({ reviewId, open, onClose, onDeleted }) {
  const { deleteComment } = useData();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !reviewId) return;
    let alive = true;
    setPreview(null); setError(''); setLoading(true);
    previewReviewDeletionFn({ reviewId })
      .then((r) => { if (alive) setPreview(r.data); })
      .catch((e) => { if (alive) setError(e?.message || 'Bilgiler alınamadı. Lütfen tekrar deneyin.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, reviewId]);

  const remove = async () => {
    setSending(true); setError('');
    try {
      // Önce sil, sonra haber ver. (DİKKAT: `onDeleted?.(await ...)` yazılırsa ve
      // onDeleted verilmemişse — ör. Profil — argüman hiç değerlendirilmez, silme çalışmaz.)
      const result = await deleteComment(reviewId);
      onDeleted?.(result);
      onClose();
    } catch (e) {
      setError(e?.message || 'Değerlendirme silinemedi. Lütfen tekrar deneyin.');
    } finally {
      setSending(false);
    }
  };

  const p = preview;
  const costs = p && (p.xp > 0 || p.mp > 0);
  const blocked = p && !p.canAfford;
  // MP sistemi kapalıyken yorumlardan MP alınmadığı için MP satırları hiç görünmez
  const unit = p && p.mp > 0 ? 'XP ve MP' : 'XP';

  return (
    <Modal open={open} onClose={onClose} title="Değerlendirmeyi sil" width="460px">
      <div style={{ fontFamily: F }}>
        {loading && <div className="text-[13px] py-6 text-center" style={{ color: C.textLight }}>Hesaplanıyor…</div>}

        {p && (
          <>
            <p className="text-[13px] mt-0 mb-3" style={{ color: C.textMid }}>
              Değerlendirmen kalıcı olarak silinir ve geri alınamaz.
              {costs && ` Bu değerlendirmeden kazandığın ${unit} hesabından geri düşülür.`}
            </p>

            {(costs || p.countDrops || p.noRewardOnRewrite) && (
              <div className="rounded-[12px] border px-4 py-3 mb-3" style={{ borderColor: C.redBorder, background: C.redBg }}>
                <div className="text-[11px] font-bold uppercase tracking-[.05em] mb-2" style={{ color: C.red }}>Etkilenecekler</div>
                <ul className="m-0 pl-4 text-[13px] flex flex-col gap-1" style={{ color: C.text }}>
                  {costs && p.kind && <li>Değerlendirme türü: <b>{KIND_LABEL[p.kind]}</b></li>}
                  {p.xp > 0 && <li><b>-{p.xp} XP</b> (toplam XP)</li>}
                  {p.weeklyXp > 0 && <li><b>-{p.weeklyXp} XP</b> haftalık sıralamadan</li>}
                  {p.mp > 0 && <li><b>-{p.mp} MP</b></li>}
                  {p.countDrops && <li>Onaylı değerlendirme sayın 1 azalır</li>}
                  {p.badgesLost.length > 0 && (
                    <li>Kaybedilecek rozet{p.badgesLost.length > 1 ? 'ler' : ''}: <b>{p.badgesLost.map((id) => BADGES[id]?.label || id).join(', ')}</b></li>
                  )}
                  {p.noRewardOnRewrite && <li>Bu muadile yeniden değerlendirme yazarsan <b>tekrar ödül kazanmazsın</b></li>}
                </ul>
              </div>
            )}

            {costs && (
              <div className="text-[12px] mb-3" style={{ color: C.textMid }}>
                Bakiyen: <b>{p.balance.xp} XP</b>{p.mp > 0 && <> · <b>{p.balance.mp} MP</b></>}
              </div>
            )}

            {blocked && (
              <Notice>Bakiyen yetersiz: bu değerlendirmeyi silebilmek için en az {p.mp > 0 ? `${p.mp} MP ve ` : ''}{p.xp} XP gerekiyor.</Notice>
            )}
          </>
        )}

        {error && <Notice>{error}</Notice>}

        <div className="flex gap-2 justify-end">
          <Btn variant="secondary" size="sm" onClick={onClose} disabled={sending}>Vazgeç</Btn>
          <Btn variant="danger" size="sm" onClick={remove} disabled={!p || blocked || sending}>
            {sending ? 'Siliniyor…' : 'Kalıcı olarak sil'}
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
