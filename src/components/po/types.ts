/**
 * 共用型別：建單 / 編輯表單共用的 client-side 狀態形狀。
 */

export type PoItemRow = {
  itemCode: string;
  itemName: string;
  unit: string;
  quantity: string;
  unitPrice: string;
};

export type PoPaymentRow = {
  id: string;             // local UI id
  amount: string;
  paidAt: string;
  paymentMethod: string;
  notes: string;
  clientRequestId: string;
};

export type PoSupplierLite = {
  id: string;
  name: string;
  taxId?: string | null;
  paymentTermType: string;
  paymentTermDays: number;
  lastUsedAt?: string | null; // ISO date 或 null；用於 combobox「最近使用」排序
};

export const blankItemRow = (): PoItemRow => ({
  itemCode: '',
  itemName: '',
  unit: '式',
  quantity: '1',
  unitPrice: '',
});

export const blankPaymentRow = (): PoPaymentRow => ({
  id: crypto.randomUUID(),
  amount: '',
  paidAt: new Date().toISOString().slice(0, 10),
  paymentMethod: '現金',
  notes: '',
  clientRequestId: crypto.randomUUID(),
});
