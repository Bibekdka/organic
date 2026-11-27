import * as React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { TrendingUp, RotateCcw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Member, Expense } from '@/types';
import { getTimeMs } from '@/lib/admin';
import { cn } from '@/lib/utils';

type TrendMode = 'monthly' | 'cumulative';
type TimeRange = 'all' | '6m' | '12m';

interface MemberContributionTrendsProps {
  members: Member[];
  expenses: Expense[];
  categoryFilter: string;
  lockedMemberId?: string;
  compact?: boolean;
  onResetCategory?: () => void;
}

interface SeriesDefinition {
  key: string;
  label: string;
  color: string;
  total: number;
}

interface CustomTooltipPayloadItem {
  dataKey?: string | number;
  name?: string;
  value?: number | string;
  color?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
  mode: TrendMode;
}

const SERIES_COLORS = [
  '#4f46e5',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#06b6d4',
  '#8b5cf6',
];

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseExpenseMonthKey(exp: Expense): string | null {
  if (typeof exp.date === 'string') {
    const match = exp.date.trim().match(/^(\d{4})-(\d{2})/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      if (year >= 1970 && month >= 1 && month <= 12) {
        return `${match[1]}-${match[2]}`;
      }
    }
  }
  const ms = getTimeMs(exp.date) || getTimeMs(exp.createdAt);
  if (ms > 0) {
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      return `${y}-${m}`;
    }
  }
  return null;
}

function formatMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const monthIdx = Number(monthStr) - 1;
  const shortYear = yearStr ? yearStr.slice(-2) : '';
  const monthName = MONTH_NAMES[monthIdx] || monthStr;
  return `${monthName} '${shortYear}`;
}

function buildMonthSequence(minKey: string, maxKey: string): string[] {
  const [minY, minM] = minKey.split('-').map(Number);
  const [maxY, maxM] = maxKey.split('-').map(Number);
  const totalMonths = (maxY - minY) * 12 + (maxM - minM) + 1;
  if (totalMonths <= 0 || totalMonths > 60) {
    return [];
  }
  const result: string[] = [];
  let y = minY;
  let m = minM;
  for (let i = 0; i < totalMonths; i++) {
    result.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return result;
}

function formatAxisCurrency(value: number): string {
  if (value === 0) return '₹0';
  if (Math.abs(value) >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (Math.abs(value) >= 1000) return `₹${(value / 1000).toFixed(1)}k`;
  return `₹${Math.round(value)}`;
}

function ContributionTooltip({ active, payload, label, mode }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  const sortedItems = [...payload]
    .map((item) => ({
      key: String(item.dataKey ?? item.name ?? ''),
      name: String(item.name ?? ''),
      value: Number(item.value ?? 0),
      color: item.color || '#4f46e5',
    }))
    .sort((a, b) => b.value - a.value);

  const monthSum = sortedItems.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="min-w-[200px] rounded-lg border border-slate-800 bg-slate-950/95 px-3.5 py-2.5 text-slate-50 shadow-xl backdrop-blur-sm">
      <div className="mb-2 flex items-center justify-between gap-4 border-b border-slate-800 pb-1.5">
        <span className="text-xs font-semibold text-slate-200">{label}</span>
        <span className="text-[11px] font-medium text-slate-400">
          {mode === 'cumulative' ? 'Cumulative' : 'Monthly'}
        </span>
      </div>
      <div className="space-y-1.5">
        {sortedItems.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate text-slate-300">{item.name}</span>
            </div>
            <span className="font-mono font-semibold tabular-nums text-white">
              ₹{item.value.toLocaleString('en-IN')}
            </span>
          </div>
        ))}
      </div>
      {sortedItems.length > 1 && (
        <div className="mt-2 flex items-center justify-between border-t border-slate-800 pt-1.5 text-xs">
          <span className="font-medium text-slate-400">Visible Total</span>
          <span className="font-mono font-bold tabular-nums text-emerald-400">
            ₹{monthSum.toLocaleString('en-IN')}
          </span>
        </div>
      )}
    </div>
  );
}

export function MemberContributionTrends({
  members,
  expenses,
  categoryFilter,
  lockedMemberId,
  compact = false,
  onResetCategory,
}: MemberContributionTrendsProps) {
  const chartUid = React.useId().replace(/:/g, '');
  const [mode, setMode] = React.useState<TrendMode>('monthly');
  const [timeRange, setTimeRange] = React.useState<TimeRange>('all');
  const [scope, setScope] = React.useState<string>('top5');
  const [hiddenSeries, setHiddenSeries] = React.useState<Record<string, boolean>>({});

  const effectiveScope = lockedMemberId || scope;

  React.useEffect(() => {
    setHiddenSeries({});
  }, [effectiveScope, categoryFilter]);

  const memberNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m) => map.set(m.id, m.name));
    return map;
  }, [members]);

  const membersWithContributions = React.useMemo(() => {
    const totals = new Map<string, number>();
    expenses.forEach((exp) => {
      if (exp.paidBy === 'bank' || !memberNameMap.has(exp.paidBy)) return;
      if (categoryFilter !== 'all' && exp.category !== categoryFilter) return;
      const amt = Number(exp.amount) || 0;
      if (amt <= 0) return;
      totals.set(exp.paidBy, (totals.get(exp.paidBy) || 0) + amt);
    });
    return members
      .filter((m) => (totals.get(m.id) || 0) > 0)
      .sort((a, b) => (totals.get(b.id) || 0) - (totals.get(a.id) || 0));
  }, [expenses, members, memberNameMap, categoryFilter]);

  const { chartData, seriesDefs, summary } = React.useMemo(() => {
    const normalized = expenses
      .map((exp) => {
        if (exp.paidBy === 'bank' || !memberNameMap.has(exp.paidBy)) return null;
        if (categoryFilter !== 'all' && exp.category !== categoryFilter) return null;
        if (
          effectiveScope !== 'top5' &&
          effectiveScope !== 'collective' &&
          exp.paidBy !== effectiveScope
        ) {
          return null;
        }
        const amt = Number(exp.amount) || 0;
        if (amt <= 0) return null;
        const monthKey = parseExpenseMonthKey(exp);
        if (!monthKey) return null;
        return {
          memberId: exp.paidBy,
          amount: amt,
          monthKey,
        };
      })
      .filter((item): item is { memberId: string; amount: number; monthKey: string } => item !== null);

    if (normalized.length === 0) {
      return {
        chartData: [] as Array<Record<string, string | number>>,
        seriesDefs: [] as SeriesDefinition[],
        summary: {
          totalAmount: 0,
          monthlyAvg: 0,
          activeMonths: 0,
          highlightLabel: 'Top Contributor',
          highlightName: '—',
          highlightValue: 0,
        },
      };
    }

    const uniqueMonthKeys = Array.from(new Set(normalized.map((item) => item.monthKey))).sort();
    const minKey = uniqueMonthKeys[0];
    const maxKey = uniqueMonthKeys[uniqueMonthKeys.length - 1];
    const continuousKeys = buildMonthSequence(minKey, maxKey);
    const allMonthKeys = continuousKeys.length > 0 ? continuousKeys : uniqueMonthKeys;

    const visibleMonthKeys =
      timeRange === '6m'
        ? allMonthKeys.slice(-6)
        : timeRange === '12m'
          ? allMonthKeys.slice(-12)
          : allMonthKeys;

    const visibleMonthSet = new Set(visibleMonthKeys);
    const windowEntries = normalized.filter((item) => visibleMonthSet.has(item.monthKey));

    if (windowEntries.length === 0) {
      return {
        chartData: [] as Array<Record<string, string | number>>,
        seriesDefs: [] as SeriesDefinition[],
        summary: {
          totalAmount: 0,
          monthlyAvg: 0,
          activeMonths: 0,
          highlightLabel: 'Top Contributor',
          highlightName: '—',
          highlightValue: 0,
        },
      };
    }

    const memberWindowTotals = new Map<string, number>();
    windowEntries.forEach((item) => {
      memberWindowTotals.set(
        item.memberId,
        (memberWindowTotals.get(item.memberId) || 0) + item.amount
      );
    });

    let defs: SeriesDefinition[] = [];
    const monthBuckets = new Map<string, Record<string, number>>();
    visibleMonthKeys.forEach((key) => {
      monthBuckets.set(key, {});
    });

    if (effectiveScope === 'collective') {
      const totalAll = windowEntries.reduce((s, item) => s + item.amount, 0);
      defs = [
        {
          key: 'collective',
          label: 'All Member Contributions',
          color: SERIES_COLORS[0],
          total: totalAll,
        },
      ];
      windowEntries.forEach((item) => {
        const bucket = monthBuckets.get(item.monthKey);
        if (bucket) {
          bucket.collective = (bucket.collective || 0) + item.amount;
        }
      });
    } else if (effectiveScope === 'top5') {
      const ranked = Array.from(memberWindowTotals.entries()).sort((a, b) => b[1] - a[1]);
      const topIds = ranked.slice(0, 5).map(([id]) => id);
      const topSet = new Set(topIds);
      const hasOthers = ranked.length > 5;

      defs = topIds.map((id, idx) => ({
        key: id,
        label: memberNameMap.get(id) || 'Unknown Member',
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
        total: memberWindowTotals.get(id) || 0,
      }));

      if (hasOthers) {
        const othersTotal = ranked
          .slice(5)
          .reduce((sum, [, val]) => sum + val, 0);
        defs.push({
          key: '__others__',
          label: `Others (${ranked.length - 5})`,
          color: SERIES_COLORS[5],
          total: othersTotal,
        });
      }

      windowEntries.forEach((item) => {
        const bucket = monthBuckets.get(item.monthKey);
        if (!bucket) return;
        const seriesKey = topSet.has(item.memberId) ? item.memberId : '__others__';
        bucket[seriesKey] = (bucket[seriesKey] || 0) + item.amount;
      });
    } else {
      const singleTotal = memberWindowTotals.get(effectiveScope) || 0;
      defs = [
        {
          key: effectiveScope,
          label: memberNameMap.get(effectiveScope) || 'Member',
          color: SERIES_COLORS[0],
          total: singleTotal,
        },
      ];
      windowEntries.forEach((item) => {
        const bucket = monthBuckets.get(item.monthKey);
        if (bucket && item.memberId === effectiveScope) {
          bucket[effectiveScope] = (bucket[effectiveScope] || 0) + item.amount;
        }
      });
    }

    const runningTotals: Record<string, number> = {};
    defs.forEach((d) => {
      runningTotals[d.key] = 0;
    });

    const rows: Array<Record<string, string | number>> = visibleMonthKeys.map((monthKey) => {
      const bucket = monthBuckets.get(monthKey) || {};
      const row: Record<string, string | number> = {
        monthKey,
        label: formatMonthLabel(monthKey),
      };
      defs.forEach((d) => {
        const monthlyVal = bucket[d.key] || 0;
        runningTotals[d.key] += monthlyVal;
        row[d.key] = mode === 'cumulative' ? runningTotals[d.key] : monthlyVal;
      });
      return row;
    });

    const totalAmount = windowEntries.reduce((sum, item) => sum + item.amount, 0);
    const activeMonthSet = new Set(windowEntries.map((item) => item.monthKey));
    const monthlyAvg = visibleMonthKeys.length > 0 ? totalAmount / visibleMonthKeys.length : 0;

    let highlightLabel = 'Top Contributor';
    let highlightName = '—';
    let highlightValue = 0;

    if (effectiveScope !== 'top5' && effectiveScope !== 'collective') {
      highlightLabel = 'Peak Month';
      const monthSums = new Map<string, number>();
      windowEntries.forEach((item) => {
        monthSums.set(item.monthKey, (monthSums.get(item.monthKey) || 0) + item.amount);
      });
      let bestMonth = '';
      let bestVal = 0;
      monthSums.forEach((val, key) => {
        if (val > bestVal) {
          bestVal = val;
          bestMonth = key;
        }
      });
      highlightName = bestMonth ? formatMonthLabel(bestMonth) : '—';
      highlightValue = bestVal;
    } else {
      const ranked = Array.from(memberWindowTotals.entries()).sort((a, b) => b[1] - a[1]);
      if (ranked.length > 0) {
        highlightName = memberNameMap.get(ranked[0][0]) || '—';
        highlightValue = ranked[0][1];
      }
    }

    return {
      chartData: rows,
      seriesDefs: defs,
      summary: {
        totalAmount,
        monthlyAvg,
        activeMonths: activeMonthSet.size,
        highlightLabel,
        highlightName,
        highlightValue,
      },
    };
  }, [expenses, memberNameMap, categoryFilter, effectiveScope, timeRange, mode]);

  const toggleSeries = (key: string) => {
    setHiddenSeries((prev) => {
      const currentlyHidden = !!prev[key];
      const visibleCount = seriesDefs.filter((s) => !prev[s.key]).length;
      if (!currentlyHidden && visibleCount <= 1) {
        return prev;
      }
      return {
        ...prev,
        [key]: !currentlyHidden,
      };
    });
  };

  const hasActiveFilters =
    timeRange !== 'all' || (!lockedMemberId && scope !== 'top5') || categoryFilter !== 'all';

  const handleResetFilters = () => {
    setTimeRange('all');
    if (!lockedMemberId) {
      setScope('top5');
    }
    if (categoryFilter !== 'all' && onResetCategory) {
      onResetCategory();
    }
  };

  const chartHeightClass = compact ? 'h-[220px]' : 'h-[290px] sm:h-[320px]';

  return (
    <Card className="border border-border/60 bg-card shadow-sm">
      <CardHeader className={cn('pb-3', compact ? 'px-4 pt-4' : 'px-6 pt-5')}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-indigo-500" />
              <CardTitle className={cn('font-bold text-foreground', compact ? 'text-sm' : 'text-base sm:text-lg')}>
                {lockedMemberId ? 'Contribution Trend Over Time' : 'Member Contribution Trends'}
              </CardTitle>
            </div>
            <CardDescription className="text-xs text-muted-foreground">
              {categoryFilter === 'all'
                ? 'Out-of-pocket member expense contributions plotted chronologically.'
                : `Filtered by category: ${categoryFilter}.`}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-0.5"
              role="group"
              aria-label="Trend aggregation mode"
            >
              <button
                type="button"
                onClick={() => setMode('monthly')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                  mode === 'monthly'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setMode('cumulative')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap',
                  mode === 'cumulative'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Cumulative
              </button>
            </div>

            <Select value={timeRange} onValueChange={(v) => setTimeRange(v as TimeRange)}>
              <SelectTrigger className="h-8 w-[132px] bg-background text-xs font-semibold text-foreground">
                <SelectValue placeholder="Timeframe" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Time</SelectItem>
                <SelectItem value="12m">Last 12 Months</SelectItem>
                <SelectItem value="6m">Last 6 Months</SelectItem>
              </SelectContent>
            </Select>

            {!lockedMemberId && (
              <Select value={scope} onValueChange={setScope}>
                <SelectTrigger className="h-8 w-[180px] bg-background text-xs font-semibold text-foreground">
                  <SelectValue placeholder="Contributor Scope" />
                </SelectTrigger>
                <SelectContent className="max-h-[280px]">
                  <SelectItem value="top5" className="font-semibold">
                    Top 5 Contributors
                  </SelectItem>
                  <SelectItem value="collective" className="font-semibold">
                    All Members Combined
                  </SelectItem>
                  {membersWithContributions.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {chartData.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-3 border-t border-border/50 pt-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Period Total
              </p>
              <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-foreground">
                ₹{summary.totalAmount.toLocaleString('en-IN')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Monthly Average
              </p>
              <p className="mt-0.5 font-mono text-sm sm:text-base font-bold tabular-nums text-foreground">
                ₹{Math.round(summary.monthlyAvg).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {summary.highlightLabel}
              </p>
              <p className="mt-0.5 truncate text-sm sm:text-base font-bold text-foreground">
                <span>{summary.highlightName}</span>
                {summary.highlightValue > 0 && (
                  <span className="ml-1.5 font-mono text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    ₹{summary.highlightValue.toLocaleString('en-IN')}
                  </span>
                )}
              </p>
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className={cn(compact ? 'px-4 pb-4' : 'px-6 pb-5')}>
        {chartData.length > 0 ? (
          <div className="space-y-3">
            <div className={cn('w-full', chartHeightClass)}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <defs>
                    {seriesDefs.map((series) => (
                      <linearGradient
                        key={series.key}
                        id={`contrib-grad-${chartUid}-${series.key.replace(/[^a-zA-Z0-9_-]/g, '')}`}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop offset="5%" stopColor={series.color} stopOpacity={seriesDefs.length === 1 ? 0.28 : 0.14} />
                        <stop offset="95%" stopColor={series.color} stopOpacity={0} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="rgba(148, 163, 184, 0.18)"
                  />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                    dy={6}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    width={54}
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                    tickFormatter={formatAxisCurrency}
                  />
                  <Tooltip
                    content={<ContributionTooltip mode={mode} />}
                    cursor={{ stroke: 'rgba(148, 163, 184, 0.35)', strokeWidth: 1 }}
                  />
                  {seriesDefs.map((series) => {
                    if (hiddenSeries[series.key]) return null;
                    const gradId = `contrib-grad-${chartUid}-${series.key.replace(/[^a-zA-Z0-9_-]/g, '')}`;
                    return (
                      <Area
                        key={series.key}
                        type="monotone"
                        dataKey={series.key}
                        name={series.label}
                        stroke={series.color}
                        strokeWidth={2.25}
                        fill={`url(#${gradId})`}
                        dot={chartData.length <= 12 ? { r: 3, fill: series.color, strokeWidth: 1.5, stroke: '#ffffff' } : false}
                        activeDot={{ r: 5, strokeWidth: 2, stroke: '#ffffff' }}
                        isAnimationActive={false}
                      />
                    );
                  })}
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {seriesDefs.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
                {seriesDefs.map((series) => {
                  const isHidden = !!hiddenSeries[series.key];
                  return (
                    <button
                      key={series.key}
                      type="button"
                      onClick={() => toggleSeries(series.key)}
                      className={cn(
                        'inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs transition-opacity',
                        isHidden
                          ? 'border-border/40 bg-muted/20 text-muted-foreground opacity-55'
                          : 'border-border/70 bg-background text-foreground hover:bg-muted/40'
                      )}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: series.color }}
                      />
                      <span className="max-w-[140px] truncate font-medium">{series.label}</span>
                      <span className="font-mono text-[11px] font-semibold tabular-nums text-muted-foreground">
                        ₹{series.total.toLocaleString('en-IN')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/60 bg-muted/15 px-4 py-10 text-center">
            <TrendingUp className="mb-2 h-8 w-8 text-muted-foreground/50" />
            <p className="text-sm font-semibold text-foreground">No contribution history for this selection</p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Member-paid expense entries will appear here chronologically once recorded under Expenses.
            </p>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetFilters}
                className="mt-4 gap-1.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Chart Filters
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
