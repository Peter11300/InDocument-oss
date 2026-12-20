'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { Button } from '@/components/ui/button';
import { PoBasicInfoCard } from '@/components/po/basic-info-card';
import { PoItemsTable } from '@/components/po/items-table';
import { PoPaymentRecordsCard } from '@/components/po/payment-records-card';
import {
  type PoItemRow,
  type PoPaymentRow,
  type PoSupplierLite,
  blankItemRow,
} from '@/components/po/types';
import { computeAutoDueDate, isoDate, fromIsoDate } from '@/lib/po/auto-due-date';
import { computePurchaseOrderTotals } from '@/lib/po/totals';
import { useFormDraft } from '@/lib/hooks/use-form-draft';
import { useToast } from '@/components/ui/toast';
import { t } from '@/lib/i18n/zh-TW';
import type { PaymentTermOverride } from '@/components/po/basic-info-card';
import type { PaymentTermTypeInput } from '@/lib/schemas/purchase-order';
import { getTaiwanDateIso } from '@/lib/taiwan-time';
import { numericInput } from '@/lib/calculations';

const DRAFT_KEY = 'indocument:new-po:v1';

type FormDraft = {
  supplierName: string;
  orderDate: string;
  dueDate: string;
  dueDateAuto: boolean;
  invoiceNumber: string;
  taxRate: string;
  taxIncluded: boolean;
  items: PoItemRow[];
  payments: PoPaymentRow[];
  notes: string;
  termType: PaymentTermOverride;
  termDays: number;
};

export function NewPurchaseOrderForm({ suppliers }: { suppliers: PoSupplierLite[] }) {
  const router = useRouter();
  const toast = useToast();
  const [supplierName, setSupplierName] = useState('');
  const [orderDate, setOrderDate] = useState(getTaiwanDateIso());
  const [dueDate, setDueDate] = useState('');
  const [dueDateAuto, setDueDateAuto] = useState(true);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [taxRate, setTaxRate] = useState('0.05');
  const [taxIncluded, setTaxIncluded] = useState(false);
  const [items, setItems] = useState<PoItemRow[]>([blankItemRow(), blankItemRow()]);
  const [payments, setPayments] = useState<PoPaymentRow[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 本單付款條件覆寫（'' = 沿用廠商主檔）
  const [termType, setTermType] = useState<PaymentTermOverride>('');
  const [termDays, setTermDays] = useState<number>(0);

  // 草稿暫存：所有表單狀態打包，斷網重整不掉資料
  const draft: FormDraft = {
    supplierName,
    orderDate,
    dueDate,
    dueDateAuto,
    invoiceNumber,
    taxRate,
    taxIncluded,
    items,
    payments,
    notes,
    termType,
    termDays,
  };
  const { clear: clearDraft } = useFormDraft<FormDraft>(DRAFT_KEY, draft, (v) => {
    setSupplierName(v.supplierName);
    setOrderDate(v.orderDate);
    setDueDate(v.dueDate);
    setDueDateAuto(v.dueDateAuto);
    setInvoiceNumber(v.invoiceNumber);
    setTaxRate(v.taxRate);
    setTaxIncluded(v.taxIncluded);
    setItems(v.items?.length ? v.items : [blankItemRow(), blankItemRow()]);
    setPayments(v.payments ?? []);
    setNotes(v.notes);
    setTermType(v.termType ?? '');
    setTermDays(v.termDays ?? 0);
  });

  const matchedSupplier = useMemo(
    () =>
      suppliers.find(
        (s) => s.name.trim() === supplierName.trim() && supplierName.trim() !== '',
      ) ?? null,
    [suppliers, supplierName],
  );
  const willCreateNew = supplierName.trim() !== '' && !matchedSupplier;

  const orderNumberPreview = useMemo(
    () => `P-${orderDate.replace(/-/g, '')}-XXX`,
    [orderDate],
  );

  // 實際採用的付款條件：覆寫值優先，否則用廠商主檔
  const effectiveTermType: PaymentTermTypeInput =
    termType !== '' ? termType : ((matchedSupplier?.paymentTermType as PaymentTermTypeInput) ?? 'CASH');
  const effectiveTermDays =
    termType !== '' ? termDays : matchedSupplier?.paymentTermDays ?? 0;
  const termOverridden =
    termType !== '' &&
    matchedSupplier !== null &&
    (termType !== matchedSupplier.paymentTermType ||
      termDays !== matchedSupplier.paymentTermDays);

  const autoDueDate = useMemo(() => {
    const d = computeAutoDueDate({
      orderDate: fromIsoDate(orderDate),
      paymentTermType: effectiveTermType,
      paymentTermDays: effectiveTermDays,
    });
    return d ? isoDate(d) : orderDate;
  }, [orderDate, effectiveTermType, effectiveTermDays]);

  const effectiveDueDate = dueDateAuto ? autoDueDate : dueDate || autoDueDate;

  // 即時計算總額（純展示，server 會重算）
  const calc = useMemo(() => {
    const validItems = items.filter(
      (it) => it.itemName.trim() && parseFloat(it.unitPrice || '0') > 0,
    );
    return computePurchaseOrderTotals({
      items: validItems.map((it) => ({ quantity: numericInput(it.quantity), unitPrice: numericInput(it.unitPrice) })),
      taxRate,
      taxIncluded,
    });
  }, [items, taxRate, taxIncluded]);

  const totalDecimal = useMemo(() => new Decimal(calc.total), [calc.total]);

  const submit = async (asDraft: boolean) => {
    if (!supplierName.trim()) {
      setError('請輸入供應商名稱');
      return;
    }
    const cleanItems = items
      .filter((it) => it.itemName.trim())
      .map((it) => ({
        itemCode: it.itemCode || undefined,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity || '0',
        unitPrice: it.unitPrice || '0',
      }));
    if (cleanItems.length === 0) {
      setError('至少要填一個品項');
      return;
    }

    const cleanPayments = payments
      .filter((p) => parseFloat(p.amount || '0') > 0)
      .map((p) => ({
        amount: p.amount,
        paidAt: p.paidAt,
        paymentMethod: p.paymentMethod || undefined,
        notes: p.notes || undefined,
        clientRequestId: p.clientRequestId,
      }));

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(matchedSupplier
            ? { supplierId: matchedSupplier.id }
            : { supplierName: supplierName.trim() }),
          orderDate,
          dueDate: effectiveDueDate,
          invoiceNumber: invoiceNumber || undefined,
          taxRate,
          taxIncluded,
          items: cleanItems,
          notes: notes || undefined,
          asDraft,
          ...(cleanPayments.length > 0 && { initialPayments: cleanPayments }),
          ...(termType !== '' && {
            paymentTermType: termType,
            paymentTermDays: termDays,
          }),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? '建立失敗');
        setSubmitting(false);
        return;
      }
      clearDraft();
      toast.success(asDraft ? '草稿已儲存' : `進貨單已建立${cleanPayments.length > 0 ? `（含 ${cleanPayments.length} 筆付款）` : ''}`);
      router.push(asDraft ? '/purchase-orders?tab=draft' : '/payables');
      router.refresh();
    } catch {
      setError(t.errors.network);
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-text-3">
          單號預覽：<span className="mono text-brand-soft-text">{orderNumberPreview}</span>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => submit(true)}
            loading={submitting}
          >
            儲存草稿
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => submit(false)}
            loading={submitting}
          >
            {submitting ? '處理中…' : '確認建立'}
          </Button>
        </div>
      </div>

      <PoBasicInfoCard
        supplierName={supplierName}
        onSupplierNameChange={setSupplierName}
        suppliers={suppliers}
        matchedSupplier={matchedSupplier}
        willCreateNew={willCreateNew}
        orderDate={orderDate}
        onOrderDateChange={setOrderDate}
        termType={termType}
        onTermTypeChange={(v) => {
          setTermType(v);
          // 切到 NET/EOM 時若 days = 0，給個合理預設
          if ((v === 'NET_DAYS' || v === 'EOM_NET_DAYS') && termDays === 0) {
            setTermDays(30);
          }
        }}
        termDays={termDays}
        onTermDaysChange={setTermDays}
        effectiveTermType={effectiveTermType}
        effectiveTermDays={effectiveTermDays}
        termOverridden={termOverridden}
        dueDate={dueDate}
        dueDateAuto={dueDateAuto}
        autoDueDate={autoDueDate}
        onDueDateChange={setDueDate}
        onDueDateAutoChange={setDueDateAuto}
        invoiceNumber={invoiceNumber}
        onInvoiceNumberChange={setInvoiceNumber}
        taxRate={taxRate}
        onTaxRateChange={setTaxRate}
        taxIncluded={taxIncluded}
        onTaxIncludedChange={setTaxIncluded}
        notes={notes}
        onNotesChange={setNotes}
      />

      <PoItemsTable
        items={items}
        onChange={setItems}
        taxRate={taxRate}
        taxIncluded={taxIncluded}
      />

      <PoPaymentRecordsCard
        payments={payments}
        onChange={setPayments}
        total={totalDecimal}
      />

      {error && (
        <div className="rounded-md border-l-4 border-l-danger bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}
    </div>
  );
}
