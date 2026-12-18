'use client';

import { Icon } from '@/components/ui/icon';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

/**
 * 統一編號輸入 + 「查詢」按鈕。查詢成功時 callback onAutofill 餵商家資訊回填表單。
 *
 * 用法：
 *   <TaxIdLookupInput
 *     value={form.taxId}
 *     onChange={(v) => update('taxId', v)}
 *     onAutofill={(data) => {
 *       if (!form.name) update('name', data.name);
 *       if (!form.contactName && data.responsibleName) update('contactName', data.responsibleName);
 *     }}
 *   />
 */

export interface AutofillData {
  taxId: string;
  source: 'company' | 'business';
  name: string;
  responsibleName: string | null;
  address: string | null;
  status: string | null;
  capital: number | null;
  setupDate: string | null;
}

interface Props {
  value: string;
  onChange: (taxId: string) => void;
  onAutofill: (data: AutofillData) => void;
  disabled?: boolean;
}

type LookupState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'success'; data: AutofillData }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

export function TaxIdLookupInput({ value, onChange, onAutofill, disabled }: Props) {
  const [state, setState] = useState<LookupState>({ kind: 'idle' });

  // 8 碼數字才允許查（前端先擋，避免無謂 API call）
  const formatOk = /^\d{8}$/.test(value);

  async function handleLookup() {
    if (!formatOk) return;
    setState({ kind: 'loading' });
    try {
      const res = await fetch(`/api/lookup/tax-id?taxId=${encodeURIComponent(value)}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setState({ kind: 'error', message: json.error?.message ?? '查詢失敗' });
        return;
      }
      if (!json.data.found) {
        setState({ kind: 'not-found' });
        return;
      }
      const data = json.data as AutofillData;
      setState({ kind: 'success', data });
      onAutofill(data);
    } catch {
      setState({ kind: 'error', message: '網路錯誤' });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setState({ kind: 'idle' });
          }}
          placeholder="8 碼數字"
          maxLength={8}
          disabled={disabled}
          className="flex-1"
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleLookup}
          disabled={disabled || !formatOk || state.kind === 'loading'}
          title={!formatOk ? '請先填 8 碼數字' : '由經濟部商工登記公示資料 API 查詢'}
        >
          <Icon name={state.kind === 'loading' ? 'clock' : 'search'} size="sm" />
          {state.kind === 'loading' ? '查詢中…' : '查詢'}
        </Button>
      </div>

      {state.kind === 'success' && (
        <div className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-xs">
          <div className="font-semibold text-success">
            <Icon name="check" size="sm" className="inline-block align-text-bottom" /> 已自動回填{state.data.source === 'company' ? '（公司登記）' : '（商業登記）'}
          </div>
          <ul className="mt-1 space-y-0.5 text-text-2">
            <li><span className="text-text-3">名稱：</span>{state.data.name}</li>
            {state.data.responsibleName && (
              <li><span className="text-text-3">負責人：</span>{state.data.responsibleName}</li>
            )}
            {state.data.address && (
              <li><span className="text-text-3">地址：</span>{state.data.address}</li>
            )}
            {state.data.status && (
              <li><span className="text-text-3">狀態：</span>{state.data.status}</li>
            )}
            {state.data.setupDate && (
              <li><span className="text-text-3">設立：</span>{state.data.setupDate}</li>
            )}
          </ul>
        </div>
      )}

      {state.kind === 'not-found' && (
        <div className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
          找不到此統編資料（可能是新登記或資料未公開），請手動填寫
        </div>
      )}

      {state.kind === 'error' && (
        <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
          {state.message}
        </div>
      )}

      {value && !formatOk && state.kind === 'idle' && (
        <div className="text-xs text-text-3">統編需為 8 碼數字</div>
      )}
    </div>
  );
}
