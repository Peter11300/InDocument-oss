'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, Thead, Tbody, Tr, Th, Td } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Skeleton } from '@/components/ui/skeleton';
import { formatTWD, formatDate } from '@/lib/i18n/zh-TW';
import { cn } from '@/lib/utils';

type DashboardData = {
  kpi: {
    thisMonthTotal: string;
    thisMonthCount: number;
    monthOverMonthPct: string | null;
    avgOrderAmount: string;
    apTotal: string;
    apOpenCount: number;
    dueSoonTotal: string;
    dueSoonCount: number;
  };
  monthly: { key: string; label: string; amount: string }[];
  supplierPie: { name: string; value: number }[];
  priceTrend: { item: string | null; data: { label: string; price: number | null }[] };
  upcoming: {
    id: string;
    orderNumber: string | null;
    supplierName: string;
    remaining: string;
    dueDate: string;
    daysLeft: number;
  }[];
};

// 圖表色階（透過 CSS 變數自動適配亮暗模式）
const CHART_SHADES = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
];

const TOOLTIP_STYLE = {
  backgroundColor: 'var(--surface)',
  border: '1px solid var(--border-strong)',
  borderRadius: 6,
  color: 'var(--text)',
  fontSize: 14,
  boxShadow: 'var(--shadow-md)',
};

export function DashboardView() {
  const { data, isLoading, error } = useQuery<DashboardData>({
    queryKey: ['dashboard'],
    queryFn: async () => {
      const res = await fetch('/api/dashboard');
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? 'fetch failed');
      return json.data;
    },
  });

  if (isLoading) return <DashboardSkeleton />;
  if (error || !data) {
    return (
      <Card className="p-6 text-center text-sm text-danger">
        載入失敗：{(error as Error)?.message}
      </Card>
    );
  }

  const { kpi, monthly, supplierPie, priceTrend, upcoming } = data;
  const monthlyNumeric = monthly.map((m) => ({
    ...m,
    amountNum: Number(m.amount) || 0,
  }));
  const maxMonthly = Math.max(0, ...monthlyNumeric.map((m) => m.amountNum));
  const pieTotal = supplierPie.reduce((sum, s) => sum + s.value, 0);
  const pricePointsCount = priceTrend.data.filter((d) => d.price !== null).length;

  return (
    <div className="flex flex-col gap-5">
      {/* 單一連續細線指標列（無彩色裝飾左條、無誇張浮起） */}
      <section
        aria-label="關鍵財務指標"
        className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface shadow-sm sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x"
      >
        <MetricCell
          label="本月進貨"
          value={`NT$ ${formatNumber(kpi.thisMonthTotal)}`}
          sub={
            kpi.monthOverMonthPct !== null
              ? `較上月 ${Number(kpi.monthOverMonthPct) >= 0 ? '+' : ''}${kpi.monthOverMonthPct}%`
              : '尚無上月基準'
          }
          tone="neutral"
          className="sm:border-b sm:border-r xl:border-b-0 xl:border-r-0"
        />
        <MetricCell
          label="本月單數"
          value={`${kpi.thisMonthCount} 張`}
          sub={`平均 NT$ ${formatNumber(kpi.avgOrderAmount)} / 張`}
          className="sm:border-b xl:border-b-0"
        />
        <MetricCell
          label="應付帳款"
          value={`NT$ ${formatNumber(kpi.apTotal)}`}
          sub={`${kpi.apOpenCount} 筆未結清`}
          tone="neutral"
          href="/payables"
          className="sm:border-r xl:border-r-0"
        />
        <MetricCell
          label="7 天內到期"
          value={`NT$ ${formatNumber(kpi.dueSoonTotal)}`}
          sub={`${kpi.dueSoonCount} 筆需處理`}
          tone={kpi.dueSoonCount > 0 ? 'warn' : 'neutral'}
          href="/payables"
        />
      </section>

      {/* 即將到期應付帳款 */}
      <Card>
        <CardHeader className="border-b border-divider">
          <CardTitle>即將到期應付帳款</CardTitle>
          <Link href="/payables">
            <Button variant="secondary" size="sm">
              查看全部
              <Icon name="arrowRight" size="sm" />
            </Button>
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {upcoming.length === 0 ? (
            <p className="py-8 text-center text-sm text-text-3">沒有即將到期的應付項目</p>
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <Thead>
                    <Tr>
                      <Th className="pl-5">單號</Th>
                      <Th>供應商</Th>
                      <Th className="text-right">未付金額</Th>
                      <Th>到期日</Th>
                      <Th className="pr-5 text-right">剩餘天數</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {upcoming.map((u) => (
                      <Tr key={u.id}>
                        <Td className="whitespace-nowrap pl-5">
                          <Link
                            href={`/purchase-orders/${u.id}`}
                            className="mono text-sm font-medium text-accent hover:underline"
                          >
                            {u.orderNumber ?? u.id.slice(0, 8)}
                          </Link>
                        </Td>
                        <Td className="font-medium text-text">{u.supplierName}</Td>
                        <Td className="mono num whitespace-nowrap text-right font-semibold text-text">
                          {formatTWD(u.remaining, true)}
                        </Td>
                        <Td className="mono num whitespace-nowrap text-sm text-text-2">
                          {formatDate(u.dueDate)}
                        </Td>
                        <Td className="whitespace-nowrap pr-5 text-right">
                          <Badge tone={u.daysLeft <= 3 ? 'danger' : u.daysLeft <= 7 ? 'warning' : 'neutral'}>
                            {u.daysLeft} 天
                          </Badge>
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </div>

              <ul className="divide-y divide-border md:hidden">
                {upcoming.map((u) => (
                  <li key={u.id}>
                    <Link
                      href={`/purchase-orders/${u.id}`}
                      className="block px-4 py-3 transition-colors hover:bg-surface-2"
                    >
                      <div className="mb-1 flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-text">{u.supplierName}</div>
                          <div className="mono text-xs text-accent">
                            {u.orderNumber ?? u.id.slice(0, 8)}
                          </div>
                        </div>
                        <Badge tone={u.daysLeft <= 3 ? 'danger' : u.daysLeft <= 7 ? 'warning' : 'neutral'}>
                          {u.daysLeft} 天
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-text-3">
                          到期 <span className="mono num text-text-2">{formatDate(u.dueDate)}</span>
                        </span>
                        <span className="mono num font-semibold text-text">
                          {formatTWD(u.remaining, true)}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      {/* 近 6 個月進貨趨勢 */}
      <Card>
        <CardHeader className="border-b border-divider">
          <div>
            <CardTitle>近 6 個月進貨趨勢</CardTitle>
          </div>
          <span className="mono text-xs text-text-3">TWD / 月合計</span>
        </CardHeader>
        <CardContent className="pt-5">
          <div className="h-64 w-full">
            <ResponsiveContainer>
              <BarChart
                data={monthlyNumeric}
                margin={{ top: 6, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="2 4" stroke="var(--divider)" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="var(--text-3)"
                  tick={{ fontSize: 14 }}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--border)' }}
                  interval={0}
                />
                <YAxis
                  width={72}
                  stroke="var(--text-3)"
                  tick={{ fontSize: 14 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatAxisTWD(Number(v), maxMonthly)}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  cursor={{ fill: 'var(--surface-2)', opacity: 0.7 }}
                  formatter={(v) => [`NT$ ${formatNumber(String(v))}`, '進貨總額']}
                />
                <Bar
                  dataKey="amountNum"
                  fill="var(--chart-1)"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={42}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* 兩欄分析：供應商佔比 + 品項進價走勢 */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-divider">
            <CardTitle>本月供應商排行</CardTitle>
            {pieTotal > 0 && (
              <span className="mono num text-xs text-text-3">
                合計 NT$ {formatNumber(pieTotal)}
              </span>
            )}
          </CardHeader>
          <CardContent className="pt-5">
            {supplierPie.length === 0 ? (
              <p className="py-10 text-center text-sm text-text-3">本月尚無已確認進貨</p>
            ) : (
              <div className="flex flex-col items-center gap-5 2xl:flex-row 2xl:items-center">
                <div className="h-40 w-40 shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={supplierPie}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={70}
                        paddingAngle={1.5}
                        stroke="var(--surface)"
                        strokeWidth={2}
                        isAnimationActive={false}
                      >
                        {supplierPie.map((_, i) => (
                          <Cell key={i} fill={CHART_SHADES[i % CHART_SHADES.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(v) => `NT$ ${formatNumber(String(v))}`}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <ul className="w-full min-w-0 flex-1 space-y-2.5">
                  {supplierPie.map((s, i) => {
                    const pct = pieTotal > 0 ? Math.round((s.value / pieTotal) * 100) : 0;
                    return (
                      <li key={s.name} className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                            style={{ backgroundColor: CHART_SHADES[i % CHART_SHADES.length] }}
                          />
                          <span className="min-w-0 flex-1 truncate font-medium text-text">
                            {s.name}
                          </span>
                          <span className="mono num shrink-0 font-medium text-text">
                            NT$ {formatNumber(s.value)}
                          </span>
                          <span className="mono num w-9 shrink-0 text-right text-text-3">
                            {pct}%
                          </span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-[2px] bg-surface-2">
                          <div
                            className="h-full rounded-[2px]"
                            style={{
                              width: `${Math.max(2, pct)}%`,
                              backgroundColor: CHART_SHADES[i % CHART_SHADES.length],
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-divider">
            <CardTitle>{priceTrend.item ? `${priceTrend.item} 進價走勢` : '品項進價走勢'}</CardTitle>
            {pricePointsCount === 1 && (
              <span className="mono text-xs text-text-3">僅 1 個月紀錄</span>
            )}
          </CardHeader>
          <CardContent className="pt-5">
            {!priceTrend.item ? (
              <p className="py-10 text-center text-sm text-text-3">尚無進價紀錄</p>
            ) : (
              <div className="h-48 w-full">
                <ResponsiveContainer>
                  <LineChart
                    data={priceTrend.data}
                    margin={{ top: 8, right: 16, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="2 4" stroke="var(--divider)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      stroke="var(--text-3)"
                      tick={{ fontSize: 14 }}
                      tickLine={false}
                      axisLine={{ stroke: 'var(--border)' }}
                      interval={0}
                    />
                    <YAxis
                      width={70}
                      tickFormatter={(v) => `$${formatNumber(Number(v))}`}
                      domain={['auto', 'auto']}
                      stroke="var(--text-3)"
                      tick={{ fontSize: 14 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      formatter={(v) => [`NT$ ${formatNumber(String(v))}`, '平均單價']}
                    />
                    <Line
                      type="monotone"
                      dataKey="price"
                      stroke="var(--chart-1)"
                      strokeWidth={2}
                      dot={{ r: 3.5, fill: 'var(--surface)', stroke: 'var(--chart-1)', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: 'var(--chart-1)' }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2.5 p-5">
            <Skeleton className="h-3.5 w-16" />
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
      <Card className="p-5">
        <Skeleton className="mb-4 h-4 w-32" />
        <Skeleton className="h-60 w-full" />
      </Card>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card className="p-5">
          <Skeleton className="mb-4 h-4 w-28" />
          <Skeleton className="h-44 w-full" />
        </Card>
        <Card className="p-5">
          <Skeleton className="mb-4 h-4 w-28" />
          <Skeleton className="h-44 w-full" />
        </Card>
      </div>
    </div>
  );
}

function MetricCell({
  label,
  value,
  sub,
  tone = 'neutral',
  href,
  className,
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'warn' | 'danger' | 'neutral';
  href?: string;
  className?: string;
}) {
  const subColor = {
    warn: 'text-warning',
    danger: 'text-danger',
    neutral: 'text-text-3',
  }[tone];

  const valColor = tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warning' : 'text-text';

  const content = (
    <div
      className={cn(
        'flex h-full flex-col justify-between px-5 py-4 transition-colors',
        href && 'hover:bg-surface-2',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-text-2">{label}</span>
        {href && <Icon name="arrowRight" size="sm" className="text-text-muted" />}
      </div>
      <div
        className={cn(
          'num mt-2 break-words text-2xl font-bold leading-tight tracking-tight',
          valColor,
        )}
      >
        {value}
      </div>
      <div className={cn('mt-1 text-xs', subColor)}>{sub}</div>
    </div>
  );

  return href ? (
    <Link href={href} className="block h-full">
      {content}
    </Link>
  ) : (
    content
  );
}

function formatAxisTWD(v: number, maxVal: number): string {
  if (v === 0) return '$0';
  if (maxVal >= 50000) {
    const wan = v / 10000;
    return `$${Number.isInteger(wan) ? wan : wan.toFixed(1)}萬`;
  }
  return `$${v.toLocaleString('zh-TW')}`;
}

function formatNumber(s: string | number): string {
  const n = typeof s === 'string' ? parseFloat(s) : s;
  if (Number.isNaN(n)) return '0';
  return n.toLocaleString('zh-TW', { maximumFractionDigits: 0 });
}
