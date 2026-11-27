import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { auth } from "./firebase";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getUserAttribution() {
  const user = auth.currentUser;
  const userName = user?.displayName || user?.email?.split('@')[0] || 'Unknown User';

  const ua = navigator.userAgent;
  let device = 'Web';
  if (/mobile/i.test(ua)) device = 'Mobile';
  if (/tablet/i.test(ua)) device = 'Tablet';
  if (/iPad|iPhone|iPod/.test(ua)) device = 'iOS';
  if (/Android/.test(ua)) device = 'Android';
  if (/Macintosh/.test(ua)) device = 'Mac';
  if (/Windows/.test(ua)) device = 'Windows';
  if (/Linux/.test(ua)) device = 'Linux';

  return {
    userName,
    userId: user?.uid,
    device,
    timestamp: Date.now(),
  };
}

/**
 * Generates an HTML report and invokes the browser print subsystem cleanly
 * via an embedded hidden iframe (avoids popup blockers and window.open).
 */
export function printActivityReportHTML(
  incomes: any[],
  expenses: any[],
  tasks: any[],
  members: any[],
  user?: any,
  sharePrice: number = 10
) {
  const totalIncome = incomes.reduce((sum, inc) => sum + (parseFloat(inc.amount) || 0), 0);
  const totalExpense = expenses.reduce((sum, exp) => sum + (parseFloat(exp.amount) || 0), 0);
  const netBalance = totalIncome - totalExpense;

  const { balances, settlements } = calculateSettlements(members, expenses, incomes, sharePrice);

  const myMember = user
    ? members.find((m: any) => m.userId === user?.uid || (user?.email && m.email === user.email))
    : null;
  const peopleWhoOweMe = settlements.filter((s: any) => myMember && s.to === myMember.id);
  const peopleIOwe = settlements.filter((s: any) => myMember && s.from === myMember.id);

  const resolvePartyName = (id: string) => {
    if (id === 'bank') return 'Collective Bank';
    return members.find((m: any) => m.id === id)?.name || `Member (${String(id).substring(0, 5)})`;
  };

  let personalBoxHtml = '';
  if (myMember) {
    const netBal = balances[myMember.id] || 0;
    const isCredit = netBal >= 0;
    const balColor = isCredit ? '#10b981' : '#ef4444';
    const absBal = Math.abs(netBal).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const balText = isCredit ? `Owed to you: +₹${absBal}` : `You owe: -₹${absBal}`;

    let detailsText: string;
    if (peopleWhoOweMe.length > 0) {
      const list = peopleWhoOweMe
        .map((s: any) => {
          const debtorName = escapeHtml(resolvePartyName(s.from));
          return `<strong>${debtorName}</strong> owes you ₹${s.amount.toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
        })
        .join(', ');
      detailsText = `These payments need to be made to you: ${list}.`;
    } else if (netBal > 0) {
      detailsText = 'You are owed a net share from the cooperative pool.';
    } else if (netBal < 0 && peopleIOwe.length > 0) {
      const list = peopleIOwe
        .map((s: any) => {
          const receiverName = escapeHtml(resolvePartyName(s.to));
          return `You need to pay <strong>${receiverName}</strong> ₹${s.amount.toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
        })
        .join(', ');
      detailsText = `You need to settle up with: ${list}.`;
    } else {
      detailsText = 'Your ledger is perfectly balanced. No dues pending.';
    }

    personalBoxHtml = `
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #4f46e5; border-radius: 12px; padding: 16px; margin-bottom: 24px; text-align: left;">
        <h4 style="margin: 0 0 6px 0; font-size: 13px; font-weight: 700; color: #0f172a;">Personal Settlement Overview (${escapeHtml(myMember.name)})</h4>
        <div style="font-size: 14px; font-weight: 700; color: ${balColor}; margin-bottom: 8px;">${balText}</div>
        <p style="margin: 0; font-size: 12px; color: #475569; line-height: 1.5;">${detailsText}</p>
      </div>
    `;
  }

  const settlementsRowsHtml =
    settlements.length > 0
      ? settlements
          .map((s: any) => {
            const debtorName = escapeHtml(resolvePartyName(s.from));
            const creditorName = escapeHtml(resolvePartyName(s.to));
            return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 12px; color: #1e293b; font-weight: 600;">${debtorName}</td>
        <td style="padding: 10px 12px; color: #1e293b; font-weight: 600;">${creditorName}</td>
        <td style="padding: 10px 12px; font-weight: 700; color: #4f46e5;">₹${s.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
    `;
          })
          .join('')
      : `
    <tr>
      <td colspan="3" style="text-align: center; padding: 20px; color: #94a3b8; font-style: italic;">All debts are fully settled! No payments pending.</td>
    </tr>
  `;

  const memberBalancesHtml =
    members.length > 0
      ? members
          .map((m: any) => {
            const netBal = balances[m.id] || 0;
            const isCredit = netBal >= 0.01;
            const isDebit = netBal <= -0.01;
            const statusText = isCredit
              ? `Owed +₹${netBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : isDebit
              ? `Owes ₹${Math.abs(netBal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : 'Settled';
            const badgeBg = isCredit ? '#f0fdf4' : isDebit ? '#fef2f2' : '#f1f5f9';
            const badgeColor = isCredit ? '#15803d' : isDebit ? '#b91c1c' : '#475569';

            return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 12px; color: #1e293b; font-weight: 500;">${escapeHtml(m.name)}</td>
        <td style="padding: 10px 12px; color: #475569;">${escapeHtml(m.email || 'No email')}</td>
        <td style="padding: 10px 12px; text-align: right;"><span style="background-color: ${badgeBg}; color: ${badgeColor}; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600;">${statusText}</span></td>
      </tr>
    `;
          })
          .join('')
      : `
    <tr>
      <td colspan="3" style="text-align: center; padding: 20px; color: #94a3b8; font-style: italic;">No members found.</td>
    </tr>
  `;

  const incomesRows =
    incomes.length > 0
      ? incomes
          .map(
            (inc) => `
    <tr style="border-bottom: 1px solid #f1f5f9;">
      <td style="padding: 10px 12px; color: #1e293b; font-weight: 500;">${escapeHtml(inc.source || 'N/A')}</td>
      <td style="padding: 10px 12px; font-weight: 600; color: #10b981;">₹${(parseFloat(inc.amount) || 0).toLocaleString('en-IN')}</td>
      <td style="padding: 10px 12px; color: #475569;">${escapeHtml(inc.date || 'N/A')}</td>
      <td style="padding: 10px 12px;"><span style="background-color: #f0fdf4; color: #166534; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 500;">${escapeHtml(inc.category || 'N/A')}</span></td>
      <td style="padding: 10px 12px; color: #64748b; font-size: 11px;">${escapeHtml(inc.notes || '')}</td>
    </tr>
  `
          )
          .join('')
      : `
    <tr>
      <td colspan="5" style="text-align: center; padding: 24px; color: #94a3b8; font-style: italic;">No income logs processed.</td>
    </tr>
  `;

  const expensesRows =
    expenses.length > 0
      ? expenses
          .map((exp) => {
            const paidByName =
              exp.paidBy === 'bank'
                ? 'Collective Bank'
                : members.find((m: any) => m.id === exp.paidBy)?.name || exp.createdByName || 'N/A';
            return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 12px; color: #1e293b; font-weight: 500;">${escapeHtml(exp.description || 'N/A')}</td>
        <td style="padding: 10px 12px; font-weight: 600; color: #ef4444;">₹${(parseFloat(exp.amount) || 0).toLocaleString('en-IN')}</td>
        <td style="padding: 10px 12px; color: #475569;">${escapeHtml(exp.date || 'N/A')}</td>
        <td style="padding: 10px 12px;"><span style="background-color: #fef2f2; color: #991b1b; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 500;">${escapeHtml(exp.category || 'N/A')}</span></td>
        <td style="padding: 10px 12px; color: #475569; font-weight: 500;">${escapeHtml(paidByName)}</td>
      </tr>
    `;
          })
          .join('')
      : `
    <tr>
      <td colspan="5" style="text-align: center; padding: 24px; color: #94a3b8; font-style: italic;">No expense logs processed.</td>
    </tr>
  `;

  const tasksRows =
    tasks.length > 0
      ? tasks
          .map((task) => {
            const assignedToName = members.find((m: any) => m.id === task.assignedTo)?.name || 'Unassigned';

            let statusColor = '#475569';
            let statusBg = '#f1f5f9';
            if (task.status === 'done' || task.status === 'completed') {
              statusColor = '#15803d';
              statusBg = '#f0fdf4';
            } else if (task.status === 'in_progress') {
              statusColor = '#1d4ed8';
              statusBg = '#eff6ff';
            }

            const prioColor = task.priority === 'high' ? '#dc2626' : '#475569';

            return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 12px; color: #1e293b; font-weight: 600;">${escapeHtml(task.title || 'N/A')}</td>
        <td style="padding: 10px 12px; color: #64748b; font-size: 11px;">${escapeHtml(task.description || '')}</td>
        <td style="padding: 10px 12px;"><span style="color: ${statusColor}; background-color: ${statusBg}; padding: 3px 8px; border-radius: 6px; font-weight: 600; font-size: 11px;">${escapeHtml(String(task.status || 'todo').replace('_', ' ').toUpperCase())}</span></td>
        <td style="padding: 10px 12px; color: ${prioColor}; font-weight: 600; font-size: 11px;">${escapeHtml(String(task.priority || 'medium').toUpperCase())}</td>
        <td style="padding: 10px 12px; color: #475569;">${escapeHtml(assignedToName)}</td>
      </tr>
    `;
          })
          .join('')
      : `
    <tr>
      <td colspan="5" style="text-align: center; padding: 24px; color: #94a3b8; font-style: italic;">No task history found in the database.</td>
    </tr>
  `;

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>Organic-O-Eats - Complete Activity &amp; Financial Report</title>
      <style>
        * { box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #1e293b;
          margin: 0;
          padding: 24px;
          background-color: #ffffff;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          border-bottom: 2px solid #f1f5f9;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .title { font-size: 28px; font-weight: 800; color: #0f172a; margin: 0; }
        .subtitle { font-size: 13px; color: #64748b; margin: 4px 0 0 0; font-weight: 500; }
        .meta-box { font-size: 12px; color: #64748b; text-align: right; line-height: 1.6; }
        .kpi-container { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 32px; }
        .kpi-card { background-color: #f8fafc; border: 1px solid #f1f5f9; border-radius: 12px; padding: 16px; text-align: left; }
        .kpi-label { font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
        .kpi-value { font-size: 22px; font-weight: 800; margin-top: 6px; }
        .section-title { font-size: 16px; font-weight: 700; color: #0f172a; margin: 28px 0 12px 0; border-bottom: 2px solid #f1f5f9; padding-bottom: 6px; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 12px; text-align: left; }
        th { background-color: #f8fafc; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; font-size: 10px; font-weight: 700; padding: 10px 12px; border-bottom: 2px solid #e2e8f0; }
        td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <h1 class="title">Organic-O-Eats MPCS. Ltd</h1>
          <p class="subtitle">Complete Activity &amp; Financial Report</p>
        </div>
        <div class="meta-box">
          <p style="margin: 0;"><strong>Generated:</strong> ${escapeHtml(new Date().toLocaleString())}</p>
          <p style="margin: 4px 0 0 0;"><strong>Entity:</strong> Organic-O-Eats MPCS</p>
        </div>
      </div>

      <div class="kpi-container">
        <div class="kpi-card" style="border-left: 4px solid #10b981;">
          <div class="kpi-label">Total Income</div>
          <div class="kpi-value" style="color: #10b981;">₹${totalIncome.toLocaleString('en-IN')}</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid #ef4444;">
          <div class="kpi-label">Total Expenses</div>
          <div class="kpi-value" style="color: #ef4444;">₹${totalExpense.toLocaleString('en-IN')}</div>
        </div>
        <div class="kpi-card" style="border-left: 4px solid ${netBalance >= 0 ? '#10b981' : '#ef4444'};">
          <div class="kpi-label">Net Balance</div>
          <div class="kpi-value" style="color: ${netBalance >= 0 ? '#10b981' : '#ef4444'};">₹${netBalance.toLocaleString('en-IN')}</div>
        </div>
      </div>

      <div class="section-title">1. Incomes Log</div>
      <table>
        <thead>
          <tr>
            <th style="width: 25%;">Source</th>
            <th style="width: 20%;">Amount</th>
            <th style="width: 20%;">Date</th>
            <th style="width: 15%;">Category</th>
            <th style="width: 20%;">Notes</th>
          </tr>
        </thead>
        <tbody>${incomesRows}</tbody>
      </table>

      <div class="section-title">2. Expenses Log</div>
      <table>
        <thead>
          <tr>
            <th style="width: 25%;">Description</th>
            <th style="width: 20%;">Amount</th>
            <th style="width: 20%;">Date</th>
            <th style="width: 15%;">Category</th>
            <th style="width: 20%;">Paid By</th>
          </tr>
        </thead>
        <tbody>${expensesRows}</tbody>
      </table>

      <div class="section-title">3. Group Balance &amp; Settlements</div>
      ${personalBoxHtml}
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px;">
        <div>
          <h4 style="margin: 0 0 10px 0; font-size: 13px; font-weight: 700; color: #0f172a;">Simplified Settlements</h4>
          <table style="margin-bottom: 0;">
            <thead>
              <tr>
                <th style="width: 35%;">Sender (Debtor)</th>
                <th style="width: 35%;">Receiver (Creditor)</th>
                <th style="width: 30%;">Amount</th>
              </tr>
            </thead>
            <tbody>${settlementsRowsHtml}</tbody>
          </table>
        </div>
        <div>
          <h4 style="margin: 0 0 10px 0; font-size: 13px; font-weight: 700; color: #0f172a;">Cooperative Member Standings</h4>
          <table style="margin-bottom: 0;">
            <thead>
              <tr>
                <th style="width: 35%;">Member Name</th>
                <th style="width: 35%;">Contact Email</th>
                <th style="width: 30%; text-align: right;">Net Balance</th>
              </tr>
            </thead>
            <tbody>${memberBalancesHtml}</tbody>
          </table>
        </div>
      </div>

      <div class="section-title">4. Tasks Board</div>
      <table>
        <thead>
          <tr>
            <th style="width: 25%;">Task Title</th>
            <th style="width: 30%;">Description</th>
            <th style="width: 15%;">Status</th>
            <th style="width: 15%;">Priority</th>
            <th style="width: 15%;">Assigned To</th>
          </tr>
        </thead>
        <tbody>${tasksRows}</tbody>
      </table>

      <div style="margin-top: 40px; text-align: center; font-size: 11px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 16px;">
        Organic-O-Eats Financial Audit Log &bull; Generated under authenticated session
      </div>
    </body>
    </html>
  `;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.onafterprint = cleanup;
        win.focus();
        win.print();
      }
    } catch {
      cleanup();
    }
    setTimeout(cleanup, 15000);
  };

  iframe.srcdoc = htmlContent;
}

/**
 * Triggers a standard browser file download for generated jsPDF instances.
 */
export function downloadPDFFile(doc: any, filename: string) {
  try {
    doc.setProperties({
      title: filename.replace('.pdf', '').replace(/_/g, ' '),
      subject: 'Organic-O-Eats Professional Report',
      author: 'Organic-O-Eats System',
      creator: 'Organic-O-Eats Engine',
      producer: 'jsPDF Library',
    });

    const pdfBlob = doc.output('blob');
    const safeBlob = new Blob([pdfBlob], { type: 'application/pdf' });
    const blobUrl = URL.createObjectURL(safeBlob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();

    setTimeout(() => {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
      URL.revokeObjectURL(blobUrl);
    }, 3000);
  } catch (error) {
    console.error('PDF download utility failure:', error);
    const dataUri = doc.output('datauristring');
    const fallbackLink = document.createElement('a');
    fallbackLink.href = dataUri;
    fallbackLink.download = filename;
    document.body.appendChild(fallbackLink);
    fallbackLink.click();
    if (fallbackLink.parentNode) {
      fallbackLink.parentNode.removeChild(fallbackLink);
    }
  }
}

export interface Settlement {
  from: string;
  to: string;
  amount: number;
}

export function calculateSettlements(
  members: any[],
  expenses: any[],
  incomes: any[] = [],
  _sharePrice: number = 10
) {
  void _sharePrice;
  if (members.length === 0) {
    return { balances: {} as Record<string, number>, settlements: [] as Settlement[] };
  }

  const balances: Record<string, number> = {};
  members.forEach((m) => {
    balances[m.id] = 0;
  });
  balances['bank'] = 0;

  // 1. Deposited cooperative income sits in Collective Bank and is credited equally to members
  const totalCoopIncome = incomes
    .filter((inc: any) => inc.submittedToBank !== false && inc.submittedToBank !== 'no')
    .reduce((sum, inc: any) => sum + (parseFloat(inc.amount) || 0), 0);

  let uniformExpenseTotal = 0;

  // 2. Process expenses (direct settlements, custom/share splits, or equal cooperative pool)
  expenses.forEach((expense: any) => {
    const amount = parseFloat(expense.amount) || 0;
    const isSettlement = (expense.category || '').toLowerCase() === 'settlement';
    const payer = expense.paidBy || 'bank';

    if (isSettlement) {
      if (balances[payer] !== undefined) {
        balances[payer] = (balances[payer] || 0) + amount;
      }
      expense.splits?.forEach((split: any) => {
        const targetId = split.memberId || 'bank';
        if (balances[targetId] !== undefined) {
          balances[targetId] = (balances[targetId] || 0) - (parseFloat(split.amount) || 0);
        }
      });
      return;
    }

    if (balances[payer] !== undefined) {
      balances[payer] = (balances[payer] || 0) + amount;
    }

    const validSplits = Array.isArray(expense.splits)
      ? expense.splits.filter(
          (s: any) => s?.memberId && balances[s.memberId] !== undefined && (parseFloat(s.amount) || 0) > 0
        )
      : [];
    const splitsSum = validSplits.reduce((sum: number, s: any) => sum + (parseFloat(s.amount) || 0), 0);

    if (validSplits.length > 0 && Math.abs(splitsSum - amount) < 1) {
      validSplits.forEach((split: any) => {
        balances[split.memberId] = (balances[split.memberId] || 0) - (parseFloat(split.amount) || 0);
      });
    } else {
      uniformExpenseTotal += amount;
    }
  });

  // 3. Apply equal distribution for cooperative incomes and unsplit expenses
  const n = members.length;
  const incomePerPerson = totalCoopIncome / n;
  const uniformExpensePerPerson = uniformExpenseTotal / n;

  members.forEach((m) => {
    balances[m.id] = (balances[m.id] || 0) + (incomePerPerson - uniformExpensePerPerson);
  });

  balances['bank'] = (balances['bank'] || 0) - totalCoopIncome;

  const debtors = Object.entries(balances)
    .filter(([, bal]) => bal < -0.01)
    .sort((a, b) => a[1] - b[1]);

  const creditors = Object.entries(balances)
    .filter(([, bal]) => bal > 0.01)
    .sort((a, b) => b[1] - a[1]);

  const settlements: Settlement[] = [];
  let dIdx = 0;
  let cIdx = 0;

  const tempDebtors = debtors.map((d) => ({ id: d[0], amount: Math.abs(d[1]) }));
  const tempCreditors = creditors.map((c) => ({ id: c[0], amount: c[1] }));

  while (dIdx < tempDebtors.length && cIdx < tempCreditors.length) {
    const debtor = tempDebtors[dIdx];
    const creditor = tempCreditors[cIdx];
    const amount = Math.min(debtor.amount, creditor.amount);

    if (amount > 0.01) {
      settlements.push({ from: debtor.id, to: creditor.id, amount });
    }

    debtor.amount -= amount;
    creditor.amount -= amount;

    if (debtor.amount < 0.01) dIdx++;
    if (creditor.amount < 0.01) cIdx++;
  }

  return { balances, settlements };
}
