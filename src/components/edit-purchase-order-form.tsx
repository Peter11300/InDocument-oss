'use client';

import { Icon } from '@/components/ui/icon';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { PoBasicInfoCard, type PaymentTermOverride } from '@/components/po/basic-info-card';
import { FormError, type FormErrorState } from '@/components/po/form-error';
import { PoItemsTable } from '@/components/po/items-table';
import {
  AttachmentViewer,
  type AttachmentItem,
} from '@/components/po/attachment-viewer';
import {
  type PoItemRow,
  type PoSupplierLite,
} from '@/components/po/types';
import { computeAutoDueDate, isoDate, fromIsoDate } from '@/lib/po/auto-due-date';
import type { PaymentTermTypeInput } from '@/lib/schemas/purchase-order';
import { t } from '@/lib/i18n/zh-TW';
import { responseError } from '@/lib/api/client';

type Initial = {
  id: string;
  status: 'DRAFT' | 'PENDING_REVIEW' | 'CONFIRMED' | 'CANCELLED';
  orderNumber: string | null;
  orderDate: string;
  dueDate: string;
  /** 使用者手動改過到期日；false 的自動草稿確認時會依付款條件重算 */
  dueDateManual: boolean;
  invoiceNumber: string | null;
  supplierName: string;
  notes: string | null;
  taxRate: string;
  taxIncluded: boolean;
  paymentTermType: PaymentTermTypeInput | null;
  paymentTermDays: number | null;
  items: PoItemRow[];
};

export function EditPurchaseOrderForm({
  initial,
  suppliers,
  attachments = [],
}: {
  initial: Initial;
  suppliers: PoSupplierLite[];
  /** 進貨單附件（收據圖）；有附件時頁面切成左圖右表單的對照佈局 */
  attachments?: AttachmentItem[];
}) {
  const router = useRouter();
  const isDraft = initial.status === 'DRAFT' || initial.status === 'PENDING_REVIEW';

  const [supplierName, setSupplierName] = useState(initial.supplierName);
  const [orderDate, setOrderDate] = useState(initial.orderDate);
  const [dueDate, setDueDate] = useState(initial.dueDate);
  // 自動建立的草稿若沒被手動改過，確認時會依付款條件重算 → 預設顯示自動日期，畫面與存檔結果一致；
  // 其他情況沿用原值
  const [dueDateAuto, setDueDateAuto] = useState(
    initial.status === 'PENDING_REVIEW' && !initial.dueDateManual,
  );
  const [invoiceNumber, setInvoiceNumber] = useState(initial.invoiceNumber ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [taxRate, setTaxRate] = useState(initial.taxRate);
  const [taxIncluded, setTaxIncluded] = useState(initial.taxIncluded);
  const [items, setItems] = useState<PoItemRow[]>(initial.items);

  // 付款條件覆寫（沿用 PO 既有快照）
  const [termType, setTermType] = useState<PaymentTermOverride>(
    initial.paymentTermType ?? '',
  );
  const [termDays, setTermDays] = useState<number>(initial.paymentTermDays ?? 0);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<FormErrorState>(null);

  const matchedSupplier = useMemo(
    () =>
      suppliers.find(
        (s) => s.name.trim() === supplierName.trim() && supplierName.trim() !== '',
      ) ?? null,
    [suppliers, supplierName],
  );
  const willCreateNew = supplierName.trim() !== '' && !matchedSupplier;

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

  const submit = async (confirmDraft = false) => {
    setSubmitting(true);
    setError(null);

    const payload: Record<string, unknown> = {
      notes: notes || undefined,
      dueDate: dueDateAuto ? autoDueDate : dueDate,
      // 明講是否手動：勾「自動」的草稿確認時才會依最新付款條件重算
      dueDateManual: !dueDateAuto,
      invoiceNumber: invoiceNumber || null,
    };

    // 付款條件變更：明確送出（含設回 null 表示沿用廠商）
    const initialTerm = initial.paymentTermType ?? '';
    const initialDays = initial.paymentTermDays ?? 0;
    if (termType !== initialTerm || termDays !== initialDays) {
      payload.paymentTermType = termType === '' ? null : termType;
      payload.paymentTermDays = termType === '' ? null : termDays;
    }

    if (isDraft) {
      payload.supplierName = supplierName.trim();
      payload.orderDate = orderDate;
      payload.taxRate = taxRate;
      payload.taxIncluded = taxIncluded;
      payload.items = items
        .filter((it) => it.itemName.trim())
        .map((it) => ({
          itemCode: it.itemCode || undefined,
          itemName: it.itemName,
          unit: it.unit,
          quantity: it.quantity || '0',
          unitPrice: it.unitPrice || '0',
        }));
      if (confirmDraft) payload.confirmDraft = true;
    }

    try {
      const res = await fetch(`/api/purchase-orders/${initial.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError({ message: responseError(json, res.status) });
        setSubmitting(false);
        return;
      }
      router.push(`/purchase-orders/${initial.id}`);
      router.refresh();
    } catch {
      setError({ message: t.errors.network });
      setSubmitting(false);
    }
  };

  const actions = [
    { label: t.actions.cancel, variant: 'ghost' as const, onClick: () => router.back(), disabled: submitting },
    { label: submitting ? '處理中...' : '儲存修改', onClick: () => submit(false), disabled: submitting },
    ...(isDraft
      ? [{ label: '儲存並確認建立', onClick: () => submit(true), disabled: submitting }]
      : []),
  ];

  const hasAttachments = attachments.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {actions.map((a, i) => (
          <Button
            key={i}
            type="button"
            variant={a.variant ?? 'primary'}
            size="sm"
            onClick={a.onClick}
            disabled={a.disabled}
          >
            {a.label}
          </Button>
        ))}
      </div>

      {!isDraft && (
        <div className="rounded-md border-l-4 border-l-warning bg-warning-soft px-4 py-3 text-sm text-warning">
          <Icon name="alert" size="sm" className="inline-block align-text-bottom" /> 已確認的進貨單只能修改 <b>備註、到期日、發票號碼、付款條件</b>。
          如需修改金額或品項，請作廢後重建。所有變更會記錄在審計日誌中。
        </div>
      )}

      {/* 有附件時：左圖 sticky / 右表單；對齊 detail 頁布局，方便對著收據圖編輯 */}
      <div
        className={
          hasAttachments
            ? 'grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
            : 'flex flex-col gap-4'
        }
      >
        {hasAttachments && (
          <div className="lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
            <Card>
              <CardHeader>
                <CardTitle>
                  附件 {attachments.length > 1 ? `(${attachments.length})` : ''}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <AttachmentViewer attachments={attachments} />
              </CardContent>
            </Card>
          </div>
        )}

        <div className="flex flex-col gap-4">
          <PoBasicInfoCard
            supplierName={supplierName}
            onSupplierNameChange={setSupplierName}
            suppliers={suppliers}
            matchedSupplier={matchedSupplier}
            willCreateNew={willCreateNew}
            supplierDisabled={!isDraft}
            orderDate={orderDate}
            onOrderDateChange={setOrderDate}
            orderDateDisabled={!isDraft}
            termType={termType}
            onTermTypeChange={(v) => {
              setTermType(v);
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
            taxDisabled={!isDraft}
            notes={notes}
            onNotesChange={setNotes}
          />

          <PoItemsTable
            items={items}
            onChange={setItems}
            taxRate={taxRate}
            taxIncluded={taxIncluded}
            readOnly={!isDraft}
          />

          <FormError error={error} />
        </div>
      </div>
    </div>
  );
}
