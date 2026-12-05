// İndirim kuponları — client yardımcıları (bkz. functions/coupons.js)
import { getFunctions, httpsCallable } from 'firebase/functions';
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';

const fns = getFunctions(undefined, 'us-central1');

export const claimCouponFn = httpsCallable(fns, 'claimCoupon');
export const reportCouponCodeFn = httpsCallable(fns, 'reportCouponCode');
export const resolveCouponReportFn = httpsCallable(fns, 'resolveCouponReport');
export const savePartnerCodesFn = httpsCallable(fns, 'savePartnerCodes');
export const deletePartnerCodesFn = httpsCallable(fns, 'deletePartnerCodes');

export const REPORT_IMAGE_COUNT = 3;

const byOrderThenName = (a, b) => (a.order ?? 999) - (b.order ?? 999) || (a.name || '').localeCompare(b.name || '', 'tr');

// Kullanıcıya gösterilen aktif anlaşmalı firmalar (yalnızca kupon penceresi açılınca okunur)
export async function fetchActivePartners() {
  const s = await getDocs(query(collection(db, 'partners'), where('active', '==', true)));
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byOrderThenName);
}

const newestFirst = (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0);
const listen = (col, uid, cb) => onSnapshot(
  query(collection(db, col), where('userId', '==', uid)),
  (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort(newestFirst)),
  () => cb([]),
);
// Kullanıcının kuponları / talepleri (canlı — talep yanıtlanınca anında güncellenir)
export const listenMyClaims = (uid, cb) => listen('couponClaims', uid, cb);
export const listenMyCouponReports = (uid, cb) => listen('couponReports', uid, cb);

export const CLAIM_STATUS = {
  active: { label: 'Kullanılabilir', color: 'green' },
  reported: { label: 'Talep inceleniyor', color: 'orange' },
  refunded: { label: 'MP iade edildi', color: 'blue' },
  report_rejected: { label: 'Talep reddedildi', color: 'red' },
};
// Admin › Kullanıcılar: elle MP/XP ve hediye kupon (ikisi de Authenticator kodu ister)
export const adminAdjustBalanceFn = httpsCallable(fns, 'adminAdjustBalance');
export const adminGiftCouponFn = httpsCallable(fns, 'adminGiftCoupon');
