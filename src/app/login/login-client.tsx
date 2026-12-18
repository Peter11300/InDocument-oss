'use client';

import { useEffect, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';

const CAPABILITIES = [
  {
    index: '01',
    title: '應付帳款追蹤與到期預警',
    desc: '依供應商結帳條件自動推算到期日，逾期、本週到期與部分已付一目了然。',
  },
  {
    index: '02',
    title: '台灣電子發票 OCR 結構化建單',
    desc: '拍照上傳或 Google Drive 同步自動辨識統編、日期與金額，確認後即刻入帳。',
  },
  {
    index: '03',
    title: '批次過帳與完整稽核軌跡',
    desc: '支援單筆與多筆批次沖帳，所有建單、修改、付款與作廢操作皆留存不可篡改紀錄。',
  },
];

export function LoginClient({
  hasGoogle,
  demoEnabled,
  demoEmail,
}: {
  hasGoogle: boolean;
  demoEnabled: boolean;
  demoEmail: string;
}) {
  const inFlight = useRef(false);
  const [pending, setPending] = useState<'google' | 'demo' | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Back button from Google can restore a frozen page with the buttons still locked.
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        inFlight.current = false;
        setPending(null);
      }
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);

  async function login(provider: 'google' | 'demo') {
    if (inFlight.current) return; // double click must not start a second OAuth flow
    inFlight.current = true;
    setPending(provider);
    setFailed(false);
    try {
      // signIn resolves before navigation finishes; stay locked until we leave the page.
      await signIn(provider, { callbackUrl: '/payables' });
    } catch {
      inFlight.current = false;
      setPending(null);
      setFailed(true);
    }
  }

  return (
    <main className="grid min-h-screen bg-bg lg:grid-cols-12">
      {/* Left architectural overview column (desktop) */}
      <section className="hidden flex-col justify-between border-r border-border bg-rail p-10 lg:col-span-7 lg:flex xl:p-14">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-mark.svg?v=2" alt="" width="44" height="44" />
            <span className="text-2xl font-bold tracking-tight text-text">InDocument</span>
          </div>
          <span className="mono text-xs uppercase tracking-[0.14em] text-text-3">
            ACCOUNTS PAYABLE · OPERATIONS
          </span>
        </div>

        <div className="my-auto max-w-lg py-10">
          <p className="mono text-xs uppercase tracking-[0.14em] text-text-3">
            進貨與應付帳款作業平台
          </p>
          <h1 className="mt-3 text-3xl font-semibold leading-snug tracking-tight text-text">
            讓企業的進貨單據與付款節奏，
            <br />
            回到清楚可控的帳本上。
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-text-2">
            專為中小企業與門市設計的進貨應付帳款後台——整合供應商主檔、單據建檔、發票辨識審核與付款沖帳。
          </p>

          <ol className="mt-10 divide-y divide-border border-y border-border">
            {CAPABILITIES.map((c) => (
              <li key={c.index} className="flex items-start gap-4 py-4">
                <span className="mono pt-0.5 text-xs font-medium text-text-3">{c.index}</span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-text">{c.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-text-2">{c.desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex items-center justify-between border-t border-border pt-5 text-xs text-text-3">
          <span className="mono">InDocument · Open Source (AGPL-3.0)</span>
          <span>多租戶資料隔離 · Self-Hosted</span>
        </div>
      </section>

      {/* Right authentication panel */}
      <section className="flex flex-col items-center justify-center bg-surface px-6 py-12 lg:col-span-5 lg:px-12">
        <div className="w-full max-w-[360px]">
          {/* Mobile brand header */}
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-mark.svg?v=2" alt="" width="44" height="44" />
            <div>
              <div className="text-xl font-bold tracking-tight text-text">InDocument</div>
              <div className="text-xs text-text-3">進貨與應付帳款管理平台</div>
            </div>
          </div>

          <div className="border-b border-border pb-5">
            <h2 className="text-xl font-semibold tracking-tight text-text">登入工作區</h2>
            <p className="mt-1.5 text-sm text-text-2">
              登入您的進貨與應付帳款工作區。
            </p>
          </div>

          <div className="mt-6 space-y-3">
            {failed && (
              <p role="alert" className="text-sm text-danger">
                無法開啟登入頁，請再試一次。
              </p>
            )}
            {hasGoogle && (
              <Button
                variant="secondary"
                size="lg"
                className="h-11 w-full justify-center gap-2.5 font-medium"
                disabled={pending !== null}
                loading={pending === 'google'}
                onClick={() => login('google')}
              >
                <Icon
                  name="google"
                  size="md"
                  className="text-[#4285F4] [&]:stroke-none"
                />
                使用 Google 登入
              </Button>
            )}

            {demoEnabled && (
              <Button
                variant={hasGoogle ? 'ghost' : 'primary'}
                size="lg"
                disabled={pending !== null}
                loading={pending === 'demo'}
                className="h-11 w-full justify-center font-medium"
                onClick={() => login('demo')}
              >
                免帳號進入示範模式（{demoEmail}）
              </Button>
            )}
          </div>

          <div className="mt-6 rounded-md border border-border bg-bg p-3.5 text-xs leading-relaxed text-text-3">
            <div className="font-medium text-text-2">帳號與資料隱私</div>
            <p className="mt-1">
              登入僅驗證您的基本身分資訊；所有供應商、進貨單據與付款紀錄皆嚴格隔離，僅您本人可檢視。
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
