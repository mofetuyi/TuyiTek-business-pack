const { todayStr } = require('./db');

function daysDiff(dateStr) {
  if (!dateStr) return null;
  const today = new Date(todayStr() + 'T00:00:00');
  const target = new Date(dateStr + 'T00:00:00');
  return Math.round((target - today) / 86400000);
}

function computeSummary(db, period = 'daily') {
  const today = todayStr();
  const daysWindow = period === 'weekly' ? 7 : 1;
  const startDateObj = new Date(today + 'T00:00:00');
  startDateObj.setDate(startDateObj.getDate() - (daysWindow - 1));
  const startDate = startDateObj.toISOString().slice(0, 10);

  const txInPeriod = (db.transactions || []).filter(
    (t) => t.date >= startDate && t.date <= today
  );

  const revenue = txInPeriod
    .filter((t) => t.type === 'income')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const expenses = txInPeriod
    .filter((t) => t.type === 'expense')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const netProfit = revenue - expenses;
  const profitMargin = revenue > 0 ? Math.round((netProfit / revenue) * 100) : 0;

  // Breakdown by category
  const expenseByCategory = {};
  const incomeByCategory = {};
  for (const t of txInPeriod) {
    const cat = t.category || 'General';
    if (t.type === 'expense') {
      expenseByCategory[cat] = (expenseByCategory[cat] || 0) + Number(t.amount || 0);
    } else {
      incomeByCategory[cat] = (incomeByCategory[cat] || 0) + Number(t.amount || 0);
    }
  }

  // Jobs metrics
  const jobs = db.jobs || [];
  const activeJobs = jobs.filter((j) => j.status !== 'completed');
  const dueTodayJobs = activeJobs.filter((j) => daysDiff(j.collectionDate) === 0);
  const dueSoonJobs = activeJobs.filter((j) => {
    const diff = daysDiff(j.collectionDate);
    return diff !== null && diff >= 0 && diff <= 3;
  });
  const overdueJobs = activeJobs.filter((j) => {
    const diff = daysDiff(j.collectionDate);
    return diff !== null && diff < 0;
  });
  const completedJobsInPeriod = jobs.filter((j) => {
    const createdDate = (j.createdAt || '').slice(0, 10);
    return j.status === 'completed' && createdDate >= startDate && createdDate <= today;
  });
  const newJobsInPeriod = jobs.filter((j) => {
    const createdDate = (j.createdAt || '').slice(0, 10);
    return createdDate >= startDate && createdDate <= today;
  });
  const unpaidJobsValue = activeJobs
    .filter((j) => !j.paidToLedger && Number(j.price || 0) > 0)
    .reduce((sum, j) => sum + Number(j.price || 0), 0);

  // Debts metrics
  const openDebts = (db.debts || []).filter((d) => d.status !== 'paid');
  const receivables = openDebts
    .filter((d) => d.type === 'receivable')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);
  const payables = openDebts
    .filter((d) => d.type === 'payable')
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);

  const sym = (db.settings && db.settings.currencySymbol) || '₦';
  const bizName = (db.settings && db.settings.businessName) || 'TuyiTek Business Pack';
  const label = period === 'weekly' ? 'Weekly' : 'Daily';
  const rangeText = period === 'weekly' ? `${startDate} to ${today}` : today;

  const lines = [
    `${bizName} — ${label} Business Summary (${rangeText})`,
    `• Revenue: ${sym}${revenue.toLocaleString()}`,
    `• Expenses: ${sym}${expenses.toLocaleString()}`,
    `• Net Profit: ${sym}${netProfit.toLocaleString()} (${profitMargin}% margin)`,
    `• Transactions: ${txInPeriod.length}`,
    `• New Jobs Booked: ${newJobsInPeriod.length} | Active Jobs: ${activeJobs.length}`,
    `• Due Today: ${dueTodayJobs.length} | Due Soon (≤3d): ${dueSoonJobs.length} | Overdue: ${overdueJobs.length}`,
    `• Unpaid Active Jobs Value: ${sym}${unpaidJobsValue.toLocaleString()}`,
    `• Open Debts — Owed to you: ${sym}${receivables.toLocaleString()} | You owe: ${sym}${payables.toLocaleString()}`
  ];

  return {
    period,
    startDate,
    endDate: today,
    currencySymbol: sym,
    businessName: bizName,
    financials: {
      revenue,
      expenses,
      netProfit,
      profitMargin,
      transactionCount: txInPeriod.length,
      incomeByCategory,
      expenseByCategory
    },
    jobs: {
      total: jobs.length,
      active: activeJobs.length,
      newInPeriod: newJobsInPeriod.length,
      completedInPeriod: completedJobsInPeriod.length,
      dueToday: dueTodayJobs.length,
      dueSoon: dueSoonJobs.length,
      overdue: overdueJobs.length,
      unpaidJobsValue
    },
    debts: {
      openCount: openDebts.length,
      receivables,
      payables
    },
    narrativeText: lines.join('\n')
  };
}

module.exports = { computeSummary };
