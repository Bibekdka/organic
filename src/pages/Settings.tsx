import * as React from 'react';
import { 
  Settings, 
  Building2, 
  MapPin, 
  ShieldCheck, 
  Database,
  ChevronRight,
  Save,
  Loader2,
  Lock,
  Mail,
  User,
  LogOut,
  FileDown,
  FileSpreadsheet,
  RefreshCw,
  Globe,
  Activity,
  Cpu,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/useAuthStore';
import { auth, db } from '@/lib/firebase';
import { signOut } from 'firebase/auth';
import { collection, getDocs, getDoc, query, orderBy, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { downloadPDFFile, printActivityReportHTML, calculateSettlements, getUserAttribution } from '@/lib/utils';
import { isAdminUser, getLocalDateString } from '@/lib/admin';
import { handleFirestoreError, OperationType } from '@/lib/firestore-errors';
import { AppSettings } from '@/types';
import { ThemeToggle } from '@/components/ThemeToggle';

async function getAuthHeaders(includeJsonContentType: boolean = false): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export function SettingsPage({ onPageChange }: { onPageChange?: (_page: string) => void } = {}) {
  const { user } = useAuthStore();
  const isAdmin = isAdminUser(user);
  const [isSaving, setIsSaving] = React.useState(false);
  const [isExportingPDF, setIsExportingPDF] = React.useState(false);
  const [isExportingCSV, setIsExportingCSV] = React.useState(false);

  // Persisted global settings state
  const [globalSettings, setGlobalSettings] = React.useState<AppSettings | null>(null);
  const [orgName, setOrgName] = React.useState('Organic-O-Eats');
  const [orgLocation, setOrgLocation] = React.useState('Mumbai, India');
  const [selfRegistration, setSelfRegistration] = React.useState(true);
  const [expenseVisibility, setExpenseVisibility] = React.useState(true);
  const [settlementNotifications, setSettlementNotifications] = React.useState(true);

  React.useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'global'), (snapshot) => {
      if (snapshot.exists()) {
        const data = { id: snapshot.id, ...snapshot.data() } as AppSettings;
        setGlobalSettings(data);
        if (typeof data.orgName === 'string') setOrgName(data.orgName);
        if (typeof data.orgLocation === 'string') setOrgLocation(data.orgLocation);
        if (typeof data.selfRegistration === 'boolean') setSelfRegistration(data.selfRegistration);
        if (typeof data.expenseVisibility === 'boolean') setExpenseVisibility(data.expenseVisibility);
        if (typeof data.settlementNotifications === 'boolean') setSettlementNotifications(data.settlementNotifications);
      }
    }, (error) => handleFirestoreError(error, OperationType.GET, 'settings/global'));
    return () => unsub();
  }, []);

  // Relational postgres data redundancy backup states
  const [backupStatus, setBackupStatus] = React.useState<any>({
    configured: false,
    status: 'checking',
    message: 'Polling backing database status...',
    counts: { expenses: 0, incomes: 0, members: 0 }
  });
  const [isSyncing, setIsSyncing] = React.useState(false);

  const fetchBackupStatus = React.useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/backup/status', { headers });
      if (res.ok) {
        const data = await res.json();
        setBackupStatus(data);
      } else {
        const errData = await res.json().catch(() => null);
        setBackupStatus({
          configured: false,
          status: 'error',
          message: errData?.message || errData?.error || 'Unable to communicate with storage supervisor.',
          counts: { expenses: 0, incomes: 0, members: 0 }
        });
      }
    } catch {
      setBackupStatus({
        configured: false,
        status: 'error',
        message: 'Unable to communicate with storage supervisor.',
        counts: { expenses: 0, incomes: 0, members: 0 }
      });
    }
  }, []);

  React.useEffect(() => {
    fetchBackupStatus();
  }, [fetchBackupStatus]);

  const handleSyncBackup = async () => {
    if (!isAdmin) {
      toast.error('Only administrators can trigger database redundancy sync.');
      return;
    }
    if (!auth.currentUser) {
      toast.error('You must be signed in to sync backups.');
      return;
    }
    setIsSyncing(true);
    try {
      const [expensesSnapshot, incomesSnapshot, membersSnapshot] = await Promise.all([
        getDocs(collection(db, 'expenses')),
        getDocs(collection(db, 'incomes')),
        getDocs(collection(db, 'members')),
      ]);
      const expenses = expensesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const incomes = incomesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const members = membersSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));

      const headers = await getAuthHeaders(true);
      const response = await fetch('/api/backup/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({ expenses, incomes, members })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Network sync failed");
      }

      if (data.success) {
        toast.success(`Redundancy backup successful! Synced ${data.count} items into Render PostgreSQL`);
        fetchBackupStatus();
      } else {
        throw new Error(data.error || "Backup sync transaction aborted.");
      }
    } catch (e: any) {
      toast.error(`Redundancy Sync Failed: ${e.message || e}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Render live deployment and diagnostic states
  const [renderStatus, setRenderStatus] = React.useState<{
    loading: boolean;
    configured: boolean | null;
    blueprintId: string;
    blueprint: any;
    runs: any[];
    services: any[];
    error: string | null;
  }>({
    loading: true,
    configured: null,
    blueprintId: '',
    blueprint: null,
    runs: [],
    services: [],
    error: null
  });
  const [triggeringDeploy, setTriggeringDeploy] = React.useState(false);

  const fetchRenderStatus = React.useCallback(async () => {
    if (!isAdmin || !auth.currentUser) {
      setRenderStatus(prev => ({ ...prev, loading: false, configured: false, error: null }));
      return;
    }
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/render/deploy/status', { headers });
      if (res.ok) {
        const data = await res.json();
        setRenderStatus({
          loading: false,
          configured: data.configured !== false,
          blueprintId: data.blueprintId || '',
          blueprint: data.blueprint || null,
          runs: data.runs || [],
          services: data.services || [],
          error: null
        });
      } else {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || errData?.message || "Service status probe failed.");
      }
    } catch (err: any) {
      setRenderStatus(prev => ({
        ...prev,
        loading: false,
        error: err.message || String(err)
      }));
    }
  }, [isAdmin]);

  React.useEffect(() => {
    fetchRenderStatus();
  }, [fetchRenderStatus]);

  React.useEffect(() => {
    if (!isAdmin || renderStatus.configured === false) return;
    const interval = setInterval(fetchRenderStatus, 15000);
    return () => clearInterval(interval);
  }, [isAdmin, renderStatus.configured, fetchRenderStatus]);

  const handleTriggerBlueprint = async () => {
    if (!isAdmin) {
      toast.error('Only administrators can trigger deployments.');
      return;
    }
    setTriggeringDeploy(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/render/deploy/trigger', { method: 'POST', headers });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success("Render high-fidelity Blueprint deployment triggered! Building components...");
        fetchRenderStatus();
      } else {
        throw new Error(data.error || "Deployment sync rejected.");
      }
    } catch (err: any) {
      toast.error(`Auto-Build Failed: ${err.message || err}`);
    } finally {
      setTriggeringDeploy(false);
    }
  };

  const handleTriggerServiceDeploy = async (serviceId: string, serviceName: string) => {
    if (!isAdmin) {
      toast.error('Only administrators can trigger deployments.');
      return;
    }
    try {
      toast.info(`Triggering server deploy for ${serviceName}...`);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/render/services/${encodeURIComponent(serviceId)}/deploy`, {
        method: 'POST',
        headers
      });
      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(`Service deployment rebuild triggered for ${serviceName}!`);
        fetchRenderStatus();
      } else {
        throw new Error(data.error || "Rebuild action failed.");
      }
    } catch (err: any) {
      toast.error(`Deployment trigger failed: ${err.message || err}`);
    }
  };
  
  const handleSave = async () => {
    if (!isAdmin) {
      toast.error('Permission Denied: Only administrators can update organization settings.');
      return;
    }
    setIsSaving(true);
    const attr = getUserAttribution();
    try {
      await setDoc(doc(db, 'settings', 'global'), {
        sharePrice: globalSettings?.sharePrice ?? 10,
        orgName: orgName.trim() || 'Organic-O-Eats',
        orgLocation: orgLocation.trim() || 'Mumbai, India',
        selfRegistration,
        expenseVisibility,
        settlementNotifications,
        updatedAt: Date.now(),
        updatedByName: attr.userName,
      }, { merge: true });
      toast.success('Settings updated successfully');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'settings/global');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportAllPDF = async () => {
    setIsExportingPDF(true);
    try {
      const [expensesSnapshot, incomesSnapshot, tasksSnapshot, membersSnapshot, settingsSnapshot] = await Promise.all([
        getDocs(query(collection(db, 'expenses'), orderBy('date', 'desc'))),
        getDocs(query(collection(db, 'incomes'), orderBy('date', 'desc'))),
        getDocs(query(collection(db, 'tasks'), orderBy('createdAt', 'desc'))),
        getDocs(collection(db, 'members')),
        getDoc(doc(db, 'settings', 'global')),
      ]);

      const expenses = expensesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const incomes = incomesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const tasks = tasksSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const members = membersSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const sharePrice = settingsSnapshot.exists() ? (settingsSnapshot.data().sharePrice ?? 10) : 10;

      // Prepare Doc
      const pdfDoc = new jsPDF();
      
      // Title / Header
      pdfDoc.setFontSize(22);
      pdfDoc.setTextColor(30, 41, 59); // Slate-800
      pdfDoc.text("Organic-O-Eats", 14, 20);
      pdfDoc.setFontSize(12);
      pdfDoc.setTextColor(100, 116, 139); // Slate-500
      pdfDoc.text("Complete Activity & Financial Report", 14, 27);
      
      pdfDoc.setDrawColor(226, 232, 240); // Slate-200
      pdfDoc.line(14, 32, 196, 32);

      // Metadata Info
      pdfDoc.setFontSize(9);
      pdfDoc.setTextColor(148, 163, 184); // Slate-400
      pdfDoc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 39);
      pdfDoc.text(`Organization Name: ${orgName}`, 14, 44);

      // Financial Highlights Box
      const totalIncome = incomes.reduce((sum, inc) => sum + (inc.amount || 0), 0);
      const totalExpense = expenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
      const netBalance = totalIncome - totalExpense;

      pdfDoc.setFillColor(248, 250, 252); // Slate-50
      pdfDoc.rect(14, 49, 182, 28, 'F');
      pdfDoc.setDrawColor(241, 245, 249); // Slate-100
      pdfDoc.rect(14, 49, 182, 28, 'S');

      pdfDoc.setFontSize(10);
      pdfDoc.setTextColor(71, 85, 105); // Slate-600
      pdfDoc.text("Total Incomes", 20, 56);
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(16, 185, 129); // Green-500
      pdfDoc.text(`₹${totalIncome.toLocaleString('en-IN')}`, 20, 64);

      pdfDoc.setFontSize(10);
      pdfDoc.setTextColor(71, 85, 105);
      pdfDoc.text("Total Expenses", 80, 56);
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(239, 68, 68); // Red-500
      pdfDoc.text(`₹${totalExpense.toLocaleString('en-IN')}`, 80, 64);

      pdfDoc.setFontSize(10);
      pdfDoc.setTextColor(71, 85, 105);
      pdfDoc.text("Net Balance", 140, 56);
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(netBalance >= 0 ? 16 : 239, netBalance >= 0 ? 185 : 68, netBalance >= 0 ? 129 : 68);
      pdfDoc.text(`₹${netBalance.toLocaleString('en-IN')}`, 140, 64);

      let currentY = 87;

      // Section 1: Incomes
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.text("1. Incomes Log", 14, currentY);
      currentY += 4;

      const incomesData = incomes.length > 0 ? incomes.map(inc => [
        inc.source || 'N/A',
        `₹${(inc.amount || 0).toLocaleString('en-IN')}`,
        inc.date || 'N/A',
        inc.category || 'N/A',
        inc.notes || ''
      ]) : [['No income records found.', '', '', '', '']];

      autoTable(pdfDoc, {
        head: [['Source', 'Amount', 'Date', 'Category', 'Notes']],
        body: incomesData,
        startY: currentY,
        theme: 'grid',
        styles: { fontSize: 8 },
        headStyles: { fillColor: [16, 185, 129], textColor: [255, 255, 255] } // Green
      });

      // Update currentY using the table's end Y coordinate
      currentY = (pdfDoc as any).lastAutoTable.finalY + 12;

      // Check if page overflow
      if (currentY > 250) {
        pdfDoc.addPage();
        currentY = 20;
      }

      // Section 2: Expenses
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.text("2. Expenses Log", 14, currentY);
      currentY += 4;

      const expensesData = expenses.length > 0 ? expenses.map(exp => [
        exp.description || 'N/A',
        `₹${(exp.amount || 0).toLocaleString('en-IN')}`,
        exp.date || 'N/A',
        exp.category || 'N/A',
        exp.paidBy === 'bank' ? 'Collective Bank' : (members.find(m => m.id === exp.paidBy)?.name || exp.createdByName || 'N/A')
      ]) : [['No expense records found.', '', '', '', '']];

      autoTable(pdfDoc, {
        head: [['Description', 'Amount', 'Date', 'Category', 'Paid By']],
        body: expensesData,
        startY: currentY,
        theme: 'grid',
        styles: { fontSize: 8 },
        headStyles: { fillColor: [239, 68, 68], textColor: [255, 255, 255] } // Red
      });

      currentY = (pdfDoc as any).lastAutoTable.finalY + 12;

      // Check if page overflow
      if (currentY > 210) {
        pdfDoc.addPage();
        currentY = 20;
      }

      // Section 3: Group Balance & Settlements
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.text("3. Group Balance & Settlements", 14, currentY);
      currentY += 4;

      const { balances, settlements } = calculateSettlements(members, expenses, incomes, sharePrice);

      // Personal overview helper if user can be matched
      const myMember = members.find(
        (m: any) => m.userId === user?.uid || (user?.email && m.email === user.email)
      );

      const peopleWhoOweMe = settlements.filter((s: any) => myMember && s.to === myMember.id);
      const peopleIOwe = settlements.filter((s: any) => myMember && s.from === myMember.id);

      if (myMember) {
        // Draw a light background rectangle for personal info
        pdfDoc.setFillColor(243, 244, 246);
        pdfDoc.rect(14, currentY, 182, 28, "F");

        pdfDoc.setFontSize(10);
        pdfDoc.setFont("Helvetica", "bold");
        pdfDoc.text(`Personal Dues Hub (${myMember.name})`, 18, currentY + 6);
        pdfDoc.setFont("Helvetica", "normal");
        pdfDoc.setFontSize(9);

        const netBal = balances[myMember.id] || 0;
        const balStr = netBal >= 0 
          ? `Owed to you: +₹${netBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : `You owe: -₹${Math.abs(netBal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        
        pdfDoc.text(balStr, 18, currentY + 12);

        let oweDetailsStr: string;
        if (peopleWhoOweMe.length > 0) {
          const detailLines = peopleWhoOweMe.map((s: any) => {
            const payerName = s.from === 'bank' ? 'Collective Bank' : (members.find((m: any) => m.id === s.from)?.name || "Member");
            return `${payerName} owes you ₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          });
          oweDetailsStr = `They need to give you: ${detailLines.join(', ')}`;
        } else if (netBal > 0) {
          oweDetailsStr = "You are owed a net refund from the pool.";
        } else if (netBal < 0 && peopleIOwe.length > 0) {
          const detailLines = peopleIOwe.map((s: any) => {
            const receiverName = s.to === 'bank' ? 'Collective Bank' : (members.find((m: any) => m.id === s.to)?.name || "Member");
            return `You owe ${receiverName} ₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
          });
          oweDetailsStr = `You need to settle up with: ${detailLines.join(', ')}`;
        } else {
          oweDetailsStr = "Your ledger is perfectly balanced. No one owes you, and you owe no one!";
        }

        pdfDoc.text(pdfDoc.splitTextToSize(oweDetailsStr, 174), 18, currentY + 18);
        currentY += 34;
      }

      const settlementRows = settlements.map((s: any) => {
        const debtorName = s.from === 'bank' ? 'Collective Bank' : (members.find((m: any) => m.id === s.from)?.name || `Member (${s.from.substring(0, 5)}...)`);
        const creditorName = s.to === 'bank' ? 'Collective Bank' : (members.find((m: any) => m.id === s.to)?.name || `Member (${s.to.substring(0, 5)}...)`);
        return [
          debtorName,
          creditorName,
          `₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        ];
      });

      autoTable(pdfDoc, {
        head: [['Sender (Debtor)', 'Receiver (Creditor)', 'Settlement Amount']],
        body: settlementRows.length > 0 ? settlementRows : [['Balanced', 'Balanced', 'No settlements pending']],
        startY: currentY,
        theme: 'grid',
        styles: { fontSize: 8 },
        headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255] }
      });

      currentY = (pdfDoc as any).lastAutoTable.finalY + 12;

      // Check page overflow
      if (currentY > 240) {
        pdfDoc.addPage();
        currentY = 20;
      }

      // Section 4: Tasks Board
      pdfDoc.setFontSize(14);
      pdfDoc.setTextColor(30, 41, 59);
      pdfDoc.text("4. Tasks & Backlog Board", 14, currentY);
      currentY += 4;

      const tasksData = tasks.length > 0 ? tasks.map(task => [
        task.title || 'N/A',
        task.description || '',
        (task.status || 'todo').replace('_', ' ').toUpperCase(),
        (task.priority || 'medium').toUpperCase(),
        members.find(m => m.id === task.assignedTo)?.name || 'Unassigned'
      ]) : [['No task records found.', '', '', '', '']];

      autoTable(pdfDoc, {
        head: [['Task Title', 'Description', 'Status', 'Priority', 'Assigned To']],
        body: tasksData,
        startY: currentY,
        theme: 'grid',
        styles: { fontSize: 8 },
        headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255] } // Indigo
      });

      // Footer logic on every page
      const pageCount = pdfDoc.getNumberOfPages();
      for (let i = 1; i <= pageCount; i++) {
        pdfDoc.setPage(i);
        pdfDoc.setFontSize(8);
        pdfDoc.setTextColor(148, 163, 184);
        pdfDoc.text(`Page ${i} of ${pageCount}`, 14, 287);
        pdfDoc.text("Organic-O-Eats Data Export System", 140, 287);
      }

      const reportName = `organicoeats_activity_report_${getLocalDateString()}.pdf`;
      downloadPDFFile(pdfDoc, reportName);
      toast.success("Activity PDF exported successfully!");
    } catch (e: any) {
      toast.error(`Export failed: ${e.message || e}`);
    } finally {
      setIsExportingPDF(false);
    }
  };

  const handlePrintHTMLBypass = async () => {
    setIsExportingPDF(true);
    try {
      const [expensesSnapshot, incomesSnapshot, tasksSnapshot, membersSnapshot, settingsSnapshot] = await Promise.all([
        getDocs(query(collection(db, 'expenses'), orderBy('date', 'desc'))),
        getDocs(query(collection(db, 'incomes'), orderBy('date', 'desc'))),
        getDocs(query(collection(db, 'tasks'), orderBy('createdAt', 'desc'))),
        getDocs(collection(db, 'members')),
        getDoc(doc(db, 'settings', 'global')),
      ]);

      const expenses = expensesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const incomes = incomesSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const tasks = tasksSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const members = membersSnapshot.docs.map(d => ({ id: d.id, ...d.data() as any }));
      const sharePrice = settingsSnapshot.exists() ? (settingsSnapshot.data().sharePrice ?? 10) : 10;

      printActivityReportHTML(incomes, expenses, tasks, members, user, sharePrice);
      toast.success("Safe print/PDF preview launched successfully!");
    } catch (e: any) {
      toast.error(`Print rendering failed: ${e.message || e}`);
    } finally {
      setIsExportingPDF(false);
    }
  };

  const handleExportAllExcel = async () => {
    setIsExportingCSV(true);
    try {
      const expensesSnapshot = await getDocs(query(collection(db, 'expenses'), orderBy('date', 'desc')));
      const expenses = expensesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      const incomesSnapshot = await getDocs(query(collection(db, 'incomes'), orderBy('date', 'desc')));
      const incomes = incomesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      const tasksSnapshot = await getDocs(query(collection(db, 'tasks'), orderBy('createdAt', 'desc')));
      const tasks = tasksSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      const membersSnapshot = await getDocs(collection(db, 'members'));
      const members = membersSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      // Create a workbook
      const wb = XLSX.utils.book_new();

      // Sheet 1: Incomes
      const incomesSheetData = incomes.map(inc => ({
        'Source': inc.source || '',
        'Amount': inc.amount || 0,
        'Date': inc.date || '',
        'Category': inc.category || '',
        'Notes': inc.notes || ''
      }));
      const wsIncomes = XLSX.utils.json_to_sheet(incomesSheetData);
      XLSX.utils.book_append_sheet(wb, wsIncomes, "Incomes");

      // Sheet 2: Expenses
      const expensesSheetData = expenses.map(exp => ({
        'Description': exp.description || '',
        'Amount': exp.amount || 0,
        'Date': exp.date || '',
        'Category': exp.category || '',
        'Paid By': exp.paidBy === 'bank' ? 'Collective Bank' : (members.find(m => m.id === exp.paidBy)?.name || exp.createdByName || 'N/A')
      }));
      const wsExpenses = XLSX.utils.json_to_sheet(expensesSheetData);
      XLSX.utils.book_append_sheet(wb, wsExpenses, "Expenses");

      // Sheet 3: Tasks
      const tasksSheetData = tasks.map(task => ({
        'Title': task.title || '',
        'Description': task.description || '',
        'Status': (task.status || 'todo').toUpperCase(),
        'Priority': (task.priority || 'medium').toUpperCase(),
        'Assigned To': members.find(m => m.id === task.assignedTo)?.name || 'Unassigned',
        'Created By': task.createdByName || ''
      }));
      const wsTasks = XLSX.utils.json_to_sheet(tasksSheetData);
      XLSX.utils.book_append_sheet(wb, wsTasks, "Tasks");

      // Sheet 4: Members
      const membersSheetData = members.map(m => ({
        'Name': m.name || '',
        'Email': m.email || '',
        'Role': (m.role || 'member').toUpperCase(),
        'Status': m.status || ''
      }));
      const wsMembers = XLSX.utils.json_to_sheet(membersSheetData);
      XLSX.utils.book_append_sheet(wb, wsMembers, "Members");

      // Write and Save
      XLSX.writeFile(wb, `organicoeats_full_data_archive_${getLocalDateString()}.xlsx`);
      toast.success("Excel Archive downloaded successfully!");
    } catch (e: any) {
      toast.error(`Excel Export failed: ${e.message || e}`);
    } finally {
      setIsExportingCSV(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      toast.success('Logged out successfully');
    } catch {
      toast.error('Failed to logout');
    }
  };

  return (
    <div className="space-y-8 pb-10">
      <div>
        <h1 className="text-4xl font-black tracking-tight text-foreground flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-secondary flex items-center justify-center text-foreground shadow-sm">
            <Settings className="w-6 h-6" />
          </div>
          Organization Settings
        </h1>
        <p className="text-muted-foreground mt-2 font-medium">Configure your community structure and preferences.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-6">
          <Card className="border-none shadow-sm bg-card/50">
            <CardHeader>
              <CardTitle className="text-xl font-bold flex items-center gap-2">
                <Building2 className="w-5 h-5 text-primary" />
                General Information
              </CardTitle>
              <CardDescription>Primary identity details for your organization.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="org-name">Organization Name</Label>
                  <Input
                    id="org-name"
                    placeholder="Organic-O-Eats"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    disabled={!isAdmin}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="org-id">Organization ID</Label>
                  <Input id="org-id" value="O-EATS-001" disabled className="bg-muted/50" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="location">Base Location</Label>
                  <div className="relative">
                    <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="location"
                      className="pl-10"
                      placeholder="Mumbai, India"
                      value={orgLocation}
                      onChange={(e) => setOrgLocation(e.target.value)}
                      disabled={!isAdmin}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="currency">Default Currency</Label>
                  <Input id="currency" value="INR (₹)" disabled className="bg-muted/50" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-none shadow-sm bg-card/50">
            <CardHeader>
              <CardTitle className="text-xl font-bold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-500" />
                Governance & Privacy
              </CardTitle>
              <CardDescription>Control access rules and member permissions.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
               <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Self-Registration</Label>
                    <p className="text-xs text-muted-foreground">Allow members to join via private invite link.</p>
                  </div>
                  <Switch checked={selfRegistration} onCheckedChange={setSelfRegistration} disabled={!isAdmin} />
               </div>
               <Separator />
               <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Expense Visibility</Label>
                    <p className="text-xs text-muted-foreground">Members can see each other's split history.</p>
                  </div>
                  <Switch checked={expenseVisibility} onCheckedChange={setExpenseVisibility} disabled={!isAdmin} />
               </div>
               <Separator />
               <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label>Settlement Notifications</Label>
                    <p className="text-xs text-muted-foreground">Broadcast alerts when debts are cleared.</p>
                  </div>
                  <Switch checked={settlementNotifications} onCheckedChange={setSettlementNotifications} disabled={!isAdmin} />
               </div>
            </CardContent>
          </Card>

          <Card className="border-none shadow-sm bg-card/50">
            <CardHeader>
              <CardTitle className="text-xl font-bold flex items-center gap-2">
                <Database className="w-5 h-5 text-indigo-500" />
                Render Relational Redundancy Backup
              </CardTitle>
              <CardDescription>
                Synchronize and replicate your primary Firebase documents into Render's PostgreSQL storage.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between p-4 rounded-xl border border-border/40 bg-secondary/15 gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Engine Status:</span>
                    {backupStatus.status === 'active' ? (
                      <span className="inline-flex items-center gap-1.5 px-2 bg-emerald-500/10 text-emerald-500 text-[10px] font-black rounded-full h-5">
                        <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />
                        PostgreSQL Active
                      </span>
                    ) : backupStatus.status === 'error' ? (
                      <span className="inline-flex items-center gap-1.5 px-2 bg-rose-500/10 text-rose-500 text-[10px] font-black rounded-full h-5">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        Relational Error
                      </span>
                    ) : backupStatus.status === 'checking' ? (
                      <span className="inline-flex items-center gap-1.5 px-2 bg-amber-500/10 text-amber-500 text-[10px] font-black rounded-full h-5 animate-pulse">
                        Probing...
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 bg-slate-500/10 text-slate-500 text-[10px] font-black rounded-full h-5">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                        Simulation Sandbox
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{backupStatus.message}</p>
                </div>
                <Button 
                  onClick={handleSyncBackup} 
                  disabled={!isAdmin || isSyncing} 
                  variant={backupStatus.status === 'active' ? "default" : "outline"}
                  className="font-bold shrink-0 self-center h-8"
                  size="sm"
                >
                  {isSyncing ? (
                    <>
                      <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />
                      Syncing...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3 h-3 mr-1.5" />
                      Force Backup
                    </>
                  )}
                </Button>
              </div>

              <div className="grid grid-cols-3 gap-4 text-center">
                <div className="p-3 rounded-xl bg-secondary/10 border border-border/20">
                  <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest text-ellipsis overflow-hidden truncate">Expenses</p>
                  <p className="text-xl font-black text-foreground mt-1">{backupStatus.counts?.expenses || 0}</p>
                </div>
                <div className="p-3 rounded-xl bg-secondary/10 border border-border/20">
                  <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest text-ellipsis overflow-hidden truncate">Incomes</p>
                  <p className="text-xl font-black text-foreground mt-1">{backupStatus.counts?.incomes || 0}</p>
                </div>
                <div className="p-3 rounded-xl bg-secondary/10 border border-border/20">
                  <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest text-ellipsis overflow-hidden truncate">Members</p>
                  <p className="text-xl font-black text-foreground mt-1">{backupStatus.counts?.members || 0}</p>
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground leading-relaxed">
                ℹ️ <strong>Deployment Data Redundancy:</strong> Render services provide extreme database durability. When a <code>DATABASE_URL</code> is provisioned in Render, backups automatically insert replicated records to relational Postgres Tables. If not yet deployed to production, it functions in Sandbox Simulation mode perfectly for local preview.
              </p>
            </CardContent>
          </Card>

          <Card className="border-none shadow-sm bg-card/50">
            <CardHeader className="pb-3 border-b border-border/10">
              <div className="flex items-center justify-between">
                <div className="space-y-1">
                  <CardTitle className="text-xl font-bold flex items-center gap-2">
                    <Globe className="w-5 h-5 text-indigo-500 animate-pulse" />
                    Render Deployments & Diagnostics Hub
                  </CardTitle>
                  <CardDescription>
                    Monitor, debug, and coordinate live releases directly to Render via REST Orchestration.
                  </CardDescription>
                </div>
                <Button 
                  size="sm" 
                  variant="outline" 
                  className="font-semibold text-xs h-7"
                  onClick={fetchRenderStatus} 
                  disabled={renderStatus.loading}
                >
                  <RefreshCw className={`w-3 h-3 mr-1 ${renderStatus.loading ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              
              {/* Alert or loading status */}
              {!isAdmin ? (
                <div className="p-4 rounded-xl border border-border/40 bg-secondary/15 text-xs text-muted-foreground">
                  Administrator access is required to view and trigger Render deployment pipelines.
                </div>
              ) : renderStatus.loading && renderStatus.runs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-6 text-center text-muted-foreground gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
                  <p className="text-xs">Querying Render's Orchestrator v1 API endpoints...</p>
                </div>
              ) : renderStatus.configured === false ? (
                <div className="p-4 rounded-xl border border-border/40 bg-secondary/15 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-xs text-foreground">
                    <Globe className="w-4 h-4 text-muted-foreground" />
                    Render Orchestration Not Configured
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Configure <code className="font-mono">RENDER_API_KEY</code> and <code className="font-mono">RENDER_BLUEPRINT_ID</code> on the server to monitor and trigger Render deployments.
                  </p>
                </div>
              ) : renderStatus.error ? (
                <div className="p-4 rounded-xl border border-destructive/20 bg-destructive/5 text-destructive space-y-2">
                  <div className="flex items-center gap-2 font-bold text-xs">
                    <AlertTriangle className="w-4 h-4 text-rose-500" />
                    Render API Diagnostic Warning
                  </div>
                  <p className="text-xs leading-relaxed">
                    {renderStatus.error}. Check if your Render token is valid, or ensure the Blueprint ID is active.
                  </p>
                </div>
              ) : null}

              {/* Main Orchestrator Panels */}
              {isAdmin && renderStatus.configured && (!renderStatus.loading || renderStatus.runs.length > 0) ? (
                <div className="space-y-6">
                  {/* Status Indicator */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between p-4 rounded-xl border border-border/40 bg-secondary/15 gap-4">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Blueprint ID: <code className="text-primary font-mono text-[10px]">{renderStatus.blueprintId || 'Unassigned'}</code></p>
                      <h4 className="text-sm font-black flex items-center gap-2">
                        {renderStatus.blueprint?.blueprint?.name || "Cooperative Financials App"}
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] uppercase font-bold bg-indigo-500/10 text-indigo-400">
                          Blueprint Spec
                        </span>
                      </h4>
                      <p className="text-xs text-muted-foreground">Coordinates Postgres, Node backends, and assets simultaneously.</p>
                    </div>

                    <Button 
                      onClick={handleTriggerBlueprint} 
                      disabled={!isAdmin || triggeringDeploy}
                      className="font-bold shrink-0 self-center bg-indigo-600 hover:bg-indigo-700 text-white h-9 px-4"
                      size="sm"
                    >
                      {triggeringDeploy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" />
                          Triggering Blueprint Sync...
                        </>
                      ) : (
                        <>
                          <Cpu className="w-3.5 h-3.5 mr-2" />
                          Force Blueprint Build & Sync
                        </>
                      )}
                    </Button>
                  </div>

                  {/* Blueprint Runs Timeline */}
                  <div className="space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-indigo-400" />
                      Blueprint Run & Error Diagnostic History
                    </h4>
                    
                    {renderStatus.runs.length === 0 ? (
                      <div className="p-4 rounded-xl border border-dashed border-border/40 text-center text-xs text-muted-foreground">
                        No blueprint run history captured. Trigger a sync above to create a run record.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
                        {renderStatus.runs.map((r: any) => {
                          const run = r.blueprintRun || r;
                          const isFailed = run.status === 'failed';
                          const isSuccess = run.status === 'succeeded';
                          const isRunning = ['initiated', 'syncing', 'running', 'in_progress'].includes(run.status);
                          
                          return (
                            <div key={run.id} className="p-3 rounded-xl border border-border/30 bg-card flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 hover:border-indigo-500/20 transition-all text-xs">
                              <div className="space-y-1.5 flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground select-all font-black font-mono">
                                    ID: {run.id}
                                  </span>
                                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                    isSuccess ? "bg-emerald-500/10 text-emerald-500" :
                                    isFailed ? "bg-rose-500/10 text-rose-500" :
                                    isRunning ? "bg-amber-500/10 text-amber-500 animate-pulse" :
                                    "bg-muted text-muted-foreground"
                                  }`}>
                                    {isFailed ? <AlertTriangle className="w-2.5 h-2.5" /> : isSuccess ? <CheckCircle2 className="w-2.5 h-2.5" /> : <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                                    {run.status}
                                  </span>
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                  Trigger: <span className="font-semibold text-foreground capitalize">{run.trigger?.type || 'manual'}</span> • Created: {run.createdAt ? new Date(run.createdAt).toLocaleString() : 'Just now'}
                                </p>
                                {isFailed && (
                                  <div className="text-[10px] text-rose-400 p-2 rounded bg-rose-500/5 border border-rose-500/10 mt-1 leading-normal font-mono select-all">
                                    ❌ Diagnostic Log: Blueprint run failed. Root reason: {run.error || "Free-tier Blueprint capacity limit exceeded or resource billing validation error."}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Independent/Static Web Fallback Services */}
                  <div className="space-y-3 pt-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-emerald-400" />
                      Individual Services & Static Web Fallback Controls
                    </h4>
                    <p className="text-[11px] text-muted-foreground leading-normal">
                      💡 <strong>Render Single Blueprint Limit Check:</strong> If the blueprint fails due to "Only 1 free blueprint is allowed per account", you can trigger static or standalone web service builds directly below:
                    </p>

                    {renderStatus.services.length === 0 ? (
                      <div className="p-4 rounded-xl border border-dashed border-border/40 text-center text-xs text-muted-foreground">
                        No active standalone services found connected to this API key.
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                        {renderStatus.services.map((s: any) => {
                          const service = s.service || s;
                          const isStatic = service.type === 'static_site';
                          const isSuspended = service.suspended === 'suspended';
                          
                          return (
                            <div key={service.id} className="p-3 rounded-xl border border-border/30 bg-card flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 hover:border-indigo-500/20 transition-all text-xs">
                              <div className="space-y-1 flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-foreground text-[13px]">{service.name}</span>
                                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase font-bold ${
                                    isStatic ? "bg-emerald-500/10 text-emerald-500" : "bg-sky-500/10 text-sky-400"
                                  }`}>
                                    {isStatic ? 'Static Web' : 'Web Service'}
                                  </span>
                                  {isSuspended && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] uppercase font-bold bg-rose-500/10 text-rose-500">
                                      Suspended
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-muted-foreground truncate select-all">
                                  Repo: <code className="text-secondary-foreground font-mono">{service.repo || 'github.com'}</code> • Branch: <code className="text-secondary-foreground font-mono">{service.branch || 'main'}</code>
                                </p>
                                {service.url && (
                                  <a href={service.url} target="_blank" rel="noopener noreferrer" className="text-[10px] text-indigo-400 hover:underline flex items-center mt-1 truncate">
                                    🔗 {service.url}
                                  </a>
                                )}
                              </div>
                              
                              <Button 
                                size="sm" 
                                variant="outline" 
                                className="font-bold self-start sm:self-center shrink-0 text-xs border-indigo-500/20 hover:bg-indigo-500/10 h-8"
                                onClick={() => handleTriggerServiceDeploy(service.id, service.name)}
                              >
                                Rebuild & Deploy
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              <p className="text-[11px] text-muted-foreground leading-normal mt-2">
                ℹ️ <strong>Developer Orchestration Mode:</strong> The deployment dashboard leverages Render's REST v1 endpoints. Your Render blueprint links the primary service configurations and triggers automated git builds. Polling retrieves build outputs and reports diagnostic errors in real time.
              </p>
            </CardContent>
          </Card>

          <Card className="border-none shadow-sm bg-card/50">
             <CardHeader>
                <CardTitle className="text-xl font-bold flex items-center gap-2">
                   <Database className="w-5 h-5 text-indigo-500" />
                   Data Export Center
                </CardTitle>
                <CardDescription>Generate and download professional executive reports or raw backups of all organization records.</CardDescription>
             </CardHeader>
             <CardContent className="space-y-4">
                {/* PDF Report Export Block */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-5 bg-rose-500/5 rounded-xl border border-dashed border-rose-500/20 gap-4">
                   <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-rose-500 flex items-center justify-center text-white">
                         <FileDown className="w-5 h-5" />
                      </div>
                      <div>
                         <p className="font-bold text-sm">Prism Activity & Audit Report (PDF)</p>
                         <p className="text-xs text-muted-foreground max-w-sm">
                            A beautifully synthesized executive document featuring high-level financial KPIs, a comprehensive income stream catalog, dynamic split-expense registers, and backlog lists.
                         </p>
                      </div>
                   </div>
                   <div className="flex flex-row flex-wrap sm:flex-nowrap gap-2 w-full sm:w-auto self-stretch sm:self-auto justify-end">
                      <Button 
                         size="sm" 
                         variant="outline" 
                         onClick={handleExportAllPDF}
                         disabled={isExportingPDF}
                         className="border-rose-500/35 hover:bg-rose-500/10 text-rose-600 hover:text-rose-700 min-w-[125px] font-semibold"
                      >
                         {isExportingPDF ? (
                            <>
                               <Loader2 className="w-3.5 h-3.5 animate-spin mr-2" />
                               Compiling...
                            </>
                         ) : (
                            "Download PDF"
                         )}
                      </Button>
                       <Button 
                          size="sm" 
                          variant="default" 
                          onClick={handlePrintHTMLBypass}
                          disabled={isExportingPDF}
                          className="bg-rose-600 hover:bg-rose-700 text-white font-semibold min-w-[180px] shadow-sm shadow-rose-500/25"
                       >
                          Print / Save PDF
                       </Button>
                    </div>
                 </div>
                 <div className="text-[11px] text-rose-600/90 leading-relaxed font-normal bg-rose-500/5 p-3 rounded-lg border border-rose-500/10 hover:bg-rose-500/10 transition-colors mt-2">
                    ⚠️ <strong>Antivirus Block (Virus scan failed)?</strong> If your organization's browser security blocks raw file downloads, click the <strong>Print / Save (Bypass Errors)</strong> button. This compiles the report into a clean print-preview page and opens your browser's safe native print dialog (immune to false-positive scanner blocks). Under destination, select <strong>"Save as PDF"</strong>.
                 </div>
                 


                {/* Excel Export Block */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-5 bg-emerald-500/5 rounded-xl border border-dashed border-emerald-500/20 gap-4">
                   <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-emerald-500 flex items-center justify-center text-white">
                         <FileSpreadsheet className="w-5 h-5" />
                      </div>
                      <div>
                         <p className="font-bold text-sm">Complete Data Workbook (Excel)</p>
                         <p className="text-xs text-muted-foreground max-w-sm">
                            Extrude all raw collections directly into separate worksheets for advanced database analytics, financial balancing, and data science audits.
                         </p>
                      </div>
                   </div>
                   <Button 
                      size="sm" 
                      variant="outline" 
                      onClick={handleExportAllExcel}
                      disabled={isExportingCSV}
                      className="border-emerald-500/35 hover:bg-emerald-500/10 text-emerald-600 hover:text-emerald-700 min-w-[125px] font-semibold"
                   >
                      {isExportingCSV ? (
                         <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin mr-2" />
                            Archiving...
                         </>
                      ) : (
                         "Prepare CSV"
                      )}
                   </Button>
                </div>
             </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
           <Card className="border-none shadow-sm bg-primary text-primary-foreground">
              <CardContent className="pt-6">
                 <div className="flex items-center gap-4 mb-4">
                    <div className="w-12 h-12 rounded-full border-2 border-primary-foreground/20 bg-background/10 flex items-center justify-center overflow-hidden">
                       {user?.photoURL ? (
                          <img src={user.photoURL} alt={user.displayName || ''} className="w-full h-full object-cover" />
                       ) : (
                          <User className="w-6 h-6" />
                       )}
                    </div>
                    <div>
                       <p className="font-black truncate max-w-[150px]">{user?.displayName || 'Administrator'}</p>
                       <p className="text-xs opacity-70">Privileged Superuser</p>
                    </div>
                 </div>
                 <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs px-1">
                       <span className="opacity-70 flex items-center gap-2"><Mail className="w-3 h-3" /> Email</span>
                       <span className="font-medium truncate max-w-[120px]">{user?.email}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs px-1">
                       <span className="opacity-70 flex items-center gap-2"><Lock className="w-3 h-3" /> Auth Method</span>
                       <span className="font-medium">Google OAuth 2.0</span>
                    </div>
                 </div>
                 <Button onClick={handleLogout} variant="secondary" className="w-full mt-6 bg-white text-primary hover:bg-neutral-100 font-bold">
                    <LogOut className="w-4 h-4 mr-2" /> Log Out
                 </Button>
              </CardContent>
           </Card>

           <Card className="border border-border/60 shadow-sm bg-card">
              <CardHeader className="pb-3">
                 <CardTitle className="text-sm font-bold text-foreground">Appearance</CardTitle>
                 <CardDescription className="text-xs">
                    Switch between light, dark, or system color mode.
                 </CardDescription>
              </CardHeader>
              <CardContent>
                 <ThemeToggle variant="segmented" />
              </CardContent>
           </Card>

           <Card className="border-none shadow-sm bg-card/50">
              <CardContent className="pt-6 space-y-4">
                 <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Quick Actions</p>
                 <div className="space-y-1">
                    <Button
                      variant="ghost"
                      onClick={() => onPageChange?.('reports')}
                      className="w-full justify-between text-foreground hover:bg-muted font-medium"
                    >
                       Reports &amp; Audit Ledger <ChevronRight className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => onPageChange?.('members')}
                      className="w-full justify-between text-foreground hover:bg-muted font-medium"
                    >
                       Invite Members <ChevronRight className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => onPageChange?.('bank')}
                      className="w-full justify-between text-foreground hover:bg-muted font-medium"
                    >
                       Bank Treasury <ChevronRight className="w-4 h-4" />
                    </Button>
                 </div>
              </CardContent>
           </Card>
        </div>
      </div>

      <div className="fixed bottom-8 right-8 z-50">
        <Button 
          size="lg" 
          onClick={handleSave} 
          disabled={!isAdmin || isSaving}
          className="shadow-2xl shadow-primary/30 h-14 px-8 rounded-2xl bg-primary text-primary-foreground font-black tracking-tight hover:scale-105 transition-all disabled:opacity-50"
        >
          {isSaving ? (
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
          ) : (
            <Save className="w-5 h-5 mr-2" />
          )}
          {isSaving ? 'Applying Changes...' : 'Save All Settings'}
        </Button>
      </div>
    </div>
  );
}
