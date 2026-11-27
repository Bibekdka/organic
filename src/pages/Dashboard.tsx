import * as React from 'react';
import {
  Receipt,
  TrendingUp,
  AlertCircle,
  ArrowUpRight,
  ArrowDownRight,
  Loader2,
  Sparkles,
  FileDown,
  FileSpreadsheet,
  FileJson,
  DatabaseBackup,
  Wallet,
  ChevronDown,
  ChevronUp,
  Target,
  Edit2,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Check,
  AlertTriangle,
  CalendarDays,
  PiggyBank,
  Trash2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Tooltip,
  ResponsiveContainer,
  Cell,
  Pie,
  PieChart as RePieChart,
} from 'recharts';
import { collection, query, onSnapshot, orderBy, doc, setDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestore-errors';
import { cn, downloadPDFFile, calculateSettlements, getUserAttribution } from '@/lib/utils';
import { isAdminUser, getLocalDateString, getTimeMs } from '@/lib/admin';
import { getSpendingInsights } from '@/services/geminiService';
import { AddExpenseDialog } from '@/components/AddExpenseDialog';
import { DashboardRecordsModal, RecordTabType } from '@/components/DashboardRecordsModal';
import {
  DashboardCashflowChart,
  DashboardPeriod,
} from '@/components/DashboardCashflowChart';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/store/useAuthStore';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';

const AI_INSIGHTS_CACHE_KEY = 'dashboard_ai_insights_v1';

function parseItemTimestamp(item: any): number {
  if (typeof item?.date === 'string') {
    const match = item.date.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
    }
  }
  return getTimeMs(item?.date) || getTimeMs(item?.createdAt);
}

function getPeriodCutoffMs(period: DashboardPeriod): number | null {
  if (period === 'all') return null;
  const now = new Date();
  if (period === 'this_month') {
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }
  const monthsBack = period === '3m' ? 3 : 6;
  return new Date(now.getFullYear(), now.getMonth() - monthsBack + 1, 1).getTime();
}

const PERIOD_LABELS: Record<DashboardPeriod, string> = {
  this_month: 'This Month',
  '3m': 'Last 3 Months',
  '6m': 'Last 6 Months',
  all: 'All Time',
};

const DONUT_COLORS = ['#4f46e5', '#10b981', '#f59e0b', '#f43f5e', '#06b6d4', '#8b5cf6', '#64748b'];

interface DonutTooltipPayloadItem {
  name?: string;
  value?: number;
  payload?: { name: string; value: number; sharePct: string };
}

function SpendingMixTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: DonutTooltipPayloadItem[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0];
  const val = Number(item.value ?? 0);
  const pct = item.payload?.sharePct || '0.0';
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/95 px-3 py-2 text-xs text-slate-50 shadow-xl">
      <p className="font-semibold text-slate-200">{item.name}</p>
      <div className="mt-1 flex items-center gap-3 font-mono tabular-nums">
        <span className="font-bold text-white">₹{val.toLocaleString('en-IN')}</span>
        <span className="text-slate-400">{pct}%</span>
      </div>
    </div>
  );
}

export function Dashboard({ onPageChange }: { onPageChange?: (page?: any) => void } = {}) {
  const { user } = useAuthStore();
  const isAdmin = isAdminUser(user);
  const [stats, setStats] = React.useState({
    totalMembers: 0,
    totalSpent: 0,
    recentExpenses: [] as any[],
    allExpenses: [] as any[],
    members: [] as any[],
    allIncomes: [] as any[],
    onboarding: [] as any[],
  });
  const [loading, setLoading] = React.useState(true);
  const [period, setPeriod] = React.useState<DashboardPeriod>('all');
  const [insights, setInsights] = React.useState<string[]>([]);
  const [insightsError, setInsightsError] = React.useState<string | null>(null);
  const [loadingInsights, setLoadingInsights] = React.useState(false);
  const loadingInsightsRef = React.useRef(false);
  const [isAddOpen, setIsAddOpen] = React.useState(false);
  const [isProjectedOpen, setIsProjectedOpen] = React.useState(false);
  const [isBackingUpPg, setIsBackingUpPg] = React.useState(false);
  const [showUnsettledOnly, setShowUnsettledOnly] = React.useState(false);

  const [recordsModalOpen, setRecordsModalOpen] = React.useState(false);
  const [recordsModalTab, setRecordsModalTab] = React.useState<RecordTabType>('bank_balance');

  const openRecordsModal = (tab: RecordTabType) => {
    setRecordsModalTab(tab);
    setRecordsModalOpen(true);
  };

  const [globalSettings, setGlobalSettings] = React.useState<any>(null);
  const [isBalancesCollapsed, setIsBalancesCollapsed] = React.useState(false);
  const [isEditingTarget, setIsEditingTarget] = React.useState(false);
  const [targetInputVal, setTargetInputVal] = React.useState('');

  const [calendarDate, setCalendarDate] = React.useState(() => new Date());
  const [selectedDayStr, setSelectedDayStr] = React.useState<string>(() => getLocalDateString());

  const [plannedEvents, setPlannedEvents] = React.useState<
    Record<string, Array<{ id: string; text: string; type: 'expense' | 'income' | 'general'; amount?: number }>>
  >(() => {
    try {
      const saved = localStorage.getItem('dashboard_planned_events');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const [newEventText, setNewEventText] = React.useState('');
  const [newEventAmount, setNewEventAmount] = React.useState('');
  const [newEventType, setNewEventType] = React.useState<'expense' | 'income' | 'general'>('general');

  React.useEffect(() => {
    try {
      localStorage.setItem('dashboard_planned_events', JSON.stringify(plannedEvents));
    } catch {
      // ignore storage quota errors
    }
  }, [plannedEvents]);

  React.useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'global'),
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          setGlobalSettings(data);
          if (data.monthlySpentTarget !== undefined) {
            setTargetInputVal(data.monthlySpentTarget.toString());
          }
        } else {
          setGlobalSettings({ sharePrice: 10, monthlySpentTarget: 50000 });
          setTargetInputVal('50000');
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/global')
    );

    return () => unsubSettings();
  }, []);

  const handleSaveTarget = async () => {
    if (!isAdmin) {
      toast.error('Permission Denied: Only administrators can set the monthly target.');
      return;
    }
    const parsed = parseFloat(targetInputVal);
    if (isNaN(parsed) || parsed < 0) {
      toast.error('Please enter a valid non-negative target amount.');
      return;
    }
    const attr = getUserAttribution();
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        {
          sharePrice: globalSettings?.sharePrice ?? 10,
          monthlySpentTarget: parsed,
          updatedAt: Date.now(),
          updatedByName: attr.userName,
        },
        { merge: true }
      );
      toast.success('Monthly target updated');
      setIsEditingTarget(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/global');
    }
  };

  const handleAddPlannedEvent = () => {
    if (!newEventText.trim()) return;
    const parsedAmt = newEventAmount ? parseFloat(newEventAmount) : undefined;
    const item = {
      id: Math.random().toString(36).substring(7),
      text: newEventText.trim(),
      type: newEventType,
      amount: parsedAmt !== undefined && Number.isFinite(parsedAmt) ? parsedAmt : undefined,
    };

    setPlannedEvents((prev) => {
      const dayList = prev[selectedDayStr] || [];
      return {
        ...prev,
        [selectedDayStr]: [...dayList, item],
      };
    });
    setNewEventText('');
    setNewEventAmount('');
    setNewEventType('general');
  };

  const handleDeletePlannedEvent = (dayStr: string, itemId: string) => {
    setPlannedEvents((prev) => {
      const dayList = prev[dayStr] || [];
      const updated = dayList.filter((e) => e.id !== itemId);
      const copy = { ...prev };
      if (updated.length === 0) {
        delete copy[dayStr];
      } else {
        copy[dayStr] = updated;
      }
      return copy;
    });
  };

  const hasFetchedInsights = React.useRef(false);

  const generateAIReview = React.useCallback(
    async (expenses: any[], options?: { force?: boolean; monthlyTarget?: number; totalIncomes?: number }) => {
      if (loadingInsightsRef.current || expenses.length === 0) return;

      const totalAmt = expenses.reduce((s, e) => s + (Number(e?.amount) || 0), 0);
      const fingerprint = `${expenses.length}:${Math.round(totalAmt)}:${expenses[0]?.id || ''}`;

      if (!options?.force) {
        try {
          const cachedRaw = sessionStorage.getItem(AI_INSIGHTS_CACHE_KEY);
          if (cachedRaw) {
            const cached = JSON.parse(cachedRaw);
            if (cached?.fingerprint === fingerprint && Array.isArray(cached?.insights) && cached.insights.length > 0) {
              setInsights(cached.insights);
              setInsightsError(null);
              return;
            }
          }
        } catch {
          // ignore cache read issues
        }
      }

      loadingInsightsRef.current = true;
      setLoadingInsights(true);
      setInsightsError(null);
      try {
        const result = await getSpendingInsights(expenses, {
          monthlyTarget: options?.monthlyTarget,
          totalIncomes: options?.totalIncomes,
        });
        setInsights(result);
        try {
          sessionStorage.setItem(
            AI_INSIGHTS_CACHE_KEY,
            JSON.stringify({ fingerprint, insights: result, cachedAt: Date.now() })
          );
        } catch {
          // ignore cache write issues
        }
      } catch (error: any) {
        setInsightsError(error?.message || 'Unable to generate AI spending insights right now.');
      } finally {
        loadingInsightsRef.current = false;
        setLoadingInsights(false);
      }
    },
    []
  );

  React.useEffect(() => {
    const unsubMembers = onSnapshot(
      collection(db, 'members'),
      (snapshot) => {
        const members = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        setStats((prev) => ({ ...prev, totalMembers: snapshot.size, members }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'members')
    );

    const qExpenses = query(collection(db, 'expenses'), orderBy('createdAt', 'desc'));
    const unsubExpenses = onSnapshot(
      qExpenses,
      (snapshot) => {
        const expenses = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        const total = expenses.reduce((sum, exp: any) => sum + (Number(exp.amount) || 0), 0);
        setStats((prev) => ({
          ...prev,
          totalSpent: total,
          recentExpenses: expenses.slice(0, 6),
          allExpenses: expenses,
        }));
        setLoading(false);

        if (expenses.length > 0 && !hasFetchedInsights.current) {
          hasFetchedInsights.current = true;
          generateAIReview(expenses);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
    );

    const unsubIncomes = onSnapshot(
      collection(db, 'incomes'),
      (snapshot) => {
        const incomes = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        setStats((prev) => ({ ...prev, allIncomes: incomes }));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'incomes')
    );

    let unsubOnboarding = () => {};
    if (isAdmin) {
      unsubOnboarding = onSnapshot(
        collection(db, 'onboarding'),
        (snapshot) => {
          const onboarding = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          setStats((prev) => ({ ...prev, onboarding }));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'onboarding')
      );
    } else {
      setStats((prev) => ({ ...prev, onboarding: [] }));
    }

    return () => {
      unsubMembers();
      unsubExpenses();
      unsubIncomes();
      unsubOnboarding();
    };
  }, [generateAIReview, isAdmin]);

  const handleExportPDF = () => {
    const pdf = new jsPDF();
    pdf.setFontSize(18);
    pdf.text('Organic-O-Eats - Full Financial Report', 14, 20);
    pdf.setFontSize(10);
    pdf.text(`Generated on: ${new Date().toLocaleString()}`, 14, 28);

    const tableData = stats.allExpenses.map((exp) => [
      exp.description,
      `₹${exp.amount.toLocaleString()}`,
      exp.date,
      exp.paidBy === 'bank'
        ? 'Collective Bank'
        : stats.members.find((m) => m.id === exp.paidBy)?.name ||
          (exp.paidBy ? `User (${exp.paidBy.substring(0, 5)}...)` : 'Member'),
      exp.category,
    ]);

    autoTable(pdf, {
      head: [['Description', 'Amount', 'Date', 'Paid By', 'Category']],
      body: tableData,
      startY: 35,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229] },
    });

    const sharePrice = globalSettings?.sharePrice ?? 10;
    const { balances, settlements } = calculateSettlements(
      stats.members,
      stats.allExpenses,
      stats.allIncomes,
      sharePrice
    );

    const myMember = stats.members.find(
      (m) => m.userId === user?.uid || (user?.email && m.email === user.email)
    );

    const peopleWhoOweMe = settlements.filter((s) => myMember && s.to === myMember.id);
    const peopleIOwe = settlements.filter((s) => myMember && s.from === myMember.id);

    let currentY = (pdf as any).lastAutoTable.finalY + 15;
    if (currentY > 210) {
      pdf.addPage();
      currentY = 20;
    }

    pdf.setFontSize(14);
    pdf.text('Group Balance & Settlements', 14, currentY);
    pdf.setFontSize(9);
    pdf.setTextColor(100, 116, 139);
    pdf.text('Optimized debt simplification and net dues calculations.', 14, currentY + 6);
    pdf.setTextColor(0, 0, 0);

    let nextY = currentY + 12;

    if (myMember) {
      pdf.setFillColor(243, 244, 246);
      pdf.rect(14, nextY, 182, 28, 'F');

      pdf.setFontSize(10);
      pdf.setFont('Helvetica', 'bold');
      pdf.text(`Personal Dues Hub (${myMember.name})`, 18, nextY + 6);
      pdf.setFont('Helvetica', 'normal');
      pdf.setFontSize(9);

      const netBal = balances[myMember.id] || 0;
      const balStr =
        netBal >= 0
          ? `Owed to you: +₹${netBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : `You owe: -₹${Math.abs(netBal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

      pdf.text(balStr, 18, nextY + 12);

      let oweDetailsStr: string;
      if (peopleWhoOweMe.length > 0) {
        const detailLines = peopleWhoOweMe.map((s) => {
          const payerName = stats.members.find((m) => m.id === s.from)?.name || 'Member';
          return `${payerName} owes you ₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        });
        oweDetailsStr = `They need to give you: ${detailLines.join(', ')}`;
      } else if (netBal > 0) {
        oweDetailsStr = 'You are owed a net refund from the pool.';
      } else if (netBal < 0 && peopleIOwe.length > 0) {
        const detailLines = peopleIOwe.map((s) => {
          const receiverName = stats.members.find((m) => m.id === s.to)?.name || 'Member';
          return `You owe ${receiverName} ₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        });
        oweDetailsStr = `You need to settle up with: ${detailLines.join(', ')}`;
      } else {
        oweDetailsStr = 'Your ledger is perfectly balanced. No one owes you, and you owe no one!';
      }

      pdf.text(pdf.splitTextToSize(oweDetailsStr, 174), 18, nextY + 18);
      nextY += 34;
    }

    const settlementRows = settlements.map((s) => {
      const debtorName =
        s.from === 'bank'
          ? 'Collective Bank'
          : stats.members.find((m) => m.id === s.from)?.name || `Member (${s.from.substring(0, 5)}...)`;
      const creditorName =
        s.to === 'bank'
          ? 'Collective Bank'
          : stats.members.find((m) => m.id === s.to)?.name || `Member (${s.to.substring(0, 5)}...)`;
      return [
        debtorName,
        creditorName,
        `₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    autoTable(pdf, {
      head: [['Sender (Debtor)', 'Receiver (Creditor)', 'Settlement Amount']],
      body: settlementRows.length > 0 ? settlementRows : [['Balanced', 'Balanced', 'No settlements pending']],
      startY: nextY,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229] },
    });

    downloadPDFFile(pdf, `financial_report_${getLocalDateString()}.pdf`);
  };

  const handleExportExcel = () => {
    const wsExpenses = XLSX.utils.json_to_sheet(
      stats.allExpenses.map((exp) => ({
        Description: exp.description,
        Amount: exp.amount,
        Date: exp.date,
        PaidBy:
          exp.paidBy === 'bank'
            ? 'Collective Bank'
            : stats.members.find((m) => m.id === exp.paidBy)?.name ||
              (exp.paidBy ? `User (${exp.paidBy.substring(0, 5)}...)` : 'Member'),
        Category: exp.category,
        SplitType: exp.splitType,
      }))
    );
    const wsIncomes = XLSX.utils.json_to_sheet(
      stats.allIncomes.map((inc) => ({
        Source: inc.source,
        Amount: inc.amount,
        Date: inc.date,
        Category: inc.category,
        SubmittedToBank: inc.submittedToBank !== false && inc.submittedToBank !== 'no' ? 'Yes' : 'Pending',
        Notes: inc.notes || '',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsExpenses, 'Expenses');
    XLSX.utils.book_append_sheet(wb, wsIncomes, 'Incomes');
    XLSX.writeFile(wb, `financial_report_${getLocalDateString()}.xlsx`);
  };

  const handleExportJsonBackup = () => {
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        organization: globalSettings?.orgName || 'Organic-O-Eats MPCS. Ltd',
        counts: {
          members: stats.members.length,
          expenses: stats.allExpenses.length,
          incomes: stats.allIncomes.length,
          onboarding: stats.onboarding.length,
        },
        data: {
          members: stats.members,
          expenses: stats.allExpenses,
          incomes: stats.allIncomes,
          onboarding: stats.onboarding,
          settings: globalSettings,
          plannedEvents,
        },
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `organic_o_eats_backup_${getLocalDateString()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Full JSON backup downloaded');
    } catch {
      toast.error('Failed to export JSON backup');
    }
  };

  const handleQuickPostgresBackup = async () => {
    if (!isAdmin) {
      toast.error('Only administrators can sync database backups.');
      return;
    }
    if (!auth.currentUser) {
      toast.error('You must be signed in to sync backups.');
      return;
    }
    setIsBackingUpPg(true);
    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const response = await fetch('/api/backup/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          expenses: stats.allExpenses,
          incomes: stats.allIncomes,
          members: stats.members,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.error || 'Backup sync request failed');
      }
      toast.success(`Backup synced ${data.count} records to Render PostgreSQL`);
    } catch (err: any) {
      toast.error(`Backup sync skipped: ${err?.message || err}`);
    } finally {
      setIsBackingUpPg(false);
    }
  };

  const periodExpenses = React.useMemo(() => {
    const cutoff = getPeriodCutoffMs(period);
    if (cutoff === null) return stats.allExpenses;
    return stats.allExpenses.filter((exp) => parseItemTimestamp(exp) >= cutoff);
  }, [stats.allExpenses, period]);

  const periodIncomes = React.useMemo(() => {
    const cutoff = getPeriodCutoffMs(period);
    if (cutoff === null) return stats.allIncomes;
    return stats.allIncomes.filter((inc) => parseItemTimestamp(inc) >= cutoff);
  }, [stats.allIncomes, period]);

  const periodSpentTotal = React.useMemo(
    () => periodExpenses.reduce((sum, exp: any) => sum + (Number(exp.amount) || 0), 0),
    [periodExpenses]
  );

  const periodIncomeTotal = React.useMemo(
    () => periodIncomes.reduce((sum, inc: any) => sum + (parseFloat(inc.amount) || 0), 0),
    [periodIncomes]
  );

  const momSpentComparison = React.useMemo(() => {
    const now = new Date();
    const curPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevPrefix = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

    let curTotal = 0;
    let prevTotal = 0;
    stats.allExpenses.forEach((exp: any) => {
      const d = typeof exp.date === 'string' ? exp.date : '';
      const amt = Number(exp.amount) || 0;
      if (d.startsWith(curPrefix)) curTotal += amt;
      else if (d.startsWith(prevPrefix)) prevTotal += amt;
    });

    if (prevTotal <= 0) return null;
    const pct = Math.round(((curTotal - prevTotal) / prevTotal) * 100);
    return {
      pct,
      label: `${pct >= 0 ? '+' : ''}${pct}% vs last mo`,
      isUp: pct > 0,
    };
  }, [stats.allExpenses]);

  const { memberBalances, topSettlement } = React.useMemo(() => {
    const sharePrice = globalSettings?.sharePrice ?? 10;
    const { balances, settlements } = calculateSettlements(
      stats.members,
      stats.allExpenses,
      stats.allIncomes,
      sharePrice
    );
    const rows = Object.entries(balances)
      .filter(([id]) => id !== 'bank')
      .map(([id, balance]) => ({
        id,
        name: stats.members.find((m) => m.id === id)?.name || `User (${id.substring(0, 5)}...)`,
        balance,
      }))
      .sort((a, b) => b.balance - a.balance);

    const firstSettlement = settlements[0]
      ? {
          fromName:
            settlements[0].from === 'bank'
              ? 'Bank'
              : stats.members.find((m) => m.id === settlements[0].from)?.name || 'Member',
          toName:
            settlements[0].to === 'bank'
              ? 'Bank'
              : stats.members.find((m) => m.id === settlements[0].to)?.name || 'Member',
          amount: settlements[0].amount,
          count: settlements.length,
        }
      : null;

    return { memberBalances: rows, topSettlement: firstSettlement };
  }, [stats.members, stats.allExpenses, stats.allIncomes, globalSettings]);

  const visibleMemberBalances = React.useMemo(() => {
    if (!showUnsettledOnly) return memberBalances;
    return memberBalances.filter((mb) => Math.abs(mb.balance) >= 1);
  }, [memberBalances, showUnsettledOnly]);

  const dynamicTotalIncome = React.useMemo(() => {
    return (stats.allIncomes || []).reduce((sum, inc: any) => sum + (parseFloat(inc.amount) || 0), 0);
  }, [stats.allIncomes]);

  const bankBalance = React.useMemo(() => {
    const inboundTotal = (stats.allIncomes || [])
      .filter((inc: any) => inc.submittedToBank !== false && inc.submittedToBank !== 'no')
      .reduce((sum, inc: any) => sum + (parseFloat(inc.amount) || 0), 0);
    const outboundTotal = (stats.allExpenses || [])
      .filter((exp: any) => exp.paidBy === 'bank')
      .reduce((sum, exp: any) => sum + (parseFloat(exp.amount) || 0), 0);
    return inboundTotal - outboundTotal;
  }, [stats.allIncomes, stats.allExpenses]);

  const pendingDeposits = React.useMemo(() => {
    const list = (stats.allIncomes || []).filter(
      (inc: any) => inc.submittedToBank === false || inc.submittedToBank === 'no'
    );
    const total = list.reduce((sum, inc: any) => sum + (parseFloat(inc.amount) || 0), 0);
    return { count: list.length, total };
  }, [stats.allIncomes]);

  const bankLedger = React.useMemo(() => {
    const loggedInbounds = (stats.allIncomes || [])
      .filter((inc: any) => inc.submittedToBank !== false && inc.submittedToBank !== 'no')
      .map((inc: any) => ({
        id: inc.id,
        type: 'inbound',
        description: inc.source,
        amount: parseFloat(inc.amount) || 0,
        date: inc.date || getLocalDateString(),
        category: inc.category,
        notes: inc.notes || '',
      }));

    const outbound = (stats.allExpenses || [])
      .filter((exp: any) => exp.paidBy === 'bank')
      .map((exp: any) => ({
        id: exp.id,
        type: 'outbound',
        description: exp.description,
        amount: parseFloat(exp.amount) || 0,
        date: exp.date,
        category: exp.category,
        notes: exp.notes || '',
      }));

    return [...loggedInbounds, ...outbound].sort((a, b) => {
      const timeA = a.date ? new Date(a.date).getTime() : 0;
      const timeB = b.date ? new Date(b.date).getTime() : 0;
      return timeB - timeA;
    });
  }, [stats.allIncomes, stats.allExpenses]);

  const targetBudget = globalSettings?.monthlySpentTarget ?? 50000;

  const targetDaysInfo = React.useMemo(() => {
    const today = new Date();
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const isCurrentMonthView = today.getFullYear() === year && today.getMonth() === month;
    const daysElapsed = isCurrentMonthView ? Math.max(1, today.getDate()) : totalDays;
    const daysRemaining = isCurrentMonthView ? Math.max(1, totalDays - today.getDate()) : totalDays;
    return {
      totalDays,
      daysElapsed,
      daysRemaining,
      isCurrentMonthView,
    };
  }, [calendarDate]);

  const currentMonthStr = React.useMemo(() => {
    const yr = calendarDate.getFullYear();
    const mo = String(calendarDate.getMonth() + 1).padStart(2, '0');
    return `${yr}-${mo}`;
  }, [calendarDate]);

  const expensesThisCalendarMonth = React.useMemo(() => {
    return stats.allExpenses.filter((exp: any) => exp.date && exp.date.startsWith(currentMonthStr));
  }, [stats.allExpenses, currentMonthStr]);

  const totalSpentThisCalendarMonth = React.useMemo(() => {
    return expensesThisCalendarMonth.reduce((sum, exp: any) => sum + (Number(exp.amount) || 0), 0);
  }, [expensesThisCalendarMonth]);

  const projectedMonthSpend = React.useMemo(() => {
    if (!targetDaysInfo.isCurrentMonthView) return totalSpentThisCalendarMonth;
    return Math.round((totalSpentThisCalendarMonth / targetDaysInfo.daysElapsed) * targetDaysInfo.totalDays);
  }, [totalSpentThisCalendarMonth, targetDaysInfo]);

  const calendarDays = React.useMemo(() => {
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const firstDayOfMonth = new Date(year, month, 1);
    const startDayOfWeek = firstDayOfMonth.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const days: Array<{ dateStr: string; dayNum: number; isCurrentMonth: boolean; key: string }> = [];

    const prevMonthDays = new Date(year, month, 0).getDate();
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const dNum = prevMonthDays - i;
      const prevM = month === 0 ? 11 : month - 1;
      const prevY = month === 0 ? year - 1 : year;
      const dStr = `${prevY}-${String(prevM + 1).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      days.push({ dateStr: dStr, dayNum: dNum, isCurrentMonth: false, key: `prev-${dStr}` });
    }

    for (let i = 1; i <= daysInMonth; i++) {
      const dStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ dateStr: dStr, dayNum: i, isCurrentMonth: true, key: `curr-${dStr}` });
    }

    const remaining = 42 - days.length;
    for (let i = 1; i <= remaining; i++) {
      const nextM = month === 11 ? 0 : month + 1;
      const nextY = month === 11 ? year + 1 : year;
      const dStr = `${nextY}-${String(nextM + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ dateStr: dStr, dayNum: i, isCurrentMonth: false, key: `next-${dStr}` });
    }
    return days;
  }, [calendarDate]);

  const getDailyDetails = React.useCallback(
    (dateStr: string) => {
      const expenses = stats.allExpenses.filter((e) => e.date === dateStr);
      const incomes = stats.allIncomes.filter((inc) => inc.date === dateStr);
      const planned = plannedEvents[dateStr] || [];
      return { expenses, incomes, planned };
    },
    [stats.allExpenses, stats.allIncomes, plannedEvents]
  );

  const categoryData = React.useMemo(() => {
    const cats: Record<string, number> = {};
    let sumAll = 0;
    periodExpenses.forEach((exp: any) => {
      const amt = Number(exp.amount) || 0;
      if (amt <= 0) return;
      const cat = exp.category || 'Other';
      cats[cat] = (cats[cat] || 0) + amt;
      sumAll += amt;
    });
    const sorted = Object.entries(cats)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const top = sorted.slice(0, 6);
    if (sorted.length > 6) {
      const otherVal = sorted.slice(6).reduce((s, item) => s + item.value, 0);
      top.push({ name: 'Other', value: otherVal });
    }
    return top.map((item) => ({
      ...item,
      sharePct: sumAll > 0 ? ((item.value / sumAll) * 100).toFixed(1) : '0.0',
    }));
  }, [periodExpenses]);

  if (loading) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const sharePrice = globalSettings?.sharePrice ?? 10;
  const totalSharesPool = stats.members.reduce((sum, m) => sum + (Number(m.shares) || 0), 0);
  const totalOnboardingShares = (stats.onboarding || []).reduce(
    (sum, item) => sum + (parseFloat(item.shares) || 0),
    0
  );
  const expectedShareSaleValue = totalOnboardingShares * sharePrice;
  const netCashflow = periodIncomeTotal - periodSpentTotal;

  const budgetUsagePct =
    targetBudget > 0 ? Math.min(100, Math.round((totalSpentThisCalendarMonth / targetBudget) * 100)) : 0;
  const budgetRatio = targetBudget > 0 ? totalSpentThisCalendarMonth / targetBudget : 0;

  const triageItems: Array<{
    id: string;
    tone: 'amber' | 'rose' | 'indigo';
    text: string;
    actionLabel: string;
    onAction: () => void;
  }> = [];

  if (pendingDeposits.count > 0) {
    triageItems.push({
      id: 'pending-deposits',
      tone: 'amber',
      text: `${pendingDeposits.count} cash income ${pendingDeposits.count === 1 ? 'entry' : 'entries'} (₹${pendingDeposits.total.toLocaleString('en-IN')}) awaiting bank deposit.`,
      actionLabel: 'Deposit / Review',
      onAction: () => openRecordsModal('pending_deposits'),
    });
  }

  if (budgetRatio >= 0.8) {
    triageItems.push({
      id: 'budget-alert',
      tone: budgetRatio > 1 ? 'rose' : 'amber',
      text:
        budgetRatio > 1
          ? `Monthly spend exceeds your ₹${targetBudget.toLocaleString('en-IN')} target by ₹${(totalSpentThisCalendarMonth - targetBudget).toLocaleString('en-IN')}.`
          : `Monthly spend is at ${Math.round(budgetRatio * 100)}% of your ₹${targetBudget.toLocaleString('en-IN')} target.`,
      actionLabel: 'Inspect Expenses',
      onAction: () => openRecordsModal('total_spent'),
    });
  }

  if (topSettlement && onPageChange) {
    triageItems.push({
      id: 'top-settlement',
      tone: 'indigo',
      text: `${topSettlement.count} member ${topSettlement.count === 1 ? 'settlement' : 'settlements'} pending — largest: ${topSettlement.fromName} → ${topSettlement.toName} (₹${topSettlement.amount.toLocaleString('en-IN')}).`,
      actionLabel: 'Settle Up',
      onAction: () => onPageChange('settlements'),
    });
  }

  return (
    <div className="space-y-6">
      {/* Header + Period Controls + Backup & Actions */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="text-xl md:text-2xl font-bold tracking-tight text-foreground">
            Financial Overview
          </h2>
          <p className="text-xs md:text-sm text-muted-foreground">
            Real-time cooperative cash position, member balances, and operational ledger for{' '}
            {globalSettings?.orgName || 'Organic-O-Eats'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-0.5"
            role="group"
            aria-label="Dashboard reporting period"
          >
            {(['this_month', '3m', '6m', 'all'] as DashboardPeriod[]).map((pKey) => (
              <button
                key={pKey}
                type="button"
                onClick={() => setPeriod(pKey)}
                className={cn(
                  'rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap',
                  period === pKey
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {PERIOD_LABELS[pKey]}
              </button>
            ))}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="sm" className="h-9 gap-2 text-xs text-foreground">
                  <FileDown className="h-4 w-4" />
                  <span>Export & Backup</span>
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-56 text-foreground">
              <DropdownMenuItem onClick={handleExportPDF} className="cursor-pointer gap-2">
                <FileDown className="h-4 w-4 text-rose-500" /> Export PDF Report
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportExcel} className="cursor-pointer gap-2">
                <FileSpreadsheet className="h-4 w-4 text-emerald-500" /> Export Excel Workbook
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleExportJsonBackup} className="cursor-pointer gap-2">
                <FileJson className="h-4 w-4 text-indigo-500" /> Download Full JSON Backup
              </DropdownMenuItem>
              {isAdmin && (
                <DropdownMenuItem
                  onClick={handleQuickPostgresBackup}
                  disabled={isBackingUpPg}
                  className="cursor-pointer gap-2"
                >
                  <DatabaseBackup className="h-4 w-4 text-amber-500" />
                  {isBackingUpPg ? 'Syncing PostgreSQL...' : 'Sync Render PostgreSQL Backup'}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            onClick={() => setIsAddOpen(true)}
            size="sm"
            className="h-9 gap-2 text-xs shadow-sm"
          >
            <Plus className="h-4 w-4" />
            <span>Log Entry</span>
          </Button>
        </div>
      </div>

      <AddExpenseDialog open={isAddOpen} onOpenChange={setIsAddOpen} />

      <DashboardRecordsModal
        open={recordsModalOpen}
        onOpenChange={setRecordsModalOpen}
        initialTab={recordsModalTab}
        allExpenses={stats.allExpenses}
        allIncomes={stats.allIncomes}
        members={stats.members}
        user={user}
        isAdmin={isAdmin}
      />

      {/* Projected Share Sales Modal */}
      <Dialog open={isProjectedOpen} onOpenChange={setIsProjectedOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden p-0 text-foreground sm:max-w-[500px]">
          <DialogHeader className="border-b p-6 pb-4">
            <DialogTitle className="flex items-center gap-2">
              <PiggyBank className="h-5 w-5 text-indigo-500" />
              Projected Share Sales
            </DialogTitle>
            <DialogDescription>
              Upcoming share commitments from candidates currently in the onboarding queue.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="grid grid-cols-2 gap-4 rounded-xl border border-indigo-500/20 bg-indigo-500/10 p-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400">
                  Total Projected Shares
                </p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-foreground">
                  {totalOnboardingShares} Units
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  Expected Sales Value
                </p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-foreground">
                  ₹{expectedShareSaleValue.toLocaleString('en-IN')}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Candidates in Queue ({stats.onboarding?.length || 0})
              </p>
              <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
                {stats.onboarding && stats.onboarding.length > 0 ? (
                  stats.onboarding.map((record) => {
                    const recShares = parseFloat(record.shares) || 0;
                    return (
                      <div
                        key={record.id}
                        className="flex items-center justify-between rounded-lg border border-border/50 bg-card p-3"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-500/10 text-xs font-bold text-indigo-500">
                            {record.name[0]}
                          </div>
                          <div>
                            <p className="text-sm font-semibold text-foreground">{record.name}</p>
                            <p className="text-xs capitalize text-muted-foreground">
                              {record.suggestedRole} · {record.gender || 'unassigned'}
                            </p>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <p className="text-sm font-bold text-foreground">{recShares} Shares</p>
                          <p className="text-xs text-muted-foreground">
                            ₹{(recShares * sharePrice).toLocaleString('en-IN')}
                          </p>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
                    No candidates in onboarding queue.
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Primary Verdict KPI Row (4 Cards) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <VerdictCard
          title="Bank Balance"
          value={`₹${bankBalance.toLocaleString('en-IN')}`}
          subtitle="Deposited income minus bank-paid spend"
          statusText={bankBalance >= 0 ? 'Positive reserve' : 'Overdrawn'}
          statusTone={bankBalance >= 0 ? 'emerald' : 'rose'}
          icon={<PiggyBank className="h-4 w-4" />}
          clickHint="View & edit bank ledger"
          onClick={() => openRecordsModal('bank_balance')}
        />
        <VerdictCard
          title="Total Income"
          value={`₹${periodIncomeTotal.toLocaleString('en-IN')}`}
          subtitle={`${periodIncomes.length} entries · ${PERIOD_LABELS[period]}`}
          statusText={`All-time: ₹${dynamicTotalIncome.toLocaleString('en-IN')}`}
          statusTone="neutral"
          icon={<Wallet className="h-4 w-4" />}
          clickHint="View & edit revenues"
          onClick={() => openRecordsModal('total_income')}
        />
        <VerdictCard
          title="Total Spent"
          value={`₹${periodSpentTotal.toLocaleString('en-IN')}`}
          subtitle={`${periodExpenses.length} expenses · ${PERIOD_LABELS[period]}`}
          statusText={momSpentComparison ? momSpentComparison.label : 'No prior month baseline'}
          statusTone={
            momSpentComparison ? (momSpentComparison.isUp ? 'rose' : 'emerald') : 'neutral'
          }
          icon={<Receipt className="h-4 w-4" />}
          clickHint="View & edit expenses"
          onClick={() => openRecordsModal('total_spent')}
        />
        <VerdictCard
          title="Net Cashflow"
          value={`${netCashflow >= 0 ? '+' : '-'}₹${Math.abs(netCashflow).toLocaleString('en-IN')}`}
          subtitle={`${PERIOD_LABELS[period]} net operating delta`}
          statusText={netCashflow >= 0 ? 'Operating surplus' : 'Operating deficit'}
          statusTone={netCashflow >= 0 ? 'emerald' : 'rose'}
          icon={<TrendingUp className="h-4 w-4" />}
          clickHint="View full cashflow timeline"
          onClick={() => openRecordsModal('cashflow')}
        />
      </div>

      {/* Operational & Equity Strip (3 Cards — Click Targets Preserved) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <CompactMetricCard
          title="Left to Deposit to Bank"
          value={`₹${pendingDeposits.total.toLocaleString('en-IN')}`}
          meta={
            pendingDeposits.count > 0
              ? `${pendingDeposits.count} cash ${pendingDeposits.count === 1 ? 'record' : 'records'} pending`
              : 'All cash receipts deposited'
          }
          tone={pendingDeposits.count > 0 ? 'amber' : 'emerald'}
          onClick={() => openRecordsModal('pending_deposits')}
          actionLabel="Deposit logs"
        />
        <CompactMetricCard
          title="Active Members"
          value={stats.totalMembers.toString()}
          meta={`${totalSharesPool.toLocaleString('en-IN')} shares · ₹${(totalSharesPool * sharePrice).toLocaleString('en-IN')} pool`}
          tone="neutral"
          onClick={() => openRecordsModal('members')}
          actionLabel="Manage roster"
        />
        <CompactMetricCard
          title="Expected Share Sales"
          value={`₹${expectedShareSaleValue.toLocaleString('en-IN')}`}
          meta={`${totalOnboardingShares} candidate shares in onboarding queue`}
          tone="indigo"
          onClick={() => setIsProjectedOpen(true)}
          actionLabel="View queue"
        />
      </div>

      {/* Actionable Triage Strip */}
      {triageItems.length > 0 && (
        <div className="rounded-xl border border-border/60 bg-card p-3.5 shadow-sm">
          <div className="flex flex-col gap-2.5 divide-y divide-border/50">
            {triageItems.map((item, idx) => (
              <div
                key={item.id}
                className={cn(
                  'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
                  idx > 0 && 'pt-2.5'
                )}
              >
                <div className="flex items-center gap-2.5 text-xs text-foreground">
                  <AlertCircle
                    className={cn(
                      'h-4 w-4 shrink-0',
                      item.tone === 'rose'
                        ? 'text-rose-500'
                        : item.tone === 'amber'
                          ? 'text-amber-500'
                          : 'text-indigo-500'
                    )}
                  />
                  <span>{item.text}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={item.onAction}
                  className="h-7 self-start px-3 text-xs font-semibold sm:self-auto"
                >
                  {item.actionLabel}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Cash Flow Time-Series + Full-Period Spending Mix */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DashboardCashflowChart
            expenses={periodExpenses}
            incomes={periodIncomes}
            period={period}
            onLogEntry={() => setIsAddOpen(true)}
          />
        </div>

        <Card className="border border-border/60 bg-card shadow-sm lg:col-span-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-base sm:text-lg font-bold text-foreground">
              Spending Mix
            </CardTitle>
            <CardDescription className="text-xs">
              Category allocation across {PERIOD_LABELS[period].toLowerCase()}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {categoryData.length > 0 ? (
              <>
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <RePieChart>
                      <Pie
                        data={categoryData}
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={82}
                        paddingAngle={3}
                        dataKey="value"
                        isAnimationActive={false}
                      >
                        {categoryData.map((entry, index) => (
                          <Cell
                            key={entry.name}
                            fill={DONUT_COLORS[index % DONUT_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip content={<SpendingMixTooltip />} />
                    </RePieChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 space-y-2 border-t border-border/50 pt-3">
                  {categoryData.map((item, i) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between text-xs text-foreground"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: DONUT_COLORS[i % DONUT_COLORS.length] }}
                        />
                        <span className="truncate font-medium text-muted-foreground">{item.name}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="font-semibold text-foreground">
                          ₹{item.value.toLocaleString('en-IN')}
                        </span>
                        <span className="w-11 text-right text-muted-foreground">
                          {item.sharePct}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex h-[260px] flex-col items-center justify-center rounded-lg border border-dashed border-border/60 bg-muted/15 text-center">
                <p className="text-xs font-medium text-muted-foreground">
                  No expenses recorded in this period.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Monthly Budget Target & Interactive Spending Calendar */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="flex flex-col justify-between border border-border/60 bg-card shadow-sm lg:col-span-1">
          <div>
            <CardHeader className="border-b border-border/50 pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
                  <Target className="h-4 w-4 text-primary" />
                  Monthly Target Tracker
                </CardTitle>
                {!isEditingTarget ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setIsEditingTarget(true)}
                    className={cn(
                      'h-8 w-8 text-muted-foreground hover:text-foreground',
                      !isAdmin && 'hidden'
                    )}
                    title="Change Monthly Budget Limit"
                  >
                    <Edit2 className="h-4 w-4 text-primary" />
                  </Button>
                ) : (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleSaveTarget}
                      className="h-8 w-8 text-emerald-500 hover:text-emerald-400"
                      title="Save Limit"
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setTargetInputVal(targetBudget.toString());
                        setIsEditingTarget(false);
                      }}
                      className="h-8 w-8 text-rose-500 hover:text-rose-400"
                      title="Cancel"
                    >
                      <ChevronDown className="h-4 w-4 rotate-90" />
                    </Button>
                  </div>
                )}
              </div>
              <CardDescription className="text-xs">
                Real-time month spend vs. target for{' '}
                {calendarDate.toLocaleString('default', { month: 'long', year: 'numeric' })}.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-5 pt-5">
              {isEditingTarget && (
                <div className="space-y-2 rounded-lg border border-border/60 bg-muted/30 p-3">
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Configure Monthly Budget Target (₹)
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-2.5 text-xs font-semibold text-muted-foreground">
                        ₹
                      </span>
                      <Input
                        type="number"
                        value={targetInputVal}
                        onChange={(e) => setTargetInputVal(e.target.value)}
                        className="h-9 pl-6 font-mono font-semibold text-foreground"
                        placeholder="50000"
                      />
                    </div>
                    <Button onClick={handleSaveTarget} className="h-9 gap-1 px-3 text-xs">
                      <Check className="h-3.5 w-3.5" /> Set
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="flex items-end justify-between">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Threshold Usage
                    </p>
                    <p className="font-mono text-2xl font-bold tabular-nums text-foreground">
                      {budgetUsagePct}%
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                      Month Spent
                    </p>
                    <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      ₹{totalSpentThisCalendarMonth.toLocaleString('en-IN')}{' '}
                      <span className="text-xs font-normal text-muted-foreground">
                        / ₹{targetBudget.toLocaleString('en-IN')}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted p-[2px]">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-500',
                      budgetRatio > 1.0
                        ? 'bg-rose-500'
                        : budgetRatio > 0.75
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    )}
                    style={{ width: `${budgetUsagePct}%` }}
                  />
                </div>
              </div>

              <div
                className={cn(
                  'flex gap-2.5 rounded-lg border p-3 text-xs leading-relaxed',
                  budgetRatio > 1.0
                    ? 'border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    : budgetRatio > 0.75
                      ? 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                )}
              >
                {budgetRatio > 1.0 ? (
                  <>
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <p>
                      Over budget by{' '}
                      <span className="font-mono font-semibold tabular-nums">
                        ₹{(totalSpentThisCalendarMonth - targetBudget).toLocaleString('en-IN')}
                      </span>
                      . Halt non-essential spending or review entries.
                    </p>
                  </>
                ) : budgetRatio > 0.75 ? (
                  <>
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    <p>
                      At {Math.round(budgetRatio * 100)}% of budget allowance. Keep bulk outlays monitored.
                    </p>
                  </>
                ) : (
                  <>
                    <PiggyBank className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    <p>
                      Within planned limits ({Math.round(budgetRatio * 100)}% utilized for this month).
                    </p>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-border/50 pt-3">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Remaining Fund
                  </p>
                  <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-foreground">
                    ₹{Math.max(0, targetBudget - totalSpentThisCalendarMonth).toLocaleString('en-IN')}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Safe pace: ₹
                    {Math.max(
                      0,
                      Math.round((targetBudget - totalSpentThisCalendarMonth) / targetDaysInfo.daysRemaining)
                    ).toLocaleString('en-IN')}
                    /day
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Projected Month-End
                  </p>
                  <p
                    className={cn(
                      'mt-0.5 font-mono text-base font-bold tabular-nums',
                      projectedMonthSpend > targetBudget
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground'
                    )}
                  >
                    ₹{projectedMonthSpend.toLocaleString('en-IN')}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {targetDaysInfo.isCurrentMonthView
                      ? `Based on ${targetDaysInfo.daysElapsed} elapsed days`
                      : 'Closed calendar month'}
                  </p>
                </div>
              </div>
            </CardContent>
          </div>
        </Card>

        {/* Interactive Spending Calendar & Planner Hub */}
        <Card className="flex select-none flex-col border border-border/60 bg-card shadow-sm lg:col-span-2">
          <CardHeader className="flex flex-col space-y-2 border-b border-border/50 pb-3 sm:flex-row sm:items-center sm:justify-between sm:space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
                <Calendar className="h-4 w-4 text-primary" />
                Interactive Spending Calendar
              </CardTitle>
              <CardDescription className="text-xs">
                Inspect daily activity or log planned milestones.
              </CardDescription>
            </div>

            <div className="flex items-center gap-1.5 self-start rounded-lg border border-border/60 bg-muted/30 p-1 sm:self-auto">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs font-semibold text-foreground"
                onClick={() => {
                  const now = new Date();
                  setCalendarDate(now);
                  setSelectedDayStr(getLocalDateString(now));
                }}
              >
                Today
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                onClick={() => {
                  setCalendarDate((prev) => {
                    const next = new Date(prev);
                    next.setMonth(prev.getMonth() - 1);
                    return next;
                  });
                }}
                title="Previous Month"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              <div className="flex items-center gap-1 px-1">
                <select
                  aria-label="Select calendar month"
                  value={calendarDate.getMonth()}
                  onChange={(e) => {
                    const newMonth = parseInt(e.target.value, 10);
                    setCalendarDate((prev) => {
                      const next = new Date(prev);
                      next.setMonth(newMonth);
                      return next;
                    });
                  }}
                  className="h-auto cursor-pointer border-none bg-transparent py-0 text-xs font-bold uppercase tracking-wider text-foreground focus:outline-none focus:ring-0"
                >
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <option key={idx} value={idx} className="bg-popover text-popover-foreground">
                      {new Date(2026, idx, 1).toLocaleString('default', { month: 'short' })}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Select calendar year"
                  value={calendarDate.getFullYear()}
                  onChange={(e) => {
                    const newYear = parseInt(e.target.value, 10);
                    setCalendarDate((prev) => {
                      const next = new Date(prev);
                      next.setFullYear(newYear);
                      return next;
                    });
                  }}
                  className="h-auto cursor-pointer border-none bg-transparent py-0 font-mono text-xs font-bold tracking-wider text-primary focus:outline-none focus:ring-0"
                >
                  {Array.from({ length: 16 }).map((_, idx) => {
                    const yr = new Date().getFullYear() - 5 + idx;
                    return (
                      <option key={yr} value={yr} className="bg-popover text-popover-foreground">
                        {yr}
                      </option>
                    );
                  })}
                </select>
              </div>

              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                onClick={() => {
                  setCalendarDate((prev) => {
                    const next = new Date(prev);
                    next.setMonth(prev.getMonth() + 1);
                    return next;
                  });
                }}
                title="Next Month"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="grid grid-cols-1 gap-6 p-5 md:grid-cols-5">
            <div className="space-y-2 md:col-span-3">
              <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Su</span>
                <span>Mo</span>
                <span>Tu</span>
                <span>We</span>
                <span>Th</span>
                <span>Fr</span>
                <span>Sa</span>
              </div>

              <div className="grid grid-cols-7 gap-1">
                {calendarDays.map((day) => {
                  const { expenses, incomes, planned } = getDailyDetails(day.dateStr);
                  const dayExpSum = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
                  const dayIncSum = incomes.reduce((sum, inc) => sum + (Number(inc.amount) || 0), 0);
                  const isSelected = day.dateStr === selectedDayStr;
                  const isToday = getLocalDateString() === day.dateStr;

                  return (
                    <button
                      type="button"
                      key={day.key}
                      onClick={() => setSelectedDayStr(day.dateStr)}
                      className={cn(
                        'relative flex min-h-[52px] cursor-pointer flex-col justify-between overflow-hidden rounded-lg border p-1.5 text-left transition-all duration-150',
                        !day.isCurrentMonth && 'bg-muted/20 opacity-35',
                        isSelected
                          ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
                          : 'border-border/50 bg-background hover:bg-muted/40',
                        isToday && !isSelected && 'border-amber-500/60 bg-amber-500/5'
                      )}
                    >
                      <span
                        className={cn(
                          'mb-1 block font-mono text-[11px] font-semibold tabular-nums',
                          isToday ? 'font-bold text-amber-500' : 'text-foreground',
                          isSelected && 'text-primary'
                        )}
                      >
                        {day.dayNum}
                      </span>

                      <div className="mt-auto w-full space-y-[2px] font-mono tabular-nums">
                        {dayExpSum > 0 && (
                          <span className="block truncate text-[9px] font-semibold leading-none text-rose-500">
                            -₹{dayExpSum >= 1000 ? `${(dayExpSum / 1000).toFixed(0)}k` : dayExpSum}
                          </span>
                        )}
                        {dayIncSum > 0 && (
                          <span className="block truncate text-[9px] font-semibold leading-none text-emerald-500">
                            +₹{dayIncSum >= 1000 ? `${(dayIncSum / 1000).toFixed(0)}k` : dayIncSum}
                          </span>
                        )}
                        {planned.length > 0 && (
                          <div className="flex flex-wrap items-center gap-[3px] pt-[1px]">
                            {planned.map((item, idx) => (
                              <div
                                key={item.id || idx}
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  item.type === 'expense'
                                    ? 'bg-rose-400'
                                    : item.type === 'income'
                                      ? 'bg-emerald-400'
                                      : 'bg-indigo-400'
                                )}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex h-full flex-col justify-between space-y-4 border-t border-border/50 pt-4 md:col-span-2 md:border-l md:border-t-0 md:pl-5 md:pt-0">
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-primary">
                    <CalendarDays className="h-4 w-4 text-primary" /> Planner Hub
                  </h4>
                  <span className="text-xs font-medium text-muted-foreground">
                    {(() => {
                      const [y, m, d] = selectedDayStr.split('-');
                      if (!y || !m || !d) return selectedDayStr;
                      const dt = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
                      return dt.toLocaleDateString('default', {
                        month: 'short',
                        day: 'numeric',
                        weekday: 'short',
                      });
                    })()}
                  </span>
                </div>

                <div className="max-h-[165px] space-y-2 overflow-y-auto pr-1">
                  {(() => {
                    const { expenses, incomes, planned } = getDailyDetails(selectedDayStr);
                    const hasLogged = expenses.length > 0 || incomes.length > 0 || planned.length > 0;

                    if (!hasLogged) {
                      return (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          No transactions or milestones on this date.
                        </p>
                      );
                    }

                    return (
                      <div className="space-y-2">
                        {planned.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between rounded-lg border border-indigo-500/20 bg-indigo-500/5 p-2 text-xs text-foreground"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 shrink-0 rounded-full',
                                  item.type === 'expense'
                                    ? 'bg-rose-500'
                                    : item.type === 'income'
                                      ? 'bg-emerald-500'
                                      : 'bg-indigo-500'
                                )}
                              />
                              <span className="truncate font-medium">{item.text}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {item.amount !== undefined && (
                                <span className="font-mono font-semibold tabular-nums">
                                  ₹{item.amount.toLocaleString('en-IN')}
                                </span>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleDeletePlannedEvent(selectedDayStr, item.id)}
                                className="h-5 w-5 text-muted-foreground hover:text-rose-500"
                                title="Delete Milestone"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          </div>
                        ))}

                        {expenses.map((e: any) => (
                          <div
                            key={e.id}
                            className="flex items-center justify-between rounded-lg border border-rose-500/20 bg-rose-500/5 p-2 text-xs text-foreground"
                          >
                            <span className="truncate text-muted-foreground">
                              Exp: <strong className="text-foreground">{e.description}</strong>
                            </span>
                            <span className="font-mono font-bold tabular-nums text-rose-500">
                              ₹{Number(e.amount).toLocaleString('en-IN')}
                            </span>
                          </div>
                        ))}

                        {incomes.map((inc: any) => (
                          <div
                            key={inc.id}
                            className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2 text-xs text-foreground"
                          >
                            <span className="truncate text-muted-foreground">
                              Inc: <strong className="text-foreground">{inc.source}</strong>
                            </span>
                            <span className="font-mono font-bold tabular-nums text-emerald-500">
                              ₹{Number(inc.amount).toLocaleString('en-IN')}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="space-y-2 border-t border-border/50 pt-3">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Add Planned Milestone
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="text"
                    placeholder="e.g. Bulk ingredients"
                    value={newEventText}
                    onChange={(e) => setNewEventText(e.target.value)}
                    className="h-8 bg-background text-xs text-foreground"
                  />
                  <Input
                    type="number"
                    placeholder="Optional ₹"
                    value={newEventAmount}
                    onChange={(e) => setNewEventAmount(e.target.value)}
                    className="h-8 bg-background font-mono text-xs text-foreground"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    aria-label="Select planned milestone type"
                    value={newEventType}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setNewEventType(e.target.value as 'expense' | 'income' | 'general')
                    }
                    className="h-8 flex-grow rounded-md border border-input bg-background px-2 text-xs text-foreground focus:border-primary/50 focus:outline-none"
                  >
                    <option value="general" className="bg-popover text-popover-foreground">
                      Milestone / Note
                    </option>
                    <option value="expense" className="bg-popover text-popover-foreground">
                      Planned Expense
                    </option>
                    <option value="income" className="bg-popover text-popover-foreground">
                      Planned Income
                    </option>
                  </select>
                  <Button onClick={handleAddPlannedEvent} size="sm" className="h-8 shrink-0 px-3 text-xs">
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Real-Time Member Balances & AI Financial Review */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="border border-border/60 bg-card shadow-sm lg:col-span-1">
          <CardHeader className="space-y-2 pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
                <Wallet className="h-4 w-4 text-primary" />
                Real-Time Balances
              </CardTitle>
              <div className="flex items-center gap-1">
                {onPageChange && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onPageChange('settlements')}
                    className="h-7 px-2.5 text-xs font-semibold"
                  >
                    Settle Up
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setIsBalancesCollapsed(!isBalancesCollapsed)}
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  title={isBalancesCollapsed ? 'Expand' : 'Collapse'}
                >
                  {isBalancesCollapsed ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronUp className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <CardDescription className="text-xs">
                Net standing across shared expenses.
              </CardDescription>
              <button
                type="button"
                onClick={() => setShowUnsettledOnly((prev) => !prev)}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap',
                  showUnsettledOnly
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border/60 bg-muted/30 text-muted-foreground hover:text-foreground'
                )}
              >
                {showUnsettledOnly ? 'Unsettled Only' : 'Show Unsettled'}
              </button>
            </div>
          </CardHeader>
          <AnimatePresence initial={false}>
            {!isBalancesCollapsed && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <CardContent>
                  <div className="max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
                    {visibleMemberBalances.map((mb) => (
                      <div
                        key={mb.id}
                        className="flex items-center justify-between rounded-lg border border-border/50 bg-muted/15 px-3 py-2.5 transition-colors hover:bg-muted/35"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                            {mb.name[0]}
                          </div>
                          <span className="truncate text-xs font-semibold text-foreground">
                            {mb.name}
                          </span>
                        </div>
                        <div className="shrink-0 text-right">
                          <p
                            className={cn(
                              'font-mono text-sm font-bold tabular-nums',
                              mb.balance >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {mb.balance >= 0 ? '+' : '-'}₹{Math.abs(mb.balance).toLocaleString('en-IN')}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {mb.balance >= 0 ? 'To receive' : 'To pay'}
                          </p>
                        </div>
                      </div>
                    ))}
                    {visibleMemberBalances.length === 0 && (
                      <p className="py-6 text-center text-xs text-muted-foreground">
                        {showUnsettledOnly
                          ? 'All member balances are currently settled.'
                          : 'No balances calculated yet.'}
                      </p>
                    )}
                  </div>
                </CardContent>
              </motion.div>
            )}
          </AnimatePresence>
        </Card>

        <div className="space-y-6 lg:col-span-2">
          <Card className="border border-border/60 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-start justify-between gap-4 pb-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
                  <Sparkles className="h-4 w-4 text-primary" />
                  AI Financial Review
                </CardTitle>
                <CardDescription className="text-xs">
                  Variance analysis, category concentration, and budget pacing insights.
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={loadingInsights || stats.allExpenses.length === 0}
                onClick={() =>
                  generateAIReview(stats.allExpenses, {
                    force: true,
                    monthlyTarget: targetBudget,
                    totalIncomes: dynamicTotalIncome,
                  })
                }
                className="h-8 gap-1.5 text-xs"
              >
                {loadingInsights ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Refresh AI</span>
              </Button>
            </CardHeader>
            <CardContent>
              {loadingInsights ? (
                <div className="flex items-center gap-2 py-4 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <span className="text-xs">Analyzing organization variance and cash flow...</span>
                </div>
              ) : insightsError ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-500">
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span className="truncate">{insightsError}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      generateAIReview(stats.allExpenses, {
                        force: true,
                        monthlyTarget: targetBudget,
                        totalIncomes: dynamicTotalIncome,
                      })
                    }
                    className="h-7 shrink-0 px-2.5 text-xs"
                  >
                    Retry
                  </Button>
                </div>
              ) : insights.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {insights.map((insight, index) => (
                    <div
                      key={index}
                      className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs leading-relaxed text-foreground/90"
                    >
                      {insight}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-3 text-xs text-muted-foreground">
                  Log expenses to generate automated financial variance insights.
                </p>
              )}
            </CardContent>
          </Card>

          {/* Collective Bank Ledger */}
          <Card
            className="flex flex-col justify-between border border-border/60 bg-card shadow-sm"
            id="bank-ledger-section"
          >
            <CardHeader className="border-b border-border/50 pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
                    <PiggyBank className="h-4 w-4 text-emerald-500" />
                    Collective Bank Ledger
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Deposited bank inflows and direct bank-paid expenses.
                  </CardDescription>
                </div>
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Balance</p>
                  <p className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    ₹{bankBalance.toLocaleString('en-IN')}
                  </p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4">
              <div className="max-h-[260px] space-y-2.5 overflow-y-auto pr-1">
                {bankLedger.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between rounded-lg border border-border/40 bg-muted/15 px-3 py-2 text-xs transition-colors hover:bg-muted/35"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                          item.type === 'inbound'
                            ? 'bg-emerald-500/10 text-emerald-500'
                            : 'bg-rose-500/10 text-rose-500'
                        )}
                      >
                        {item.type === 'inbound' ? (
                          <ArrowUpRight className="h-4 w-4" />
                        ) : (
                          <ArrowDownRight className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{item.description}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {item.category} · {item.date}
                        </p>
                      </div>
                    </div>
                    <p
                      className={cn(
                        'shrink-0 font-mono text-sm font-bold tabular-nums',
                        item.type === 'inbound'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      )}
                    >
                      {item.type === 'inbound' ? '+' : '-'}₹{item.amount.toLocaleString('en-IN')}
                    </p>
                  </div>
                ))}
                {bankLedger.length === 0 && (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No bank movements recorded yet.
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Recent Activity */}
      <Card className="border border-border/60 bg-card shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base sm:text-lg font-bold text-foreground">
              Recent Activity
            </CardTitle>
            <CardDescription className="text-xs">
              Latest expenses logged across the organization.
            </CardDescription>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onPageChange?.('expenses')}
            className="text-xs font-semibold text-primary hover:text-primary/80"
          >
            View All
          </Button>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-border/50">
            {stats.recentExpenses.map((exp: any) => (
              <div
                key={exp.id}
                className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Receipt className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {exp.description}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {exp.category} · {exp.date} · <span className="capitalize">{exp.splitType}</span>
                    </p>
                  </div>
                </div>
                <p className="shrink-0 font-mono text-sm font-bold tabular-nums text-foreground">
                  ₹{Number(exp.amount).toLocaleString('en-IN')}
                </p>
              </div>
            ))}
            {stats.recentExpenses.length === 0 && (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No transactions logged yet.
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function VerdictCard({
  title,
  value,
  subtitle,
  statusText,
  statusTone,
  icon,
  clickHint,
  onClick,
}: {
  title: string;
  value: string;
  subtitle: string;
  statusText: string;
  statusTone: 'emerald' | 'rose' | 'neutral';
  icon: React.ReactNode;
  clickHint: string;
  onClick: () => void;
}) {
  return (
    <Card
      onClick={onClick}
      className="group flex cursor-pointer flex-col justify-between border border-border/60 bg-card shadow-sm transition-colors hover:border-primary/45"
    >
      <CardContent className="flex h-full flex-col justify-between space-y-3 p-5">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {title}
            </span>
            <span className="text-muted-foreground transition-colors group-hover:text-primary">
              {icon}
            </span>
          </div>
          <p className="font-mono text-2xl font-bold tracking-tight tabular-nums text-foreground">
            {value}
          </p>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>

        <div className="flex items-center justify-between border-t border-border/40 pt-2.5 text-xs">
          <span
            className={cn(
              'font-medium tabular-nums',
              statusTone === 'emerald'
                ? 'text-emerald-600 dark:text-emerald-400'
                : statusTone === 'rose'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-muted-foreground'
            )}
          >
            {statusText}
          </span>
          <span className="flex items-center gap-1 font-medium text-muted-foreground transition-colors group-hover:text-primary">
            <span className="hidden sm:inline">{clickHint}</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function CompactMetricCard({
  title,
  value,
  meta,
  tone,
  onClick,
  actionLabel,
}: {
  title: string;
  value: string;
  meta: string;
  tone: 'amber' | 'emerald' | 'indigo' | 'neutral';
  onClick: () => void;
  actionLabel: string;
}) {
  return (
    <Card
      onClick={onClick}
      className="group cursor-pointer border border-border/60 bg-card shadow-sm transition-colors hover:border-primary/45"
    >
      <CardContent className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-semibold text-muted-foreground">{title}</p>
          <p
            className={cn(
              'font-mono text-lg font-bold tabular-nums',
              tone === 'amber'
                ? 'text-amber-600 dark:text-amber-400'
                : tone === 'emerald'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : tone === 'indigo'
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-foreground'
            )}
          >
            {value}
          </p>
          <p className="truncate text-xs text-muted-foreground">{meta}</p>
        </div>
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-muted-foreground transition-colors group-hover:text-primary">
          <span>{actionLabel}</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </CardContent>
    </Card>
  );
}
