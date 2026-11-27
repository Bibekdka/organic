import * as React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { BarChart3, Plus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { getTimeMs } from '@/lib/admin';
import { cn } from '@/lib/utils';

export type DashboardPeriod = 'this_month' | '3m' | '6m' | 'all';
type ChartViewStyle = 'bars' | 'net_trend';

interface DashboardCashflowChartProps {
  expenses: any[];
  incomes: any[];
  period: DashboardPeriod;
  onLogEntry?: () => void;
}

interface CashflowBucket {
  key: string;
  label: string;
  inflow: number;
  outflow: number;
  net: number;
}

interface TooltipPayloadItem {
  dataKey?: string | number;
  name?: string;
  value?: number | string;
  color?: string;
}

interface CashflowTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseDateKey(item: any, granularity: 'day' | 'month'): string | null {
  if (typeof item?.date === 'string') {
    const trimmed = item.date.trim();
    if (granularity === 'day') {
      const dayMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
      if (dayMatch) return dayMatch[1];
    } else {
      const monthMatch = trimmed.match(/^(\d{4}-\d{2})/);
      if (monthMatch) return monthMatch[1];
    }
  }
  const ms = getTimeMs(item?.date) || getTimeMs(item?.createdAt);
  if (ms > 0) {
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      if (granularity === 'month') return `${y}-${m}`;
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }
  }
  return null;
}

function formatBucketLabel(key: string, granularity: 'day' | 'month'): string {
  if (granularity === 'day') {
    const parts = key.split('-');
    const mIdx = Number(parts[1]) - 1;
    const dNum = Number(parts[2]);
    return `${dNum} ${MONTH_NAMES[mIdx] || parts[1]}`;
  }
  const [yr, mo] = key.split('-');
  const mIdx = Number(mo) - 1;
  return `${MONTH_NAMES[mIdx] || mo} '${(yr || '').slice(-2)}`;
}

function buildContinuousMonths(minKey: string, maxKey: string): string[] {
  const [minY, minM] = minKey.split('-').map(Number);
  const [maxY, maxM] = maxKey.split('-').map(Number);
  const count = (maxY - minY) * 12 + (maxM - minM) + 1;
  if (count <= 0 || count > 60) return [];
  const res: string[] = [];
  let y = minY;
  let m = minM;
  for (let i = 0; i < count; i++) {
    res.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return res;
}

function formatAxisCurrency(value: number): string {
  if (value === 0) return '₹0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function CashflowTooltip({ active, payload, label }: CashflowTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="min-w-[190px] rounded-lg border border-slate-800 bg-slate-950/95 px-3.5 py-2.5 text-slate-50 shadow-xl">
      <p className="mb-2 border-b border-slate-800 pb-1.5 text-xs font-semibold text-slate-200">
        {label}
      </p>
      <div className="space-y-1.5">
        {payload.map((item) => {
          const val = Number(item.value ?? 0);
          return (
            <div key={String(item.dataKey || item.name)} className="flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: item.color || '#10b981' }}
                />
                <span className="text-slate-300">{item.name}</span>
              </div>
              <span className="font-mono font-semibold tabular-nums text-white">
                {val < 0 ? '-' : ''}₹{Math.abs(val).toLocaleString('en-IN')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DashboardCashflowChart({
  expenses,
  incomes,
  period,
  onLogEntry,
}: DashboardCashflowChartProps) {
  const chartUid = React.useId().replace(/:/g, '');
  const [viewStyle, setViewStyle] = React.useState<ChartViewStyle>('bars');

  const granularity: 'day' | 'month' = period === 'this_month' ? 'day' : 'month';

  const { buckets, totalInflow, totalOutflow } = React.useMemo(() => {
    const map = new Map<string, { inflow: number; outflow: number }>();

    incomes.forEach((inc) => {
      const key = parseDateKey(inc, granularity);
      const amt = Number(inc?.amount) || 0;
      if (!key || amt <= 0) return;
      const cur = map.get(key) || { inflow: 0, outflow: 0 };
      cur.inflow += amt;
      map.set(key, cur);
    });

    expenses.forEach((exp) => {
      const key = parseDateKey(exp, granularity);
      const amt = Number(exp?.amount) || 0;
      if (!key || amt <= 0) return;
      const cur = map.get(key) || { inflow: 0, outflow: 0 };
      cur.outflow += amt;
      map.set(key, cur);
    });

    const observedKeys = Array.from(map.keys()).sort();
    if (observedKeys.length === 0) {
      return { buckets: [] as CashflowBucket[], totalInflow: 0, totalOutflow: 0 };
    }

    const keysToRender =
      granularity === 'month'
        ? (() => {
            const continuous = buildContinuousMonths(
              observedKeys[0],
              observedKeys[observedKeys.length - 1]
            );
            return continuous.length > 0 ? continuous : observedKeys;
          })()
        : observedKeys;

    let runningNet = 0;
    let sumIn = 0;
    let sumOut = 0;

    const rows: CashflowBucket[] = keysToRender.map((key) => {
      const entry = map.get(key) || { inflow: 0, outflow: 0 };
      sumIn += entry.inflow;
      sumOut += entry.outflow;
      runningNet += entry.inflow - entry.outflow;
      return {
        key,
        label: formatBucketLabel(key, granularity),
        inflow: entry.inflow,
        outflow: entry.outflow,
        net: runningNet,
      };
    });

    return {
      buckets: rows,
      totalInflow: sumIn,
      totalOutflow: sumOut,
    };
  }, [expenses, incomes, granularity]);

  const netPeriod = totalInflow - totalOutflow;

  return (
    <Card className="border border-border/60 bg-card shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="text-base sm:text-lg font-bold text-foreground">
              Cash Flow Overview
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              {granularity === 'day'
                ? 'Daily inflows vs. outflows recorded this month.'
                : 'Monthly inflows vs. outflows across the selected window.'}
            </CardDescription>
          </div>

          <div
            className="inline-flex self-start rounded-lg border border-border/60 bg-muted/40 p-0.5"
            role="group"
            aria-label="Cash flow chart mode"
          >
            <button
              type="button"
              onClick={() => setViewStyle('bars')}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                viewStyle === 'bars'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Inflow vs. Outflow
            </button>
            <button
              type="button"
              onClick={() => setViewStyle('net_trend')}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                viewStyle === 'net_trend'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              Cumulative Net
            </button>
          </div>
        </div>

        {buckets.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-3 border-t border-border/50 pt-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Period Inflow
              </p>
              <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                +₹{totalInflow.toLocaleString('en-IN')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Period Outflow
              </p>
              <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-rose-600 dark:text-rose-400">
                -₹{totalOutflow.toLocaleString('en-IN')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Net Position
              </p>
              <p
                className={cn(
                  'mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums',
                  netPeriod >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                )}
              >
                {netPeriod >= 0 ? '+' : '-'}₹{Math.abs(netPeriod).toLocaleString('en-IN')}
              </p>
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent>
        {buckets.length > 0 ? (
          <div className="h-[290px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              {viewStyle === 'bars' ? (
                <BarChart data={buckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="rgba(148, 163, 184, 0.16)"
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={54}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                    tickFormatter={formatAxisCurrency}
                  />
                  <Tooltip content={<CashflowTooltip />} cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }} />
                  <Bar
                    dataKey="inflow"
                    name="Inflow"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="outflow"
                    name="Outflow"
                    fill="#f43f5e"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                    isAnimationActive={false}
                  />
                </BarChart>
              ) : (
                <AreaChart data={buckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id={`net-grad-${chartUid}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="rgba(148, 163, 184, 0.16)"
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={56}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                    tickFormatter={formatAxisCurrency}
                  />
                  <Tooltip content={<CashflowTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="net"
                    name="Cumulative Net"
                    stroke="#4f46e5"
                    strokeWidth={2.5}
                    fill={`url(#net-grad-${chartUid})`}
                    dot={buckets.length <= 12 ? { r: 3, fill: '#4f46e5', stroke: '#fff', strokeWidth: 1.5 } : false}
                    activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/60 bg-muted/15 px-4 py-12 text-center">
            <BarChart3 className="mb-2 h-8 w-8 text-muted-foreground/50" />
            <p className="text-sm font-semibold text-foreground">No cash flow records in this period</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Incomes and expenses recorded within this date range will plot automatically here.
            </p>
            {onLogEntry && (
              <Button type="button" size="sm" onClick={onLogEntry} className="mt-4 gap-1.5 text-xs">
                <Plus className="h-3.5 w-3.5" />
                Log First Entry
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
