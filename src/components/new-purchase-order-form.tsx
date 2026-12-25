'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Decimal from 'decimal.js';
import { Button } from '@/components/ui/button';
import { PoBasicInfoCard } from '@/components/po/basic-info-card';
import { FormError, type FormErrorState } from '@/components/po/form-error';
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
import { responseError } from '@/lib/api/client';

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
  const [error, setError] = useState<FormErrorState>(null);
  /** 這份表單其實已經建好的那張單，和這次送出的內容不同 */
  const [existing, setExisting] = useState<{ id: string; asDraft: boolean } | null>(null);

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
  const { idRef, clear: clearDraft, renewId } = useFormDraft<FormDraft>(DRAFT_KEY, draft, (v) => {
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

  const submit = async (asDraft: boolean, another = false) => {
    setExisting(null);
    if (!supplierName.trim()) {
      setError({ message: '請輸入供應商名稱' });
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
      setError({ message: '至少要填一個品項' });
      return;
    }

    // 另外建一張：付款編號也要換，同一個編號只能記一次
    const rows = another ? payments.map((p) => ({ ...p, clientRequestId: crypto.randomUUID() })) : payments;
    if (another) {
      renewId();
      setPayments(rows);
    }
    const cleanPayments = rows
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
          clientRequestId: idRef.current,
          ...(cleanPayments.length > 0 && { initialPayments: cleanPayments }),
          ...(termType !== '' && {
            paymentTermType: termType,
            paymentTermDays: termDays,
          }),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError({ message: responseError(json, res.status) });
        if (json.error?.code === 'ALREADY_CREATED') setExisting({ id: json.error.details.id, asDraft });
        setSubmitting(false);
        return;
      }
      clearDraft();
      // 重送不能說「已建立」：暫存還原出來的舊單再送一次，使用者會以為多了一張
      if (json.data.idempotent) toast.info(`這張單先前已經建好（${json.data.orderNumber}），沒有再建一張`);
      else toast.success(asDraft ? '草稿已儲存' : `進貨單已建立${cleanPayments.length > 0 ? `（含 ${cleanPayments.length} 筆付款）` : ''}`);
      router.push(asDraft ? '/purchase-orders?tab=draft' : '/payables');
      router.refresh();
    } catch {
      setError({ message: t.errors.network });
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

      <FormError error={error}>
        {existing && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Link href={`/purchase-orders/${existing.id}`} className="inline-flex min-h-11 items-center underline">
              查看那張單
            </Link>
            <Button type="button" variant="secondary" size="sm" onClick={() => submit(existing.asDraft, true)}>
              另外建一張
            </Button>
          </div>
        )}
      </FormError>
    </div>
  );
}
