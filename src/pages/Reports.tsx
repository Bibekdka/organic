import * as React from 'react';
import { 
  BarChart3, 
  TrendingUp, 
  Download, 
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  Loader2,
  Users,
  FileDown,
  FileSpreadsheet,
  Printer,
  FileText,
  DollarSign,
  Wallet
} from 'lucide-react';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer, 
  PieChart, 
  Pie, 
  Cell, 
  LineChart, 
  Line, 
  Legend 
} from 'recharts';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { collection, onSnapshot, query, orderBy, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestore-errors';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuLabel, 
  DropdownMenuSeparator, 
  DropdownMenuTrigger 
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { useAuthStore } from '@/store/useAuthStore';
import { calculateSettlements, downloadPDFFile, printActivityReportHTML } from '@/lib/utils';
import { getLocalDateString } from '@/lib/admin';
import { toast } from 'sonner';

const COLORS = ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

export function ReportsPage() {
  const { user } = useAuthStore();
  const [expenses, setExpenses] = React.useState<any[]>([]);
  const [incomes, setIncomes] = React.useState<any[]>([]);
  const [members, setMembers] = React.useState<any[]>([]);
  const [tasks, setTasks] = React.useState<any[]>([]);
  const [settings, setSettings] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [timeRange, setTimeRange] = React.useState('all_time');
  const [memberView, setMemberView] = React.useState('bar');
  const [isExporting, setIsExporting] = React.useState(false);

  React.useEffect(() => {
    // 1. Fetch expenses
    const qExp = query(collection(db, 'expenses'), orderBy('date', 'asc'));
    const unsubExp = onSnapshot(qExp, (snapshot) => {
      setExpenses(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'expenses'));

    // 2. Fetch incomes
    const qInc = query(collection(db, 'incomes'), orderBy('date', 'asc'));
    const unsubInc = onSnapshot(qInc, (snapshot) => {
      setIncomes(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'incomes'));

    // 3. Fetch members
    const unsubMem = onSnapshot(collection(db, 'members'), (snapshot) => {
      setMembers(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'members'));

    // 4. Fetch tasks
    const unsubTasks = onSnapshot(collection(db, 'tasks'), (snapshot) => {
      setTasks(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'tasks'));

    // 5. Fetch settings
    const unsubSettings = onSnapshot(doc(db, 'settings', 'global'), (snapshot) => {
      if (snapshot.exists()) {
        setSettings(snapshot.data());
      }
    }, (error) => handleFirestoreError(error, OperationType.GET, 'settings/global'));

    return () => {
      unsubExp();
      unsubInc();
      unsubMem();
      unsubTasks();
      unsubSettings();
    };
  }, []);

  // Filter records based on selected time range
  const filteredExpenses = React.useMemo(() => {
    if (timeRange === 'all_time') return expenses;
    const now = new Date();
    const todayStr = getLocalDateString(now);

    if (timeRange === 'last_7_days') {
      const past = getLocalDateString(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
      return expenses.filter(e => e.date >= past && e.date <= todayStr);
    }
    if (timeRange === 'last_30_days') {
      const past = getLocalDateString(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
      return expenses.filter(e => e.date >= past && e.date <= todayStr);
    }
    if (timeRange === 'this_month') {
      const currentMonth = todayStr.substring(0, 7); // YYYY-MM
      return expenses.filter(e => (e.date || '').substring(0, 7) === currentMonth);
    }
    return expenses;
  }, [expenses, timeRange]);

  const filteredIncomes = React.useMemo(() => {
    if (timeRange === 'all_time') return incomes;
    const now = new Date();
    const todayStr = getLocalDateString(now);

    if (timeRange === 'last_7_days') {
      const past = getLocalDateString(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
      return incomes.filter(e => e.date >= past && e.date <= todayStr);
    }
    if (timeRange === 'last_30_days') {
      const past = getLocalDateString(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
      return incomes.filter(e => e.date >= past && e.date <= todayStr);
    }
    if (timeRange === 'this_month') {
      const currentMonth = todayStr.substring(0, 7); // YYYY-MM
      return incomes.filter(e => (e.date || '').substring(0, 7) === currentMonth);
    }
    return incomes;
  }, [incomes, timeRange]);

  // Aggregate Key Metrics
  const totalExpense = React.useMemo(() => {
    return filteredExpenses.reduce((sum, e) => sum + (parseFloat(e.amount) || 0), 0);
  }, [filteredExpenses]);

  const totalIncome = React.useMemo(() => {
    return filteredIncomes.reduce((sum, i) => sum + (parseFloat(i.amount) || 0), 0);
  }, [filteredIncomes]);

  const netBalance = totalIncome - totalExpense;

  const totalBankDeposits = React.useMemo(() => {
    return filteredIncomes
      .filter(i => i.submittedToBank !== false && i.submittedToBank !== 'no')
      .reduce((sum, i) => sum + (parseFloat(i.amount) || 0), 0);
  }, [filteredIncomes]);

  const totalShares = React.useMemo(() => {
    return members.reduce((sum, m) => sum + (Number(m.shares) || 0), 0);
  }, [members]);

  const categoryData = React.useMemo(() => {
    const counts: Record<string, number> = {};
    filteredExpenses.forEach(exp => {
      const cat = exp.category || 'General';
      counts[cat] = (counts[cat] || 0) + (parseFloat(exp.amount) || 0);
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [filteredExpenses]);

  const memberData = React.useMemo(() => {
    const data: Record<string, number> = {};
    members.forEach(m => {
      data[m.id] = 0;
    });

    filteredExpenses.forEach(exp => {
      if (exp.paidBy && exp.paidBy !== 'bank') {
        data[exp.paidBy] = (data[exp.paidBy] || 0) + (parseFloat(exp.amount) || 0);
      }
    });

    const sharePrice = settings?.sharePrice ?? 10;
    const { balances } = calculateSettlements(members, filteredExpenses, filteredIncomes, sharePrice);

    return Object.entries(data).map(([id, value]) => {
      const member = members.find(m => m.id === id);
      const memberShares = Number(member?.shares) || 0;
      const sharePct = totalShares > 0 ? ((memberShares / totalShares) * 100).toFixed(1) : '0.0';
      const expenseSharePct = totalExpense > 0 ? ((value / totalExpense) * 100).toFixed(1) : '0.0';
      const netBal = balances[id] || 0;

      return {
        id,
        name: member?.name || `Member (${id.substring(0, 5)})`,
        value: value,
        email: member?.email || '',
        role: member?.role || 'member',
        shares: memberShares,
        sharePct: `${sharePct}%`,
        expenseSharePct: `${expenseSharePct}%`,
        netBalance: netBal
      };
    }).sort((a, b) => b.value - a.value);
  }, [filteredExpenses, filteredIncomes, members, settings, totalShares, totalExpense]);

  const monthlyTrends = React.useMemo(() => {
    const trends: Record<string, number> = {};
    filteredExpenses.forEach(exp => {
      const month = (exp.date || '').substring(0, 7) || 'Unknown';
      trends[month] = (trends[month] || 0) + (parseFloat(exp.amount) || 0);
    });
    return Object.entries(trends)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, amount]) => ({ name, amount }));
  }, [filteredExpenses]);

  const timeRangeLabel = React.useMemo(() => {
    switch (timeRange) {
      case 'last_7_days': return 'Last 7 Days';
      case 'last_30_days': return 'Last 30 Days';
      case 'this_month': return 'This Month';
      default: return 'All Time Record';
    }
  }, [timeRange]);

  /**
   * PDF Export Engine: Generates high-fidelity professional reports with 
   * financial summaries, member contribution tables, category distributions,
   * and inter-member settlements.
   */
  const exportPDFReport = (type: 'comprehensive' | 'member_contributions' | 'summary' = 'comprehensive') => {
    try {
      setIsExporting(true);
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      const primaryColor = [79, 70, 229]; // Indigo #4f46e5
      const darkColor = [15, 23, 42]; // Slate-900 #0f172a
      const lightBg = [248, 250, 252]; // Slate-50

      // --- 1. Header Banner ---
      doc.setFillColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.rect(0, 0, 210, 32, 'F');

      // Accent strip
      doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
      doc.rect(0, 30, 210, 2, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(16);
      doc.text("ORGANIC-O-EATS MPCS", 14, 14);

      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(203, 213, 225);
      const subtitleText = type === 'member_contributions' 
        ? "Member Contribution, Shareholding & Expenditure Ledger"
        : type === 'summary'
          ? "Executive Financial & Cashflow Audit Statement"
          : "Comprehensive Financial Summary & Member Contribution Report";
      doc.text(subtitleText, 14, 22);

      // Header Metadata (Right Aligned)
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(`Period: ${timeRangeLabel}`, 196, 12, { align: 'right' });
      doc.text(`Generated: ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`, 196, 18, { align: 'right' });
      doc.text(`Audited by: ${user?.displayName || user?.email?.split('@')[0] || 'Administrator'}`, 196, 24, { align: 'right' });

      let currentY = 40;

      // --- 2. Executive KPI Cards ---
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(12);
      doc.text("1. Executive Financial Summary", 14, currentY);
      currentY += 4;

      const cardWidth = 43;
      const cardHeight = 22;
      const cardSpacing = 3;
      const startX = 14;

      const kpis = [
        { label: "TOTAL EXPENDITURE", val: `₹${totalExpense.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, color: [239, 68, 68] },
        { label: "TOTAL INCOMES", val: `₹${totalIncome.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, color: [16, 185, 129] },
        { label: "NET OPERATING", val: `${netBalance >= 0 ? '+' : ''}₹${netBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, color: netBalance >= 0 ? [16, 185, 129] : [239, 68, 68] },
        { label: "REGISTERED SHARES", val: `${totalShares} Shares`, color: [79, 70, 229] }
      ];

      kpis.forEach((kpi, idx) => {
        const x = startX + idx * (cardWidth + cardSpacing);
        doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
        doc.roundedRect(x, currentY, cardWidth, cardHeight, 2, 2, 'F');
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, currentY, cardWidth, cardHeight, 2, 2, 'D');

        // Top accent line
        doc.setFillColor(kpi.color[0], kpi.color[1], kpi.color[2]);
        doc.roundedRect(x, currentY, cardWidth, 1.5, 1, 1, 'F');

        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(kpi.label, x + 4, currentY + 7);

        doc.setFontSize(10.5);
        doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
        doc.text(kpi.val, x + 4, currentY + 16);
      });

      currentY += cardHeight + 8;

      // --- 3. Member Contribution & Spending Table ---
      doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(12);
      doc.text("2. Member Contribution & Spending Ledger", 14, currentY);
      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text("Individual expenditure records, shareholdings, and net standing in group accounts.", 14, currentY + 4);
      currentY += 6;

      const memberTableBody = memberData.map((m, idx) => {
        const statusText = m.netBalance >= 0.01 
          ? `+₹${m.netBalance.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (Owed)`
          : m.netBalance <= -0.01 
            ? `-₹${Math.abs(m.netBalance).toLocaleString('en-IN', { maximumFractionDigits: 0 })} (Owes)`
            : 'Settled';
        return [
          `${idx + 1}. ${m.name}`,
          (m.role || 'Member').toUpperCase(),
          `${m.shares} (${m.sharePct})`,
          `₹${(m.value || 0).toLocaleString('en-IN')}`,
          m.expenseSharePct,
          statusText
        ];
      });

      autoTable(doc, {
        head: [['Member Name', 'Role', 'Shares (% Cap)', 'Expenses Paid', '% Org Spend', 'Settlement Status']],
        body: memberTableBody.length > 0 ? memberTableBody : [['No members found', '-', '-', '-', '-', '-']],
        startY: currentY,
        theme: 'grid',
        headStyles: { 
          fillColor: [79, 70, 229], 
          textColor: 255, 
          fontSize: 8, 
          fontStyle: 'bold',
          halign: 'left'
        },
        columnStyles: {
          0: { cellWidth: 50, fontStyle: 'bold' },
          1: { cellWidth: 24, fontSize: 7 },
          2: { cellWidth: 26, halign: 'center' },
          3: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
          4: { cellWidth: 24, halign: 'center' },
          5: { cellWidth: 30, halign: 'right', fontSize: 7.5 }
        },
        styles: { fontSize: 8, cellPadding: 2.5, textColor: [30, 41, 59] },
        alternateRowStyles: { fillColor: [248, 250, 252] }
      });

      currentY = (doc as any).lastAutoTable.finalY + 8;

      if (type !== 'member_contributions') {
        // Check if we need a new page for the Category Table & Transactions
        if (currentY > 210) {
          doc.addPage();
          currentY = 20;
        }

        // --- 4. Category-wise Spending Breakdown ---
        doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(12);
        doc.text("3. Expenditure Breakdown by Category", 14, currentY);
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text("Distribution of operational budget and resource allocation.", 14, currentY + 4);
        currentY += 6;

        const categoryRows = categoryData.map(cat => {
          const pct = totalExpense > 0 ? ((cat.value / totalExpense) * 100).toFixed(1) : '0.0';
          const count = filteredExpenses.filter(e => (e.category || 'General') === cat.name).length;
          return [
            cat.name,
            `₹${cat.value.toLocaleString('en-IN')}`,
            `${pct}%`,
            `${count} transactions`
          ];
        });

        autoTable(doc, {
          head: [['Expense Category', 'Total Amount', 'Spending Share (%)', 'Transaction Volume']],
          body: categoryRows.length > 0 ? categoryRows : [['No category data', '-', '-', '-']],
          startY: currentY,
          theme: 'grid',
          headStyles: { 
            fillColor: [15, 23, 42], 
            textColor: 255, 
            fontSize: 8, 
            fontStyle: 'bold' 
          },
          columnStyles: {
            0: { cellWidth: 60, fontStyle: 'bold' },
            1: { cellWidth: 40, halign: 'right', fontStyle: 'bold' },
            2: { cellWidth: 40, halign: 'center' },
            3: { cellWidth: 42, halign: 'center' }
          },
          styles: { fontSize: 8, cellPadding: 2.5, textColor: [30, 41, 59] },
          alternateRowStyles: { fillColor: [248, 250, 252] }
        });

        currentY = (doc as any).lastAutoTable.finalY + 8;
      }

      if (type === 'comprehensive') {
        // --- 5. Inter-Member Clearance & Settlement Dues Matrix ---
        if (currentY > 210) {
          doc.addPage();
          currentY = 20;
        }

        const sharePrice = settings?.sharePrice ?? 10;
        const { settlements } = calculateSettlements(members, filteredExpenses, filteredIncomes, sharePrice);

        doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(12);
        doc.text("4. Inter-Member Clearance Matrix", 14, currentY);
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text("Direct optimized payments required to balance all cooperative member dues.", 14, currentY + 4);
        currentY += 6;

        const settlementRows = settlements.map(s => {
          const debtorName = s.from === 'bank' ? 'Collective Bank Account' : (members.find(m => m.id === s.from)?.name || `Member (${s.from.substring(0, 5)})`);
          const creditorName = s.to === 'bank' ? 'Collective Bank Account' : (members.find(m => m.id === s.to)?.name || `Member (${s.to.substring(0, 5)})`);
          return [
            debtorName,
            creditorName,
            `₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          ];
        });

        autoTable(doc, {
          head: [['Sender (Debtor)', 'Receiver (Creditor)', 'Settlement Amount']],
          body: settlementRows.length > 0 ? settlementRows : [['All accounts balanced', 'All accounts balanced', '₹0.00 (No pending dues)']],
          startY: currentY,
          theme: 'grid',
          headStyles: { 
            fillColor: [16, 185, 129], 
            textColor: 255, 
            fontSize: 8, 
            fontStyle: 'bold' 
          },
          columnStyles: {
            0: { cellWidth: 70, fontStyle: 'bold' },
            1: { cellWidth: 70, fontStyle: 'bold' },
            2: { cellWidth: 42, halign: 'right', fontStyle: 'bold' }
          },
          styles: { fontSize: 8, cellPadding: 2.5, textColor: [30, 41, 59] },
          alternateRowStyles: { fillColor: [248, 250, 252] }
        });

        currentY = (doc as any).lastAutoTable.finalY + 8;

        // --- 6. Recent Transaction Log ---
        if (currentY > 210) {
          doc.addPage();
          currentY = 20;
        }

        doc.setTextColor(darkColor[0], darkColor[1], darkColor[2]);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(12);
        doc.text("5. Transaction Ledger (Recent Expenses)", 14, currentY);
        doc.setFont('Helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text("Detailed record of individual financial entries.", 14, currentY + 4);
        currentY += 6;

        const expenseTableRows = filteredExpenses.slice(0, 30).map(exp => {
          const paidByName = exp.paidBy === 'bank'
            ? 'Collective Bank'
            : (members.find(m => m.id === exp.paidBy)?.name || exp.createdByName || 'N/A');
          return [
            exp.date || 'N/A',
            exp.description || 'Expense',
            exp.category || 'General',
            paidByName,
            `₹${(parseFloat(exp.amount) || 0).toLocaleString('en-IN')}`
          ];
        });

        autoTable(doc, {
          head: [['Date', 'Description', 'Category', 'Paid By', 'Amount']],
          body: expenseTableRows.length > 0 ? expenseTableRows : [['No transactions found', '-', '-', '-', '-']],
          startY: currentY,
          theme: 'grid',
          headStyles: { 
            fillColor: [79, 70, 229], 
            textColor: 255, 
            fontSize: 8, 
            fontStyle: 'bold' 
          },
          columnStyles: {
            0: { cellWidth: 26, fontSize: 7.5 },
            1: { cellWidth: 64, fontStyle: 'bold' },
            2: { cellWidth: 32 },
            3: { cellWidth: 34 },
            4: { cellWidth: 26, halign: 'right', fontStyle: 'bold' }
          },
          styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59] },
          alternateRowStyles: { fillColor: [248, 250, 252] }
        });
      }

      // Add page numbering & footer to all pages
      const totalPages = (doc as any).internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.setDrawColor(226, 232, 240);
        doc.line(14, 287, 196, 287);
        doc.text("Organic-O-Eats MPCS • Official Financial & Member Contribution Audit", 14, 292);
        doc.text(`Page ${i} of ${totalPages}`, 196, 292, { align: 'right' });
      }

      const filename = `OrganicOEats_${type}_Report_${timeRange}_${getLocalDateString()}.pdf`;
      downloadPDFFile(doc, filename);
      toast.success(`PDF Report successfully generated and downloaded (${timeRangeLabel})`);
    } catch (error: any) {
      console.error("PDF generation failed:", error);
      toast.error(`Failed to export PDF: ${error?.message || error}`);
    } finally {
      setIsExporting(false);
    }
  };

  /**
   * Excel Export Engine: Multi-sheet workbook with financial summary,
   * member contributions, category distributions, and expense ledgers.
   */
  const exportExcelReport = () => {
    try {
      const wb = XLSX.utils.book_new();

      // Sheet 1: Executive Summary
      const summaryData = [
        { Metric: "Organization", Value: "Organic-O-Eats MPCS" },
        { Metric: "Report Period", Value: timeRangeLabel },
        { Metric: "Generated Date", Value: new Date().toLocaleString() },
        { Metric: "Total Expenditure (INR)", Value: totalExpense },
        { Metric: "Total Incomes (INR)", Value: totalIncome },
        { Metric: "Net Cashflow (INR)", Value: netBalance },
        { Metric: "Total Bank Deposits (INR)", Value: totalBankDeposits },
        { Metric: "Active Registered Members", Value: members.length },
        { Metric: "Total Shareholding Units", Value: totalShares }
      ];
      const wsSummary = XLSX.utils.json_to_sheet(summaryData);
      XLSX.utils.book_append_sheet(wb, wsSummary, "Executive Summary");

      // Sheet 2: Member Contributions
      const memberSheetData = memberData.map(m => ({
        "Member Name": m.name,
        "Role": m.role,
        "Email": m.email,
        "Shares Held": m.shares,
        "Shareholding %": m.sharePct,
        "Direct Expenses Paid (INR)": m.value,
        "% of Group Expenses": m.expenseSharePct,
        "Net Balance Standing (INR)": m.netBalance
      }));
      const wsMembers = XLSX.utils.json_to_sheet(memberSheetData);
      XLSX.utils.book_append_sheet(wb, wsMembers, "Member Contributions");

      // Sheet 3: Category Breakdown
      const categorySheetData = categoryData.map(cat => ({
        "Category": cat.name,
        "Total Outflow (INR)": cat.value,
        "% Share of Spend": totalExpense > 0 ? `${((cat.value / totalExpense) * 100).toFixed(1)}%` : '0%'
      }));
      const wsCategory = XLSX.utils.json_to_sheet(categorySheetData);
      XLSX.utils.book_append_sheet(wb, wsCategory, "Category Breakdown");

      // Sheet 4: Expenses Log
      const expenseSheetData = filteredExpenses.map(exp => ({
        "Date": exp.date,
        "Description": exp.description,
        "Category": exp.category,
        "Amount (INR)": exp.amount,
        "Paid By": exp.paidBy === 'bank' ? 'Collective Bank' : (members.find(m => m.id === exp.paidBy)?.name || exp.paidBy),
        "Split Type": exp.splitType
      }));
      const wsExpenses = XLSX.utils.json_to_sheet(expenseSheetData);
      XLSX.utils.book_append_sheet(wb, wsExpenses, "Expenses Ledger");

      const filename = `OrganicOEats_Financial_Report_${timeRange}_${getLocalDateString()}.xlsx`;
      XLSX.writeFile(wb, filename);
      toast.success("Excel report exported successfully");
    } catch (err: any) {
      toast.error(`Excel export failed: ${err.message || err}`);
    }
  };

  /**
   * Native Vector Print Engine: Uses browser print subsystem for 100% crisp vector layout
   */
  const handlePrintHTML = () => {
    try {
      printActivityReportHTML(filteredIncomes, filteredExpenses, tasks, members, user, settings?.sharePrice ?? 10);
      toast.success("Print dialog opened. Select 'Save as PDF' to save.");
    } catch (err: any) {
      toast.error(`Print failed: ${err.message || err}`);
    }
  };

  if (loading) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-12 text-foreground">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-primary flex items-center justify-center text-white shadow-lg shadow-primary/20 bg-gradient-to-br from-primary to-primary/80">
              <BarChart3 className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-3xl font-black tracking-tight text-foreground">
                Analytics & Reports
              </h1>
              <div className="flex items-center gap-2 mt-0.5">
                <p className="text-muted-foreground text-xs font-medium">Financial insights, member contribution ledger & audit reports.</p>
                <Badge variant="outline" className="text-[10px] font-bold border-primary/30 text-primary bg-primary/5 py-0 px-2">
                  {timeRangeLabel}
                </Badge>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Time Range Selector */}
          <Select value={timeRange} onValueChange={setTimeRange}>
            <SelectTrigger className="w-[160px] bg-card border border-border/40 shadow-sm text-foreground font-semibold">
              <Calendar className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
              <SelectValue placeholder="Time Range" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all_time" className="font-bold">All Time</SelectItem>
              <SelectItem value="this_month">This Month</SelectItem>
              <SelectItem value="last_30_days">Last 30 Days</SelectItem>
              <SelectItem value="last_7_days">Last 7 Days</SelectItem>
            </SelectContent>
          </Select>

          {/* Export Actions Menu */}
          <DropdownMenu>
            <DropdownMenuTrigger render={
              <Button 
                disabled={isExporting} 
                className="gap-2 bg-primary hover:bg-primary/90 text-primary-foreground font-bold shadow-md shadow-primary/20"
              >
                {isExporting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileDown className="w-4 h-4" />
                )}
                <span>Export Reports</span>
              </Button>
            } />
            <DropdownMenuContent align="end" className="w-64 p-1.5">
              <DropdownMenuLabel className="text-xs font-bold text-muted-foreground uppercase tracking-wider px-2 py-1.5">
                PDF Export Options
              </DropdownMenuLabel>
              
              <DropdownMenuItem 
                onClick={() => exportPDFReport('comprehensive')} 
                className="gap-2.5 cursor-pointer font-semibold py-2 text-foreground focus:bg-primary/10 focus:text-primary"
              >
                <FileDown className="w-4 h-4 text-primary shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold">Full Audit Report (PDF)</span>
                  <span className="text-[10px] text-muted-foreground font-normal">Summary, members, categories, clearance</span>
                </div>
              </DropdownMenuItem>

              <DropdownMenuItem 
                onClick={() => exportPDFReport('member_contributions')} 
                className="gap-2.5 cursor-pointer font-semibold py-2 text-foreground focus:bg-primary/10 focus:text-primary"
              >
                <Users className="w-4 h-4 text-emerald-500 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold">Member Contributions (PDF)</span>
                  <span className="text-[10px] text-muted-foreground font-normal">Individual shares, spendings & balances</span>
                </div>
              </DropdownMenuItem>

              <DropdownMenuItem 
                onClick={() => exportPDFReport('summary')} 
                className="gap-2.5 cursor-pointer font-semibold py-2 text-foreground focus:bg-primary/10 focus:text-primary"
              >
                <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold">Executive Summary (PDF)</span>
                  <span className="text-[10px] text-muted-foreground font-normal">High-level revenue vs expense overview</span>
                </div>
              </DropdownMenuItem>

              <DropdownMenuSeparator className="my-1" />

              <DropdownMenuLabel className="text-xs font-bold text-muted-foreground uppercase tracking-wider px-2 py-1.5">
                Alternative Formats
              </DropdownMenuLabel>

              <DropdownMenuItem 
                onClick={handlePrintHTML} 
                className="gap-2.5 cursor-pointer font-semibold py-2 text-foreground focus:bg-primary/10 focus:text-primary"
              >
                <Printer className="w-4 h-4 text-indigo-500 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold">Print / Save Vector PDF</span>
                  <span className="text-[10px] text-muted-foreground font-normal">Direct browser vector print layout</span>
                </div>
              </DropdownMenuItem>

              <DropdownMenuItem 
                onClick={exportExcelReport} 
                className="gap-2.5 cursor-pointer font-semibold py-2 text-foreground focus:bg-primary/10 focus:text-primary"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                <div className="flex flex-col">
                  <span className="text-xs font-bold">Export Excel Workbook (.xlsx)</span>
                  <span className="text-[10px] text-muted-foreground font-normal">Multi-sheet raw spreadsheet export</span>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* KPI Cards Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <Card className="border border-border/40 shadow-sm bg-card/60 backdrop-blur-sm hover:border-primary/30 transition-all">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Expenditure</p>
                <h3 className="text-2xl font-black mt-1 text-foreground">₹{totalExpense.toLocaleString()}</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 flex items-center justify-center text-rose-500">
                <TrendingUp className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{filteredExpenses.length} transactions</span>
              <span className="font-bold text-rose-500">{timeRangeLabel}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-border/40 shadow-sm bg-card/60 backdrop-blur-sm hover:border-primary/30 transition-all">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Revenue / Incomes</p>
                <h3 className="text-2xl font-black mt-1 text-emerald-500">₹{totalIncome.toLocaleString()}</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
                <DollarSign className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{filteredIncomes.length} records</span>
              <span className="font-bold text-emerald-500">₹{totalBankDeposits.toLocaleString()} deposited</span>
            </div>
          </CardContent>
        </Card>

        <Card className="border border-border/40 shadow-sm bg-card/60 backdrop-blur-sm hover:border-primary/30 transition-all">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Net Operating Balance</p>
                <h3 className={`text-2xl font-black mt-1 ${netBalance >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {netBalance >= 0 ? '+' : ''}₹{netBalance.toLocaleString()}
                </h3>
              </div>
              <div className={`w-10 h-10 rounded-xl ${netBalance >= 0 ? 'bg-emerald-500/10 text-emerald-500' : 'bg-rose-500/10 text-rose-500'} flex items-center justify-center`}>
                <Wallet className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-4 flex items-center gap-1 text-[11px] font-bold">
              {netBalance >= 0 ? (
                <span className="text-emerald-500 flex items-center gap-1">
                  <ArrowUpRight className="w-3.5 h-3.5" /> Operating Surplus
                </span>
              ) : (
                <span className="text-rose-500 flex items-center gap-1">
                  <ArrowDownRight className="w-3.5 h-3.5" /> Operating Deficit
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="border border-border/40 shadow-sm bg-card/60 backdrop-blur-sm hover:border-primary/30 transition-all">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Active Share Capital</p>
                <h3 className="text-2xl font-black mt-1 text-foreground">{totalShares} Shares</h3>
              </div>
              <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                <Users className="w-5 h-5" />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>{members.length} members</span>
              <span className="font-bold text-primary">₹{(totalShares * (settings?.sharePrice || 10)).toLocaleString()} pool value</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Visual Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 border border-border/40 shadow-md bg-card/80 backdrop-blur-md">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="text-lg font-bold">Expenditure Trend</CardTitle>
              <CardDescription className="text-xs">Monthly spending patterns across all organizational categories.</CardDescription>
            </div>
            <Badge variant="outline" className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {monthlyTrends.length} Months
            </Badge>
          </CardHeader>
          <CardContent className="h-[360px]">
             <ResponsiveContainer width="100%" height="100%">
                <LineChart data={monthlyTrends}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.15)" />
                  <XAxis 
                    dataKey="name" 
                    axisLine={false} 
                    tickLine={false} 
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                  />
                  <YAxis 
                    axisLine={false} 
                    tickLine={false} 
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground, #64748b)' }}
                    tickFormatter={(val) => `₹${val >= 1000 ? (val/1000).toFixed(0) + 'k' : val}`}
                  />
                  <Tooltip 
                    formatter={(val: any) => [`₹${Number(val).toLocaleString()}`, 'Total Spent']}
                    contentStyle={{ 
                      borderRadius: '12px', 
                      backgroundColor: 'rgba(15, 23, 42, 0.95)',
                      color: '#ffffff',
                      border: 'none', 
                      boxShadow: '0 10px 15px -3px rgba(0,0,0,0.2)' 
                    }}
                  />
                  <Line 
                    type="monotone" 
                    dataKey="amount" 
                    stroke="#4f46e5" 
                    strokeWidth={3.5} 
                    dot={{ r: 4, fill: '#4f46e5', strokeWidth: 2, stroke: '#fff' }}
                    activeDot={{ r: 6, strokeWidth: 0 }}
                  />
                </LineChart>
             </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="border border-border/40 shadow-md bg-card/80 backdrop-blur-md">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg font-bold">Category Distribution</CardTitle>
            <CardDescription className="text-xs">Outflow breakdown by expense type.</CardDescription>
          </CardHeader>
          <CardContent className="h-[360px] flex flex-col items-center justify-center">
             {categoryData.length > 0 ? (
               <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={categoryData}
                      cx="50%"
                      cy="50%"
                      innerRadius={60}
                      outerRadius={95}
                      paddingAngle={4}
                      dataKey="value"
                    >
                      {categoryData.map((_, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: any) => [`₹${Number(val).toLocaleString()}`, 'Amount']} />
                    <Legend 
                      verticalAlign="bottom" 
                      wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }}
                    />
                  </PieChart>
               </ResponsiveContainer>
             ) : (
               <div className="text-center py-12 text-muted-foreground text-xs italic">
                 No category expenses found for this time range.
               </div>
             )}
          </CardContent>
        </Card>
      </div>

      {/* Member Spending & Contribution Comparison */}
      <Card className="border border-border/40 shadow-md bg-card/80 backdrop-blur-md">
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
             <div>
                <CardTitle className="text-lg font-bold flex items-center gap-2">
                  <Users className="w-5 h-5 text-primary" />
                  Member Contributions & Standing Ledger
                </CardTitle>
                <CardDescription className="text-xs">Individual direct expenditures, shareholdings, and cooperative ledger balances.</CardDescription>
             </div>
             <div className="flex items-center gap-2">
               <Button 
                 onClick={() => exportPDFReport('member_contributions')} 
                 variant="outline" 
                 size="sm"
                 className="h-8 gap-1.5 text-xs font-semibold text-foreground border-border/40 hover:bg-primary/10 hover:text-primary"
               >
                 <Download className="w-3.5 h-3.5 text-primary" /> Export Member PDF
               </Button>
               <Tabs value={memberView} onValueChange={setMemberView}>
                  <TabsList className="bg-secondary/30 h-8">
                     <TabsTrigger value="bar" className="text-xs h-7">Bar Chart</TabsTrigger>
                     <TabsTrigger value="list" className="text-xs h-7">Detailed List</TabsTrigger>
                  </TabsList>
               </Tabs>
             </div>
          </div>
        </CardHeader>
        <CardContent className="min-h-[350px]">
           {memberView === 'bar' ? (
              <div className="h-[350px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                   <BarChart data={memberData}>
                     <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148, 163, 184, 0.15)" />
                     <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 11 }} />
                     <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11 }} tickFormatter={(val) => `₹${val}`} />
                     <Tooltip formatter={(value) => [`₹${(Number(value) || 0).toLocaleString()}`, 'Direct Expense Paid']} />
                     <Bar dataKey="value" fill="#4f46e5" radius={[6, 6, 0, 0]} barSize={36}>
                        {memberData.map((_, index) => (
                           <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                     </Bar>
                   </BarChart>
                </ResponsiveContainer>
              </div>
           ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                 {memberData.length > 0 ? memberData.map((member, index) => {
                    const maxVal = Math.max(...memberData.map(m => m.value || 1)) || 1;
                    const percent = ((member.value || 0) / maxVal) * 100;
                    const isCredit = member.netBalance >= 0.01;
                    const isDebit = member.netBalance <= -0.01;
                    return (
                       <div key={member.id} className="p-4 rounded-xl border border-border/30 bg-card/40 hover:bg-card hover:border-primary/30 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                          <div className="flex items-center gap-3 min-w-[220px]">
                             <div className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm">
                                {member.name[0]}
                             </div>
                             <div>
                                <p className="font-bold text-sm text-foreground">{member.name}</p>
                                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                                  <span>{member.shares} shares ({member.sharePct})</span>
                                  <span>•</span>
                                  <span className="uppercase text-[9px] font-black text-primary">{member.role}</span>
                                </p>
                             </div>
                          </div>
                          
                          <div className="flex-1 w-full sm:max-w-md">
                             <div className="flex items-center justify-between text-xs font-semibold mb-1">
                                <span className="text-muted-foreground">Direct Spending Paid</span>
                                <span className="text-foreground font-mono">₹{(member.value || 0).toLocaleString()} <span className="text-muted-foreground text-[10px]">({member.expenseSharePct})</span></span>
                             </div>
                             <div className="w-full bg-secondary/35 h-2 rounded-full overflow-hidden">
                                <div 
                                   className="h-full transition-all duration-500 rounded-full" 
                                   style={{ width: `${percent}%`, backgroundColor: COLORS[index % COLORS.length] }}
                                />
                             </div>
                          </div>

                          <div className="text-right shrink-0">
                             <span className={`inline-flex items-center text-xs font-bold px-2.5 py-1 rounded-md ${
                               isCredit 
                                 ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20' 
                                 : isDebit 
                                   ? 'bg-rose-500/10 text-rose-500 border border-rose-500/20' 
                                   : 'bg-secondary text-muted-foreground'
                             }`}>
                               {isCredit ? `+₹${member.netBalance.toLocaleString(undefined, { maximumFractionDigits: 0 })} (Owed)` : isDebit ? `-₹${Math.abs(member.netBalance).toLocaleString(undefined, { maximumFractionDigits: 0 })} (Owes)` : 'Settled'}
                             </span>
                          </div>
                       </div>
                    );
                 }) : (
                    <div className="py-12 text-center text-muted-foreground">
                       <Users className="w-12 h-12 mx-auto mb-2 opacity-10" />
                       <p>No member records registered in organization roster.</p>
                    </div>
                 )}
              </div>
           )}
        </CardContent>
      </Card>
    </div>
  );
}
