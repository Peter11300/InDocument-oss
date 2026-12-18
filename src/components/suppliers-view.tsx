'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { SearchInput } from '@/components/ui/search-input';
import { Table, Thead, Tbody, Tr, Td } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Dialog } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Icon } from '@/components/ui/icon';
import { SortHeader, type SortState } from '@/components/ui/sortable-table';
import { formatPaymentTerm, t } from '@/lib/i18n/zh-TW';
import { useToast } from '@/components/ui/toast';
import { TaxIdLookupInput, type AutofillData } from '@/components/suppliers/tax-id-lookup-input';
import { SUPPLIER_CATEGORY_LABEL, type SupplierCategory } from '@/lib/schemas/supplier';
import { cn } from '@/lib/utils';

type Supplier = {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  taxId: string | null;
  paymentTermType: 'CASH' | 'NET_DAYS' | 'EOM_NET_DAYS' | 'CUSTOM';
  paymentTermDays: number;
  notes: string | null;
  orderCount: number;
  // v1.4 新欄位
  address: string | null;
  email: string | null;
  mobile: string | null;
  lineId: string | null;
  category: SupplierCategory | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
};

type FormState = {
  name: string;
  contactName: string;
  phone: string;
  taxId: string;
  paymentTermType: Supplier['paymentTermType'];
  paymentTermDays: string;
  notes: string;
  // v1.4
  address: string;
  email: string;
  mobile: string;
  lineId: string;
  category: SupplierCategory | '';
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
};

type SortKey =
  | 'name'
  | 'contactName'
  | 'phone'
  | 'taxId'
  | 'paymentTermType'
  | 'orderCount'
  | 'category';

const blankForm = (): FormState => ({
  name: '',
  contactName: '',
  phone: '',
  taxId: '',
  paymentTermType: 'CASH',
  paymentTermDays: '0',
  notes: '',
  address: '',
  email: '',
  mobile: '',
  lineId: '',
  category: '',
  bankName: '',
  bankAccountNumber: '',
  bankAccountName: '',
});

export function SuppliersView({ initial }: { initial: Supplier[] }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState<SortKey>>({ key: 'name', dir: 'asc' });
  /** 類別 filter：'ALL' = 全部、'NONE' = 未分類、SupplierCategory 枚舉值 */
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'NONE' | SupplierCategory>('ALL');

  /** 動態算每個類別有多少家（給 chip 顯示計數，已過濾掉 0 的不顯示） */
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: initial.length, NONE: 0 };
    for (const s of initial) {
      if (!s.category) counts.NONE = (counts.NONE ?? 0) + 1;
      else counts[s.category] = (counts[s.category] ?? 0) + 1;
    }
    return counts;
  }, [initial]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const arr = initial.filter((s) => {
      // 1. 類別 filter
      if (categoryFilter !== 'ALL') {
        if (categoryFilter === 'NONE' && s.category) return false;
        if (categoryFilter !== 'NONE' && s.category !== categoryFilter) return false;
      }
      // 2. 搜尋字串
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.contactName ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q) ||
        (s.mobile ?? '').toLowerCase().includes(q) ||
        (s.email ?? '').toLowerCase().includes(q) ||
        (s.taxId ?? '').toLowerCase().includes(q) ||
        (s.address ?? '').toLowerCase().includes(q) ||
        (s.lineId ?? '').toLowerCase().includes(q) ||
        (s.category ? SUPPLIER_CATEGORY_LABEL[s.category] : '').includes(q)
      );
    });
    if (sort.key) {
      arr.sort((a, b) => {
        const cmp = compareSuppliers(a, b, sort.key as SortKey);
        return sort.dir === 'desc' ? -cmp : cmp;
      });
    }
    return arr;
  }, [initial, query, sort, categoryFilter]);

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-0">
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <Icon name="search" className="text-text-3" />
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="搜尋供應商"
            className="min-h-11 min-w-0 flex-1 border-none bg-transparent p-0 text-sm text-text outline-none placeholder:text-text-muted"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清除搜尋"
              className="flex h-11 w-11 items-center justify-center rounded text-text-3 hover:bg-surface-2 hover:text-text"
            >
              <Icon name="x" size="sm" />
            </button>
          )}
          <Button size="sm" onClick={() => setShowAdd(true)} aria-label="新增供應商">
            <Icon name="plus" size="sm" />
            <span className="sm:hidden">新增</span>
            <span className="hidden sm:inline">新增供應商</span>
          </Button>
        </div>

        {/* 類別篩選 */}
        <div className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2 sm:px-5 sm:py-2.5">
          <CategoryChip
            label="全部"
            count={categoryCounts.ALL}
            active={categoryFilter === 'ALL'}
            onClick={() => setCategoryFilter('ALL')}
          />
          {(Object.keys(SUPPLIER_CATEGORY_LABEL) as SupplierCategory[])
            .filter((c) => (categoryCounts[c] ?? 0) > 0)
            .map((c) => (
              <CategoryChip
                key={c}
                label={SUPPLIER_CATEGORY_LABEL[c]}
                count={categoryCounts[c] ?? 0}
                tone={categoryTone(c)}
                active={categoryFilter === c}
                onClick={() => setCategoryFilter(c)}
              />
            ))}
          {categoryCounts.NONE > 0 && (
            <CategoryChip
              label="未分類"
              count={categoryCounts.NONE}
              active={categoryFilter === 'NONE'}
              onClick={() => setCategoryFilter('NONE')}
            />
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-text-3">尚無符合的供應商</div>
        ) : (
          <>
            {/* 桌機版：表格 */}
            <div className="hidden xl:block">
              <Table>
                <Thead>
                  <Tr>
                    <SortHeader<SortKey> label="名稱" sortKey="name" sort={sort} setSort={setSort} className="pl-5" />
                    <SortHeader<SortKey> label="類別" sortKey="category" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="聯絡人" sortKey="contactName" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="電話" sortKey="phone" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="統編" sortKey="taxId" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="付款條件" sortKey="paymentTermType" sort={sort} setSort={setSort} />
                    <SortHeader<SortKey> label="進貨次數" sortKey="orderCount" sort={sort} setSort={setSort} align="right" />
                    <th className="border-b border-border bg-surface-2 px-4 py-2.5" />
                  </Tr>
                </Thead>
                <Tbody>
                  {filtered.map((s) => (
                    <Tr key={s.id}>
                      <Td className="min-w-[170px] pl-5">
                        <div className="flex items-center gap-3">
                          <div className="avatar h-8 w-8 shrink-0 text-sm">{s.name[0]}</div>
                          <span className="font-semibold">{s.name}</span>
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap">
                        {s.category ? (
                          <Badge tone={categoryTone(s.category)}>{SUPPLIER_CATEGORY_LABEL[s.category]}</Badge>
                        ) : (
                          <span className="text-text-3">—</span>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-text-2">{s.contactName ?? '—'}</Td>
                      <Td className="num whitespace-nowrap text-text-2">{s.mobile ?? s.phone ?? '—'}</Td>
                      <Td className="mono whitespace-nowrap text-sm text-text-3">{s.taxId ?? '—'}</Td>
                      <Td className="whitespace-nowrap">
                        <Badge tone={termTone(s.paymentTermType)}>
                          {formatPaymentTerm(s.paymentTermType, s.paymentTermDays)}
                        </Badge>
                      </Td>
                      <Td className="num whitespace-nowrap text-right text-text-2">{s.orderCount}</Td>
                      <Td className="whitespace-nowrap">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                          <Icon name="edit" size="sm" />
                          編輯
                        </Button>
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>

            {/* 手機版：卡片列表 */}
            <ul className="divide-y divide-border xl:hidden">
              {filtered.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setEditing(s)}
                    className="block w-full px-4 py-3.5 text-left transition-colors hover:bg-surface-2 active:bg-surface-2"
                  >
                    <div className="mb-2 flex items-start gap-3">
                      <div className="avatar h-10 w-10 shrink-0 text-sm">{s.name[0]}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all text-base font-semibold text-text">{s.name}</span>
                          {s.category && (
                            <Badge tone={categoryTone(s.category)}>{SUPPLIER_CATEGORY_LABEL[s.category]}</Badge>
                          )}
                        </div>
                        {s.contactName && (
                          <div className="text-xs text-text-3">{s.contactName}</div>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-xs uppercase tracking-wider text-text-3">進貨</div>
                        <div className="num text-base font-semibold text-text">{s.orderCount}</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-x-4 gap-y-1 pl-[52px] text-xs sm:grid-cols-2">
                      {(s.mobile || s.phone) && (
                        <Field label="電話" value={s.mobile ?? s.phone ?? '—'} mono />
                      )}
                      {s.taxId && <Field label="統編" value={s.taxId} mono />}
                      <Field
                        label="付款"
                        value={formatPaymentTerm(s.paymentTermType, s.paymentTermDays)}
                      />
                      {s.email && <Field label="Email" value={s.email} truncate />}
                      {s.lineId && <Field label="LINE" value={s.lineId} mono />}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {showAdd && (
        <SupplierFormModal
          mode="create"
          onClose={() => setShowAdd(false)}
          onSaved={(msg) => {
            setShowAdd(false);
            toast.success(msg);
            router.refresh();
          }}
        />
      )}

      {editing && (
        <SupplierFormModal
          mode="edit"
          supplier={editing}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            toast.success(msg);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function compareSuppliers(a: Supplier, b: Supplier, key: SortKey): number {
  switch (key) {
    case 'name':
      return a.name.localeCompare(b.name, 'zh-Hant');
    case 'contactName':
      return (a.contactName ?? '').localeCompare(b.contactName ?? '', 'zh-Hant');
    case 'phone':
      return (a.phone ?? '').localeCompare(b.phone ?? '');
    case 'taxId':
      return (a.taxId ?? '').localeCompare(b.taxId ?? '');
    case 'paymentTermType':
      return a.paymentTermType.localeCompare(b.paymentTermType);
    case 'orderCount':
      return a.orderCount - b.orderCount;
    case 'category':
      return (a.category ?? 'ZZZ').localeCompare(b.category ?? 'ZZZ');
  }
}

function categoryTone(c: SupplierCategory): 'success' | 'info' | 'brand' | 'neutral' | 'warning' | 'danger' {
  switch (c) {
    case 'PRODUCE':
      return 'success'; // 蔬果 — 綠
    case 'SEAFOOD':
      return 'info'; // 海鮮 — 藍
    case 'MEAT':
      return 'danger'; // 肉品 — 紅
    case 'DRY_GOODS':
      return 'brand'; // 乾貨 — 棕（copper）
    case 'BEVERAGE':
      return 'warning'; // 飲料 — 黃
    case 'PACKAGING':
    case 'OTHER':
      return 'neutral';
  }
}

function termTone(type: Supplier['paymentTermType']): 'success' | 'info' | 'brand' | 'neutral' {
  switch (type) {
    case 'CASH':
      return 'success';
    case 'NET_DAYS':
      return 'info';
    case 'EOM_NET_DAYS':
      return 'brand';
    case 'CUSTOM':
      return 'neutral';
  }
}

type ModalProps = {
  mode: 'create' | 'edit';
  supplier?: Supplier;
  onClose: () => void;
  onSaved: (message: string) => void;
};

function SupplierFormModal({ mode, supplier, onClose, onSaved }: ModalProps) {
  const [form, setForm] = useState<FormState>(
    supplier
      ? {
          name: supplier.name,
          contactName: supplier.contactName ?? '',
          phone: supplier.phone ?? '',
          taxId: supplier.taxId ?? '',
          paymentTermType: supplier.paymentTermType,
          paymentTermDays: String(supplier.paymentTermDays),
          notes: supplier.notes ?? '',
          address: supplier.address ?? '',
          email: supplier.email ?? '',
          mobile: supplier.mobile ?? '',
          lineId: supplier.lineId ?? '',
          category: supplier.category ?? '',
          bankName: supplier.bankName ?? '',
          bankAccountNumber: supplier.bankAccountNumber ?? '',
          bankAccountName: supplier.bankAccountName ?? '',
        }
      : blankForm(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 銀行區塊預設摺疊：多數人不一定每次都要看
  const [showBank, setShowBank] = useState(
    !!(supplier?.bankName || supplier?.bankAccountNumber),
  );

  const update = (k: keyof FormState, v: string) =>
    setForm((prev) => ({ ...prev, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('請填寫名稱');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const body = {
        name: form.name.trim(),
        contactName: form.contactName || undefined,
        phone: form.phone || undefined,
        taxId: form.taxId || undefined,
        paymentTermType: form.paymentTermType,
        paymentTermDays: parseInt(form.paymentTermDays || '0', 10),
        notes: form.notes || undefined,
        address: form.address || undefined,
        email: form.email || undefined,
        mobile: form.mobile || undefined,
        lineId: form.lineId || undefined,
        category: form.category || undefined,
        bankName: form.bankName || undefined,
        bankAccountNumber: form.bankAccountNumber || undefined,
        bankAccountName: form.bankAccountName || undefined,
      };
      const url = mode === 'edit' && supplier ? `/api/suppliers/${supplier.id}` : '/api/suppliers';
      const method = mode === 'edit' ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? '儲存失敗');
        setSubmitting(false);
        return;
      }
      onSaved(mode === 'edit' ? '已更新供應商資料' : '已新增供應商');
    } catch {
      setError(t.errors.network);
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!supplier) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/suppliers/${supplier.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? '刪除失敗');
        setSubmitting(false);
        setConfirmDelete(false);
        return;
      }
      onSaved('已刪除供應商');
    } catch {
      setError(t.errors.network);
      setSubmitting(false);
    }
  };

  const showDays = form.paymentTermType === 'NET_DAYS' || form.paymentTermType === 'EOM_NET_DAYS';

  return (
    <Dialog
      open
      onClose={onClose}
      title={mode === 'edit' ? '編輯供應商' : '新增供應商'}
      maxWidth="sm:max-w-3xl"
      footer={
        <div className="flex flex-col items-stretch gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="order-2 sm:order-1">
            {mode === 'edit' && supplier && (
              !confirmDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  disabled={submitting}
                  className="text-danger"
                >
                  <Icon name="trash" size="sm" />
                  刪除
                </Button>
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-danger">確定刪除？</span>
                  <Button type="button" size="sm" variant="danger" onClick={handleDelete} disabled={submitting}>
                    確認
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmDelete(false)}
                    disabled={submitting}
                  >
                    取消
                  </Button>
                </div>
              )
            )}
          </div>
          <div className="order-1 flex gap-2 sm:order-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting} className="flex-1 sm:flex-none">
              取消
            </Button>
            <Button
              type="submit"
              form="supplier-form"
              disabled={submitting}
              className="flex-1 sm:flex-none"
            >
              {submitting ? '儲存中…' : mode === 'edit' ? '儲存變更' : '新增供應商'}
            </Button>
          </div>
        </div>
      }
    >
      <form id="supplier-form" onSubmit={handleSubmit} className="space-y-5">
        {/* ── 基本資訊 ─────────────────────────────────── */}
        <FormSection title="基本資訊">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>名稱 *</Label>
              <Input value={form.name} onChange={(e) => update('name', e.target.value)} required />
            </div>
            <div>
              <Label>商品類別</Label>
              <Select
                value={form.category}
                onChange={(e) => update('category', e.target.value)}
              >
                <option value="">— 未分類 —</option>
                {(Object.keys(SUPPLIER_CATEGORY_LABEL) as SupplierCategory[]).map((c) => (
                  <option key={c} value={c}>{SUPPLIER_CATEGORY_LABEL[c]}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label>統一編號</Label>
              <TaxIdLookupInput
                value={form.taxId}
                onChange={(v) => update('taxId', v)}
                onAutofill={(data: AutofillData) => {
                  // 已填過的欄位不覆蓋（user 資料優先）
                  setForm((prev) => ({
                    ...prev,
                    name: prev.name.trim() ? prev.name : data.name,
                    contactName:
                      prev.contactName.trim() || !data.responsibleName
                        ? prev.contactName
                        : data.responsibleName,
                    address: prev.address.trim() ? prev.address : (data.address ?? ''),
                  }));
                }}
                disabled={submitting}
              />
            </div>
          </div>
        </FormSection>

        {/* ── 聯絡方式 ─────────────────────────────────── */}
        <FormSection title="聯絡方式">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>聯絡人</Label>
              <Input value={form.contactName} onChange={(e) => update('contactName', e.target.value)} />
            </div>
            <div>
              <Label>LINE ID</Label>
              <Input value={form.lineId} onChange={(e) => update('lineId', e.target.value)} />
            </div>
            <div>
              <Label>電話（座機）</Label>
              <Input value={form.phone} onChange={(e) => update('phone', e.target.value)} />
            </div>
            <div>
              <Label>行動電話</Label>
              <Input value={form.mobile} onChange={(e) => update('mobile', e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <Label>Email</Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => update('email', e.target.value)}
                placeholder="contact@example.com"
              />
            </div>
            <div className="sm:col-span-2">
              <Label>地址</Label>
              <Input value={form.address} onChange={(e) => update('address', e.target.value)} />
            </div>
          </div>
        </FormSection>

        {/* ── 付款條件 ─────────────────────────────────── */}
        <FormSection title="付款條件">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label>條件類型</Label>
              <Select value={form.paymentTermType} onChange={(e) => update('paymentTermType', e.target.value)}>
                <option value="CASH">現金（貨到付現）</option>
                <option value="NET_DAYS">進貨後 N 天</option>
                <option value="EOM_NET_DAYS">月結 N 天</option>
                <option value="CUSTOM">自訂（建單時手填到期日）</option>
              </Select>
            </div>
            {showDays && (
              <div>
                <Label>天數</Label>
                <Input
                  type="number"
                  min={0}
                  max={365}
                  value={form.paymentTermDays}
                  onChange={(e) => update('paymentTermDays', e.target.value)}
                />
              </div>
            )}
          </div>
        </FormSection>

        {/* ── 銀行匯款資訊（可摺疊） ─────────────────── */}
        <FormSection
          title="銀行匯款資訊"
          collapsible
          defaultCollapsed={!showBank}
          onToggle={(open) => setShowBank(open)}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label>銀行名稱</Label>
              <Input
                value={form.bankName}
                onChange={(e) => update('bankName', e.target.value)}
                placeholder="例：玉山銀行(808)"
              />
            </div>
            <div>
              <Label>帳號</Label>
              <Input
                value={form.bankAccountNumber}
                onChange={(e) => update('bankAccountNumber', e.target.value)}
                className="mono"
              />
            </div>
            <div>
              <Label>戶名</Label>
              <Input
                value={form.bankAccountName}
                onChange={(e) => update('bankAccountName', e.target.value)}
                placeholder="與供應商名相同可留空"
              />
            </div>
          </div>
        </FormSection>

        {/* ── 其他備註 ─────────────────────────────────── */}
        <FormSection title="其他備註">
          <Input value={form.notes} onChange={(e) => update('notes', e.target.value)} />
        </FormSection>

        {error && (
          <div className="rounded-md border-l-4 border-l-danger bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}
      </form>
    </Dialog>
  );
}

// ── Filter chip ─────────────────────────────────────────

function CategoryChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  tone?: ReturnType<typeof categoryTone>;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors',
        active
          ? 'border-brand bg-brand text-brand-fg'
          : 'border-border bg-surface text-text-2 hover:border-border-strong hover:bg-surface-2 hover:text-text',
      )}
    >
      {label}
      <span className="mono num ml-1 text-xs opacity-70">{count}</span>
    </button>
  );
}

// ── Mobile card sub-components ──────────────────────────

function Field({
  label,
  value,
  mono,
  truncate,
}: {
  label: string;
  value: string;
  mono?: boolean;
  truncate?: boolean;
}) {
  return (
    <div className="flex min-w-0 gap-1.5">
      <span className="shrink-0 text-text-3">{label}</span>
      <span className={cn('min-w-0 text-text-2', mono && 'mono', truncate && 'truncate')}>
        {value}
      </span>
    </div>
  );
}

// ── Form sub-components ──────────────────────────────────

function Label({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-medium text-text-2">{children}</label>;
}

function FormSection({
  title,
  collapsible,
  defaultCollapsed,
  onToggle,
  children,
}: {
  title: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onToggle?: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(!defaultCollapsed);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    onToggle?.(next);
  };
  return (
    <fieldset className="rounded-md border border-border bg-surface-2 p-3">
      {collapsible ? (
        <button
          type="button"
          onClick={toggle}
          className="-m-1 mb-2 flex w-full items-center justify-between rounded p-1 text-left text-xs font-semibold uppercase tracking-wider text-text-3 hover:bg-surface-2"
        >
          <span>{title}</span>
          <span className="text-text-2">{open ? '▾' : '▸'}</span>
        </button>
      ) : (
        <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-text-3">{title}</legend>
      )}
      {open ? <div className="mt-2">{children}</div> : null}
    </fieldset>
  );
}
