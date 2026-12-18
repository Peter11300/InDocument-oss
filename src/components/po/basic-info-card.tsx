'use client';

import { Icon } from '@/components/ui/icon';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { formatPaymentTerm } from '@/lib/i18n/zh-TW';
import type { PaymentTermTypeInput } from '@/lib/schemas/purchase-order';
import type { PoSupplierLite } from './types';
import { SupplierCombobox } from './supplier-combobox';

// '' = 沿用廠商主檔；其他值 = 本單覆寫
export type PaymentTermOverride = '' | PaymentTermTypeInput;

type Props = {
  supplierName: string;
  onSupplierNameChange: (v: string) => void;
  suppliers: PoSupplierLite[];
  matchedSupplier: PoSupplierLite | null;
  willCreateNew: boolean;
  supplierDisabled?: boolean;

  orderDate: string;
  onOrderDateChange: (v: string) => void;
  orderDateDisabled?: boolean;

  termType: PaymentTermOverride;
  onTermTypeChange: (v: PaymentTermOverride) => void;
  termDays: number;
  onTermDaysChange: (v: number) => void;
  effectiveTermType: PaymentTermTypeInput;
  effectiveTermDays: number;
  termOverridden: boolean;

  dueDate: string;
  dueDateAuto: boolean;
  autoDueDate: string;
  onDueDateChange: (v: string) => void;
  onDueDateAutoChange: (v: boolean) => void;

  invoiceNumber: string;
  onInvoiceNumberChange: (v: string) => void;

  taxRate: string;
  onTaxRateChange: (v: string) => void;
  taxIncluded: boolean;
  onTaxIncludedChange: (v: boolean) => void;
  taxDisabled?: boolean;

  notes: string;
  onNotesChange: (v: string) => void;
};

const fieldLabel = 'mb-1.5 block text-sm font-medium text-text-2';

export function PoBasicInfoCard(p: Props) {
  return (
    <Card>
      <CardContent className="grid grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-2 xl:grid-cols-3">
        <div>
          <label className={fieldLabel}>供應商</label>
          <SupplierCombobox
            value={p.supplierName}
            onChange={p.onSupplierNameChange}
            suppliers={p.suppliers}
            matchedSupplier={p.matchedSupplier}
            willCreateNew={p.willCreateNew}
            disabled={p.supplierDisabled}
          />
        </div>

        <div>
          <label className={fieldLabel}>進貨日期</label>
          <Input
            type="date"
            aria-label="進貨日期"
            value={p.orderDate}
            onChange={(e) => p.onOrderDateChange(e.target.value)}
            required
            disabled={p.orderDateDisabled}
          />
        </div>

        <div>
          <label className={fieldLabel}>
            本單付款條件
            {p.termOverridden && (
              <span className="ml-2 text-xs font-normal text-warning"><Icon name="alert" size="sm" className="inline-block align-text-bottom" /> 與廠商預設不同</span>
            )}
          </label>
          <div className="flex gap-2">
            <Select
              aria-label="本單付款條件"
              value={p.termType}
              onChange={(e) => p.onTermTypeChange(e.target.value as PaymentTermOverride)}
              className="min-w-0 flex-1"
            >
              <option value="">沿用廠商預設</option>
              <option value="CASH">現金（當天）</option>
              <option value="NET_DAYS">進貨後 N 天</option>
              <option value="EOM_NET_DAYS">月結 N 天</option>
              <option value="CUSTOM">自訂（手填到期日）</option>
            </Select>
            {(p.termType === 'NET_DAYS' || p.termType === 'EOM_NET_DAYS') && (
              <Input
                type="number"
                min={0}
                max={365}
                value={p.termDays}
                onChange={(e) => p.onTermDaysChange(Number(e.target.value || 0))}
                className="w-24"
                aria-label="天數"
              />
            )}
          </div>
          {p.matchedSupplier && (
            <p className="mt-1.5 text-xs text-text-3">
              廠商預設：
              {formatPaymentTerm(
                p.matchedSupplier.paymentTermType,
                p.matchedSupplier.paymentTermDays,
              )}
            </p>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-sm font-medium text-text-2">到期日</label>
            <label className="flex items-center gap-1 text-xs text-text-3">
              <input
                type="checkbox"
                checked={p.dueDateAuto}
                onChange={(e) => {
                  p.onDueDateAutoChange(e.target.checked);
                  if (!e.target.checked && !p.dueDate) p.onDueDateChange(p.autoDueDate);
                }}
                disabled={p.effectiveTermType === 'CUSTOM'}
                className="accent-[color:var(--brand)]"
              />
              自動計算
            </label>
          </div>
          <Input
            type="date"
            aria-label="到期日"
            value={p.dueDateAuto ? p.autoDueDate : p.dueDate || p.autoDueDate}
            onChange={(e) => {
              p.onDueDateAutoChange(false);
              p.onDueDateChange(e.target.value);
            }}
          />
          {p.dueDateAuto && p.effectiveTermType !== 'CUSTOM' && (
            <p className="mt-1.5 text-xs text-text-3">
              依「{formatPaymentTerm(p.effectiveTermType, p.effectiveTermDays)}」自動算出
            </p>
          )}
        </div>

        <div>
          <label className={fieldLabel}>發票號碼（選填）</label>
          <Input
            aria-label="發票號碼"
            value={p.invoiceNumber}
            onChange={(e) => p.onInvoiceNumberChange(e.target.value.toUpperCase())}
            placeholder="AB-12345678"
          />
        </div>

        <div>
          <label className={fieldLabel}>稅別</label>
          <Select
            aria-label="稅別"
            value={p.taxRate}
            onChange={(e) => p.onTaxRateChange(e.target.value)}
            disabled={p.taxDisabled}
          >
            <option value="0.05">應稅（5%）</option>
            <option value="0">免稅 / 零稅率</option>
          </Select>
        </div>

        <div>
          <label className={fieldLabel}>單價輸入方式</label>
          <Select
            aria-label="單價輸入方式"
            value={p.taxIncluded ? 'incl' : 'excl'}
            onChange={(e) => p.onTaxIncludedChange(e.target.value === 'incl')}
            disabled={p.taxDisabled}
          >
            <option value="excl">未稅單價</option>
            <option value="incl">含稅單價</option>
          </Select>
        </div>

        <div className="col-span-full">
          <label className={fieldLabel}>備註</label>
          <Input
            aria-label="備註"
            value={p.notes}
            onChange={(e) => p.onNotesChange(e.target.value)}
            placeholder="選填"
          />
        </div>
      </CardContent>
    </Card>
  );
}
