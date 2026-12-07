import { C } from '@/constants/theme';

// Erişilebilir aç/kapa anahtarı
export function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative shrink-0 rounded-full border-0 p-0 transition-colors duration-200"
      style={{ width: 46, height: 26, cursor: disabled ? 'wait' : 'pointer', background: on ? `linear-gradient(135deg,${C.gold},${C.goldLight})` : '#d9d5ce', boxShadow: on ? '0 2px 8px rgba(184,150,90,.35)' : 'inset 0 1px 2px rgba(0,0,0,.08)' }}>
      <span className="absolute top-[3px] rounded-full bg-white transition-all duration-200"
        style={{ left: on ? 23 : 3, width: 20, height: 20, boxShadow: '0 1px 3px rgba(0,0,0,.25)' }} />
    </button>
  );
}
