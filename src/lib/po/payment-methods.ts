/**
 * 常用付款方式選項。datalist 給使用者快速選，但仍允許自由輸入。
 * 統一字串能讓未來「依付款方式分群統計」變得乾淨。
 */
export const PAYMENT_METHOD_SUGGESTIONS = [
  '現金',
  '銀行轉帳',
  '支票',
  '月結支票',
  'LINE Pay',
  '信用卡',
  '其他',
] as const;

export type PaymentTermLike = 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM';

/**
 * 根據付款條件推斷使用者最可能用的付款方式。
 *  - CASH         → 現金
 *  - NET_DAYS     → 銀行轉帳
 *  - EOM_NET_DAYS → 月結支票
 *  - 其他 / null   → 現金（最保守）
 */
export function inferPaymentMethod(termType: PaymentTermLike | null | undefined): string {
  switch (termType) {
    case 'CASH':
      return '現金';
    case 'NET_DAYS':
      return '銀行轉帳';
    case 'EOM_NET_DAYS':
      return '月結支票';
    default:
      return '現金';
  }
}
