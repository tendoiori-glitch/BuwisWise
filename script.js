let currentUser = null;
let selectedMonth = 0;
let selectedDay = 1;
let savingsChart = null;
let accountingTrendChart = null;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const defaultConfig = {
  app_title: 'BuwisWise',
  welcome_message: 'From petsa depeligro to my Ipon hero 🇵🇭'
};

const DEFAULT_COMPUTATIONS = {
  paidDays: 26,
  taxExemption: 250000,
  taxRates: [20, 25, 30, 32, 35],
  sssRate: 5,
  sssMin: 5000,
  sssMax: 35000,
  pagibigRate: 2,
  pagibigCap: 10000,
  pagibigMin: 0,
  philhealthRate: 2.5,
  philhealthMin: 10000,
  philhealthMax: 100000,
  vatRate: 12
};

const Money = {
  format(amount) {
    return `₱${Number(amount || 0).toFixed(2)}`;
  }
};

function uid() {
  return 'id_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function hashPassword(password) {
  let hash = 0;
  for (let i = 0; i < password.length; i++) {
    hash = ((hash << 5) - hash) + password.charCodeAt(i);
    hash |= 0;
  }
  return 'h_' + Math.abs(hash).toString(36);
}

function getRootStore() {
  try { return JSON.parse(localStorage.getItem('buwiswise_users')) || {}; } catch { return {}; }
}

function saveRootStore(store) {
  localStorage.setItem('buwiswise_users', JSON.stringify(store));
}

function userKey(username) {
  return `buwiswise_data_${username}`;
}

function getEmptyStore() {
  return {
    user: null,
    entries: [],
    attendance: [],
    settings: { budget: 0, ...DEFAULT_COMPUTATIONS },
    accounting: { invoices: [], sales: [], purchases: [], expenses: [], loans: [], journal: [] }
  };
}

function getUserStore(username) {
  try {
    const raw = localStorage.getItem(userKey(username));
    const store = raw ? JSON.parse(raw) : null;
    const base = getEmptyStore();
    return {
      ...base,
      ...(store || {}),
      accounting: { ...base.accounting, ...((store && store.accounting) || {}) },
      settings: { ...base.settings, ...((store && store.settings) || {}) },
      attendance: Array.isArray(store?.attendance) ? store.attendance : []
    };
  } catch {
    return getEmptyStore();
  }
}

function saveUserStore(username, store) {
  localStorage.setItem(userKey(username), JSON.stringify(store));
}

function getPhilippinesDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric'
  }).formatToParts(date);

  const result = {};
  parts.forEach(p => {
    if (p.type !== 'literal') result[p.type] = parseInt(p.value, 10);
  });
  return result;
}

function getPhilippinesToday() {
  const d = getPhilippinesDateParts();
  return { year: d.year, monthIndex: d.month - 1, day: d.day };
}

function getComputationSettings() {
  return { ...DEFAULT_COMPUTATIONS, ...(syncAllData()?.settings || {}) };
}

function computePhilippineTax(annualTaxableIncome, settings = DEFAULT_COMPUTATIONS) {
  const thresholds = [400000, 800000, 2000000, 8000000];
  const rates = (settings.taxRates || DEFAULT_COMPUTATIONS.taxRates).map(rate => Number(rate) / 100);
  let lower = Number(settings.taxExemption);
  let tax = 0;
  for (let i = 0; i < thresholds.length; i++) {
    const taxableInBand = Math.max(0, Math.min(annualTaxableIncome, thresholds[i]) - lower);
    tax += taxableInBand * rates[i];
    lower = thresholds[i];
    if (annualTaxableIncome <= thresholds[i]) return tax;
  }
  return tax + Math.max(0, annualTaxableIncome - lower) * rates[4];
}

function computeSSSContribution(monthlyIncome, settings = DEFAULT_COMPUTATIONS) {
  const msc = Math.min(Math.max(monthlyIncome, Number(settings.sssMin)), Number(settings.sssMax));
  return msc * Number(settings.sssRate) / 100;
}

function computePagibigContribution(monthlyIncome, settings = DEFAULT_COMPUTATIONS) {
  const incomeBase = Math.min(Math.max(0, monthlyIncome), Number(settings.pagibigCap));
  const rate = monthlyIncome <= 1500 ? 1 : Number(settings.pagibigRate);
  return Math.max(incomeBase * rate / 100, Number(settings.pagibigMin));
}

function computePhilHealthContribution(monthlyIncome, settings = DEFAULT_COMPUTATIONS) {
  const incomeBase = Math.min(Math.max(monthlyIncome, Number(settings.philhealthMin)), Number(settings.philhealthMax));
  return incomeBase * Number(settings.philhealthRate) / 100;
}

function computePayrollDeductions(dailyIncome, settings = getComputationSettings()) {
  const grossIncome = Math.max(0, Number(dailyIncome) || 0);
  if (grossIncome === 0) return { tax: 0, sss: 0, pagibig: 0, philhealth: 0, totalDeductions: 0, net: 0 };
  // Keep a fixed internal basis for daily contribution estimates; this is no longer a user setting.
  const monthlyIncome = grossIncome * DEFAULT_COMPUTATIONS.paidDays;
  const sss = computeSSSContribution(monthlyIncome, settings) / DEFAULT_COMPUTATIONS.paidDays;
  const pagibig = computePagibigContribution(monthlyIncome, settings) / DEFAULT_COMPUTATIONS.paidDays;
  const philhealth = computePhilHealthContribution(monthlyIncome, settings) / DEFAULT_COMPUTATIONS.paidDays;
  const totalDeductions = sss + pagibig + philhealth;
  return { tax: 0, sss, pagibig, philhealth, totalDeductions, net: Math.max(0, grossIncome - totalDeductions) };
}

function getEntryContributionShare(entry, entries = syncAllData()?.entries || [], settings = getComputationSettings()) {
  const year = Number(entry.year) || getPhilippinesToday().year;
  const month = Number(entry.month);
  const employee = String(entry.employee || '').trim().toLocaleLowerCase();
  const monthlyEntries = entries.filter(item =>
    (Number(item.year) || year) === year && Number(item.month) === month &&
    String(item.employee || '').trim().toLocaleLowerCase() === employee
  );
  const monthlyGross = monthlyEntries.reduce((sum, item) => sum + Math.max(0, Number(item.income) || 0), 0);
  const entryGross = Math.max(0, Number(entry.income) || 0);
  if (!monthlyGross || !entryGross) return { sss: 0, pagibig: 0, philhealth: 0 };

  const share = entryGross / monthlyGross;
  return {
    sss: computeSSSContribution(monthlyGross, settings) * share,
    pagibig: computePagibigContribution(monthlyGross, settings) * share,
    philhealth: computePhilHealthContribution(monthlyGross, settings) * share
  };
}

function getEntryTax(entry, entries = syncAllData()?.entries || []) {
  const year = Number(entry.year) || getPhilippinesToday().year;
  const employee = String(entry.employee || '').trim().toLocaleLowerCase();
  const annualEntries = entries.filter(item =>
    (Number(item.year) || year) === year && String(item.employee || '').trim().toLocaleLowerCase() === employee
  ).sort((a, b) =>
    (Number(a.month) || 0) - (Number(b.month) || 0) ||
    (Number(a.day) || 0) - (Number(b.day) || 0) ||
    String(a.createdAt || a.id || '').localeCompare(String(b.createdAt || b.id || ''))
  );
  const entryIndex = annualEntries.findIndex(item => item.id && item.id === entry.id);
  const settings = getComputationSettings();
  const taxableIncome = item => {
    const gross = Math.max(0, Number(item.income) || 0);
    const contributions = getEntryContributionShare(item, entries, settings);
    return Math.max(0, gross - contributions.sss - contributions.pagibig - contributions.philhealth);
  };
  const taxableIncomeBeforeEntry = annualEntries
    .slice(0, entryIndex < 0 ? annualEntries.length : entryIndex)
    .reduce((sum, item) => sum + taxableIncome(item), 0);
  const taxableIncomeForEntry = taxableIncome(entry);
  if (!taxableIncomeForEntry) return 0;
  return computePhilippineTax(taxableIncomeBeforeEntry + taxableIncomeForEntry, settings) -
    computePhilippineTax(taxableIncomeBeforeEntry, settings);
}

function getEntryDeductions(entry, entries = syncAllData()?.entries || []) {
  const contributions = getEntryContributionShare(entry, entries);
  const tax = getEntryTax(entry, entries);
  const sss = Number(contributions.sss) || 0;
  const pagibig = Number(contributions.pagibig) || 0;
  const philhealth = Number(contributions.philhealth) || 0;
  const totalDeductions = tax + sss + pagibig + philhealth;
  return { tax, sss, pagibig, philhealth, totalDeductions, net: Math.max(0, Number(entry.income || 0) - totalDeductions) };
}

function getVatDetails(unitPrice, quantity, vatType, settings = getComputationSettings()) {
  const subtotal = Number(unitPrice || 0) * Number(quantity || 0);
  const isVat = vatType === 'vat';
  const vatAmount = isVat ? subtotal * Number(settings.vatRate) / 100 : 0;
  const total = subtotal + vatAmount;
  return { subtotal, vatAmount, total, vatType: isVat ? 'VAT' : 'Non-VAT' };
}

function initApp() {
  if (window.elementSdk) {
    window.elementSdk.init({
      defaultConfig,
      onConfigChange: (config) => {
        const appTitle = document.getElementById('app-title');
        const welcomeMsg = document.getElementById('welcome-msg');
        if (appTitle) appTitle.textContent = config.app_title || defaultConfig.app_title;
        if (welcomeMsg) welcomeMsg.textContent = config.welcome_message || defaultConfig.welcome_message;
      },
      mapToCapabilities: () => ({ recolorables: [], borderables: [], fontEditable: undefined, fontSizeable: undefined }),
      mapToEditPanelValues: (config) => new Map([
        ['app_title', config.app_title || defaultConfig.app_title],
        ['welcome_message', config.welcome_message || defaultConfig.welcome_message]
      ])
    });
  }

  const today = getPhilippinesToday();
  selectedMonth = today.monthIndex;
  selectedDay = today.day;

  bindEvents();
  initMonthSelector();
  initDaySelector();
  loadSavedSession();
  showLoginForm();
}

function bindEvents() {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const entryForm = document.getElementById('entry-form');
  const attendanceForm = document.getElementById('attendance-form');
  const settingsForm = document.getElementById('settings-form');
  const invoiceForm = document.getElementById('invoice-form');
  const salesForm = document.getElementById('sales-form');
  const purchaseForm = document.getElementById('purchase-form');
  const expenseForm = document.getElementById('expense-form');
  const loanForm = document.getElementById('loan-form');

  if (loginForm) loginForm.addEventListener('submit', handleLogin);
  if (registerForm) registerForm.addEventListener('submit', handleRegister);
  if (entryForm) entryForm.addEventListener('submit', handleAddEntry);
  if (attendanceForm) attendanceForm.addEventListener('submit', handleAddAttendance);
  if (settingsForm) settingsForm.addEventListener('submit', handleSaveSettings);
  const incomeInput = document.getElementById('entry-income');
  if (incomeInput) incomeInput.addEventListener('input', renderPayrollDeductionPreview);
  const monthlyEntrySearch = document.getElementById('monthly-entry-search');
  if (monthlyEntrySearch) monthlyEntrySearch.addEventListener('input', () => {
    renderMonthlyEntries();
    renderCategoryBreakdown();
  });

  if (invoiceForm) invoiceForm.addEventListener('submit', (e) => handleAccountingSubmit(e, 'invoices', 'invoice'));
  if (salesForm) salesForm.addEventListener('submit', (e) => handleAccountingSubmit(e, 'sales', 'sale'));
  if (purchaseForm) purchaseForm.addEventListener('submit', (e) => handleAccountingSubmit(e, 'purchases', 'purchase'));
  if (expenseForm) expenseForm.addEventListener('submit', (e) => handleAccountingSubmit(e, 'expenses', 'expense'));
  if (loanForm) loanForm.addEventListener('submit', (e) => handleAccountingSubmit(e, 'loans', 'loan'));
}

function loadSavedSession() {
  const session = localStorage.getItem('buwiswise_current_user');
  if (session) {
    currentUser = session;
    showDashboard();
  }
}

function saveSession(username) {
  localStorage.setItem('buwiswise_current_user', username);
}

function clearSession() {
  localStorage.removeItem('buwiswise_current_user');
}

function setVisible(id, visible) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('hidden', !visible);
}

function showLoginForm() {
  setVisible('login-form', true);
  setVisible('register-form', false);
  const loginTab = document.getElementById('login-tab');
  const registerTab = document.getElementById('register-tab');
  if (loginTab) loginTab.classList.add('tab-active');
  if (registerTab) registerTab.classList.remove('tab-active');
  clearErrors();
}

function showRegisterForm() {
  setVisible('login-form', false);
  setVisible('register-form', true);
  const loginTab = document.getElementById('login-tab');
  const registerTab = document.getElementById('register-tab');
  if (loginTab) loginTab.classList.remove('tab-active');
  if (registerTab) registerTab.classList.add('tab-active');
  clearErrors();
}

function clearErrors() {
  const loginError = document.getElementById('login-error');
  const registerError = document.getElementById('register-error');
  if (loginError) loginError.classList.add('hidden');
  if (registerError) registerError.classList.add('hidden');
}

function showError(id, msg) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = msg;
    el.classList.remove('hidden');
  }
}

function handleRegister(e) {
  e.preventDefault();
  clearErrors();

  const username = document.getElementById('reg-username')?.value.trim();
  const password = document.getElementById('reg-password')?.value || '';
  const confirm = document.getElementById('reg-confirm')?.value || '';

  if (!username || username.length < 3) return showError('register-error', 'Username must be at least 3 characters.');
  if (password.length < 4) return showError('register-error', 'Password must be at least 4 characters.');
  if (password !== confirm) return showError('register-error', 'Passwords do not match.');

  const users = getRootStore();
  if (users[username]) return showError('register-error', 'Username already exists.');

  users[username] = { password: hashPassword(password), createdAt: new Date().toISOString() };
  saveRootStore(users);

  currentUser = username;
  saveSession(username);

  if (!localStorage.getItem(userKey(username))) {
    saveUserStore(username, { user: { username }, ...getEmptyStore() });
  }

  showDashboard();
}

function handleLogin(e) {
  e.preventDefault();
  clearErrors();

  const username = document.getElementById('login-username')?.value.trim();
  const password = document.getElementById('login-password')?.value || '';
  const users = getRootStore();

  if (!username || !password) return showError('login-error', 'Please enter username and password.');
  if (!users[username]) return showError('login-error', 'Account not found.');
  if (users[username].password !== hashPassword(password)) return showError('login-error', 'Invalid username or password.');

  currentUser = username;
  saveSession(username);

  if (!localStorage.getItem(userKey(username))) {
    saveUserStore(username, { user: { username }, ...getEmptyStore() });
  }

  showDashboard();
}

function handleLogout() {
  currentUser = null;
  clearSession();
  setVisible('dashboard-screen', false);
  setVisible('login-screen', true);
  showLoginForm();
}

function showDashboard() {
  setVisible('login-screen', false);
  setVisible('dashboard-screen', true);

  const display = document.getElementById('user-display');
  if (display) display.textContent = currentUser || '';

  showView('payroll');
  renderCurrentView();
}

function showView(view) {
  const views = ['payroll', 'accounting', 'settings'];
  views.forEach(v => {
    setVisible(`view-${v}`, v === view);
    const tab = document.getElementById(`tab-${v}`);
    if (tab) {
      tab.classList.toggle('tab-active', v === view);
      tab.classList.toggle('text-gray-600', v !== view);
      tab.classList.toggle('hover:bg-gray-100', v !== view);
    }
  });
  renderCurrentView();
}

function initMonthSelector() {
  const container = document.getElementById('month-selector');
  if (!container) return;
  container.innerHTML = MONTHS.map((m, i) =>
    `<button type="button" class="month-btn px-3 py-2 rounded-lg text-sm ${i === selectedMonth ? 'active' : 'bg-gray-100'}" onclick="selectMonth(${i})">${m.slice(0, 3)}</button>`
  ).join('');
}

function selectMonth(monthIndex) {
  selectedMonth = monthIndex;
  selectedDay = Math.min(selectedDay, DAYS_IN_MONTH[selectedMonth]);
  updateSelectedMonthLabel();
  renderCurrentView();
}

function selectDay(day) {
  selectedDay = day;
  renderPayrollCalendar();
}

function renderPayrollCalendar() {
  const calendar = document.getElementById('payroll-calendar');
  if (!calendar) return;

  const year = getPhilippinesToday().year;
  const daysInMonth = new Date(year, selectedMonth + 1, 0).getDate();
  const firstWeekday = new Date(year, selectedMonth, 1).getDay();
  const entries = (syncAllData()?.entries || []).filter(entry => entry.month === selectedMonth);
  const attendance = (syncAllData()?.attendance || []).filter(record => record.month === selectedMonth);
  const cells = Array(firstWeekday).fill('<span aria-hidden="true"></span>');

  for (let day = 1; day <= daysInMonth; day++) {
    const entryCount = entries.filter(entry => Number(entry.day) === day).length;
    const attendanceCount = attendance.filter(record => Number(record.day) === day).length;
    const count = entryCount + attendanceCount;
    cells.push(`<button type="button" onclick="selectDay(${day})" aria-label="${MONTHS[selectedMonth]} ${day}${count ? `, ${count} records` : ''}" aria-pressed="${selectedDay === day}" class="calendar-day min-h-12 rounded-lg border p-1 text-sm ${selectedDay === day ? 'active border-green-500' : 'border-gray-100 bg-white'}">
      <span class="block font-semibold">${day}</span>
      <span class="block min-h-4 text-[10px] ${count ? (selectedDay === day ? 'text-white' : 'text-green-700') : 'text-transparent'}">${count ? `${count} record${count === 1 ? '' : 's'}` : '—'}</span>
    </button>`);
  }
  calendar.innerHTML = cells.join('');
}

function initDaySelector() {
  const el = document.getElementById('entry-day');
  if (!el) return;
  el.innerHTML = Array.from({ length: DAYS_IN_MONTH[selectedMonth] }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  el.value = String(selectedDay);
}

function updateSelectedMonthLabel() {
  const label = document.getElementById('selected-month-label');
  const currentName = document.getElementById('current-month-name');
  const attendanceLabel = document.getElementById('attendance-month-label');
  if (label) label.textContent = MONTHS[selectedMonth];
  if (currentName) currentName.textContent = MONTHS[selectedMonth];
  if (attendanceLabel) attendanceLabel.textContent = MONTHS[selectedMonth];
  initDaySelector();
  initAttendanceDaySelector();
}

function initAttendanceDaySelector() {
  const el = document.getElementById('attendance-day');
  if (!el) return;
  el.innerHTML = Array.from({ length: DAYS_IN_MONTH[selectedMonth] }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  el.value = String(Math.min(selectedDay, DAYS_IN_MONTH[selectedMonth]));
}

function syncAllData() {
  if (!currentUser) return null;
  return getUserStore(currentUser);
}

function getMonthlyTotals(month) {
  const store = syncAllData();
  const entries = store ? store.entries : [];
  const monthEntries = entries.filter(e => e.month === month);
  const income = monthEntries.reduce((s, e) => s + (e.income || 0), 0);
  const expense = monthEntries.reduce((s, e) => s + (e.expense || 0), 0);
  const savings = income - expense;
  const settings = getComputationSettings();
  const allEntries = store ? store.entries : [];
  const deductionTotals = monthEntries.reduce((totals, entry) => {
    const deductions = getEntryDeductions(entry, allEntries);
    ['tax', 'sss', 'pagibig', 'philhealth'].forEach(key => { totals[key] += deductions[key]; });
    return totals;
  }, { tax: 0, sss: 0, pagibig: 0, philhealth: 0 });
  const { tax, sss, pagibig, philhealth } = deductionTotals;
  const net = Math.max(0, savings - tax - sss - pagibig - philhealth);
  return { income, expense, savings, tax, sss, pagibig, philhealth, net, monthEntries };
}

function renderDashboardStats() {
  const totals = getMonthlyTotals(selectedMonth);
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = Money.format(value); };

  set('stat-income', totals.income);
  set('stat-expense', totals.expense);
  set('stat-savings', totals.savings);
  set('stat-net', totals.net);
  set('stat-tax', totals.tax);
  set('stat-sss', totals.sss);
  set('stat-pagibig', totals.pagibig);
  set('stat-philhealth', totals.philhealth);
  set('current-month-income', totals.income);
  set('current-month-expense', totals.expense);
  set('current-month-net', totals.net);

  const entryDays = new Set(totals.monthEntries.map(entry => entry.day).filter(Boolean));
  const avg = entryDays.size ? totals.income / entryDays.size : 0;
  const avgEl = document.getElementById('current-month-daily-avg');
  if (avgEl) avgEl.textContent = Money.format(avg);

  const store = syncAllData();
  const budget = store?.settings?.budget || 0;
  const budgetEl = document.getElementById('stat-budget');
  if (budgetEl) budgetEl.textContent = budget > 0 ? Money.format(budget) : 'Not set';
  renderPayrollDeductionPreview();
}

function renderCurrentMonthOverview() {
  updateSelectedMonthLabel();
  renderDashboardStats();
  renderPayrollCalendar();
  renderCategoryBreakdown();
}

function renderCategoryBreakdown() {
  const container = document.getElementById('category-breakdown');
  if (!container) return;

  const store = syncAllData();
  const entries = (store?.entries || []).filter(entry => entry.month === selectedMonth);
  const attendance = (store?.attendance || []).filter(record => record.month === selectedMonth);
  const search = (document.getElementById('monthly-entry-search')?.value || '').trim().toLocaleLowerCase();
  const statuses = ['Present', 'Late', 'Absent', 'Leave', 'Half Day'];
  const colors = {
    Present: 'text-green-600',
    Late: 'text-amber-600',
    Absent: 'text-red-600',
    Leave: 'text-blue-600',
    'Half Day': 'text-purple-600'
  };

  const employeeGroups = new Map();
  [...entries, ...attendance].forEach(record => {
    const name = String(record.employee || '').trim();
    if (!name) return;

    const key = name.toLocaleLowerCase();
    if (!employeeGroups.has(key)) {
      employeeGroups.set(key, { name, entries: [], attendance: [] });
    }

    const group = employeeGroups.get(key);
    if (entries.includes(record)) group.entries.push(record);
    else group.attendance.push(record);
  });

  const allEmployees = [...employeeGroups.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
  const employeeRecords = allEmployees.filter(group =>
    !search || group.name.toLocaleLowerCase().includes(search)
  );
  const entryIncome = entries.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
  const employeeCards = employeeRecords.length
    ? employeeRecords.map(group => {
      const employeeIncome = group.entries.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
      const employeeDeductions = group.entries.reduce((totals, entry) => {
        const deductions = getEntryDeductions(entry, store?.entries || []);
        ['tax', 'sss', 'pagibig', 'philhealth'].forEach(key => {
          totals[key] += Number(deductions[key] || 0);
        });
        return totals;
      }, { tax: 0, sss: 0, pagibig: 0, philhealth: 0 });
      const totalDeductions = Object.values(employeeDeductions).reduce((sum, amount) => sum + amount, 0);
      const takeHome = Math.max(0, employeeIncome - totalDeductions);
      const statusCards = statuses.map(status => {
        const entryCount = group.entries.filter(entry => entry.status === status).length;
        const trackerCount = group.attendance.filter(record => record.status === status).length;
        return `<span class="${colors[status]}">${status} <strong>${entryCount + trackerCount}</strong></span>`;
      }).join('');

      const encodedEmployee = encodeURIComponent(group.name).replace(/'/g, '%27');
      return `<div class="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
        <div class="flex items-start justify-between gap-3 mb-3">
          <div class="min-w-0">
            <p class="font-semibold text-gray-800 truncate">${group.name}</p>
            <p class="text-xs text-gray-500">${group.entries.length} payroll ${group.entries.length === 1 ? 'entry' : 'entries'} · ${group.attendance.length} attendance ${group.attendance.length === 1 ? 'record' : 'records'}</p>
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <div class="text-right">
            <p class="text-xs text-gray-500">Gross income</p>
            <p class="font-bold text-green-600">${Money.format(employeeIncome)}</p>
            </div>
            <button type="button" onclick="deleteEmployee(decodeURIComponent('${encodedEmployee}'))" class="text-red-600 hover:text-red-800 text-xs font-semibold" aria-label="Delete all records for ${group.name}">Delete employee</button>
          </div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3">
          <div class="rounded-lg bg-orange-50 border border-orange-100 p-2">
            <p class="text-xs text-gray-600">Income tax</p>
            <p class="font-bold text-orange-700">${Money.format(employeeDeductions.tax)}</p>
          </div>
          <div class="rounded-lg bg-indigo-50 border border-indigo-100 p-2">
            <p class="text-xs text-gray-600">SSS</p>
            <p class="font-bold text-indigo-700">${Money.format(employeeDeductions.sss)}</p>
          </div>
          <div class="rounded-lg bg-purple-50 border border-purple-100 p-2">
            <p class="text-xs text-gray-600">Pag-IBIG</p>
            <p class="font-bold text-purple-700">${Money.format(employeeDeductions.pagibig)}</p>
          </div>
          <div class="rounded-lg bg-cyan-50 border border-cyan-100 p-2">
            <p class="text-xs text-gray-600">PhilHealth</p>
            <p class="font-bold text-cyan-700">${Money.format(employeeDeductions.philhealth)}</p>
          </div>
          <div class="rounded-lg bg-red-50 border border-red-100 p-2">
            <p class="text-xs text-gray-600">Total deductions</p>
            <p class="font-bold text-red-700">${Money.format(totalDeductions)}</p>
          </div>
          <div class="rounded-lg bg-blue-50 border border-blue-100 p-2">
            <p class="text-xs text-gray-600">Take-home pay</p>
            <p class="font-bold text-blue-700">${Money.format(takeHome)}</p>
          </div>
        </div>
        <div class="mt-3 border-t pt-2">
          <p class="text-xs font-medium text-gray-500 mb-1">Attendance & status</p>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs">${statusCards}</div>
        </div>
      </div>`;
    }).join('')
    : `<p class="sm:col-span-2 xl:col-span-3 text-sm text-gray-500 text-center py-4">${allEmployees.length ? 'No employees match your search.' : 'No employee records yet for this month.'}</p>`;

  container.innerHTML = `
    <div class="sm:col-span-2 xl:col-span-3 grid grid-cols-2 gap-2">
      <div class="bg-white rounded-lg p-3">
        <p class="text-xs text-gray-500">Employees${search ? ' matching search' : ''}</p>
        <p class="font-bold text-gray-800">${employeeRecords.length}</p>
      </div>
      <div class="bg-white rounded-lg p-3">
        <p class="text-xs text-gray-500">Monthly entry income</p>
        <p class="font-bold text-green-600">${Money.format(entryIncome)}</p>
      </div>
    </div>
    ${employeeCards}
  `;
}

function deleteEmployee(employeeName) {
  if (!currentUser || !employeeName) return;
  const confirmed = window.confirm(`Delete all payroll and attendance records for ${employeeName}? This cannot be undone.`);
  if (!confirmed) return;

  const normalizedName = employeeName.trim().toLocaleLowerCase();
  const store = getUserStore(currentUser);
  store.entries = (store.entries || []).filter(entry =>
    String(entry.employee || '').trim().toLocaleLowerCase() !== normalizedName
  );
  store.attendance = (store.attendance || []).filter(record =>
    String(record.employee || '').trim().toLocaleLowerCase() !== normalizedName
  );
  saveUserStore(currentUser, store);
  renderCurrentView();
}

function handleAddAttendance(e) {
  e.preventDefault();
  if (!currentUser) return;

  const employee = document.getElementById('attendance-employee')?.value.trim() || '';
  const day = parseInt(document.getElementById('attendance-day')?.value || selectedDay, 10);
  const status = document.getElementById('attendance-status')?.value || 'Present';
  const note = document.getElementById('attendance-note')?.value.trim() || '';
  if (!employee) return;

  const store = getUserStore(currentUser);
  store.attendance.push({ id: uid(), month: selectedMonth, day, employee, status, note });
  saveUserStore(currentUser, store);
  e.target.reset();
  initAttendanceDaySelector();
  renderCurrentView();
}

function deleteAttendance(id) {
  if (!currentUser) return;
  const store = getUserStore(currentUser);
  store.attendance = (store.attendance || []).filter(record => record.id !== id);
  saveUserStore(currentUser, store);
  renderAttendance();
}

function renderAttendance() {
  const list = document.getElementById('attendance-list');
  const summary = document.getElementById('attendance-summary');
  if (!list || !summary) return;

  const records = (syncAllData()?.attendance || [])
    .filter(record => record.month === selectedMonth)
    .sort((a, b) => (a.day || 0) - (b.day || 0) || a.employee.localeCompare(b.employee));
  const statuses = ['Present', 'Late', 'Absent', 'Leave', 'Half Day'];
  const colors = { Present: 'text-green-600', Late: 'text-amber-600', Absent: 'text-red-600', Leave: 'text-blue-600', 'Half Day': 'text-purple-600' };

  summary.innerHTML = statuses.map(status => {
    const count = records.filter(record => record.status === status).length;
    return `<div class="bg-gray-50 rounded-lg p-2 text-center"><p class="text-xs text-gray-500">${status}</p><p class="font-bold ${colors[status]}">${count}</p></div>`;
  }).join('');

  list.innerHTML = records.length ? records.map(record => `
    <tr class="border-b">
      <td class="px-4 py-2 font-medium">${record.employee}</td>
      <td class="px-4 py-2">${MONTHS[record.month]} ${record.day}</td>
      <td class="px-4 py-2 font-semibold ${colors[record.status] || 'text-gray-700'}">${record.status}</td>
      <td class="px-4 py-2">${record.note || '-'}</td>
      <td class="px-4 py-2 text-right"><button type="button" onclick="deleteAttendance('${record.id}')" class="text-red-500 text-xs font-medium">Delete</button></td>
    </tr>
  `).join('') : '<tr><td colspan="5" class="px-4 py-6 text-center text-gray-500">No attendance records yet</td></tr>';
}

function renderPayrollDeductionPreview() {
  const container = document.getElementById('payroll-deduction-preview');
  if (!container) return;
  const income = parseFloat(document.getElementById('entry-income')?.value || 0) || 0;
  const deductions = computePayrollDeductions(income);
  const annualWorkdays = DEFAULT_COMPUTATIONS.paidDays * 12;
  const estimatedAnnualIncome = income * annualWorkdays;
  const estimatedAnnualContributions = deductions.totalDeductions * annualWorkdays;
  const estimatedAnnualTaxableIncome = Math.max(0, estimatedAnnualIncome - estimatedAnnualContributions);
  const annualTaxEstimate = computePhilippineTax(estimatedAnnualTaxableIncome, getComputationSettings());
  const estimatedTaxWithholding = annualTaxEstimate / annualWorkdays;
  const totalDeductions = deductions.totalDeductions + estimatedTaxWithholding;
  const estimatedTakeHome = Math.max(0, income - totalDeductions);
  const rows = [
    ['Estimated annual income tax', annualTaxEstimate],
    ['Estimated tax withholding / workday', estimatedTaxWithholding],
    ['SSS', deductions.sss],
    ['Pag-IBIG', deductions.pagibig],
    ['PhilHealth', deductions.philhealth],
    ['Total estimated deductions', totalDeductions],
    ['Estimated take-home', estimatedTakeHome]
  ];
  container.innerHTML = rows.map(([label, amount]) => `<div class="bg-gray-50 rounded-lg p-2"><p class="text-xs text-gray-500">${label}</p><p class="text-sm font-semibold text-gray-800">${Money.format(amount)}</p></div>`).join('');
}

function handleAddEntry(e) {
  e.preventDefault();
  if (!currentUser) return;

  const employee = document.getElementById('entry-employee')?.value.trim() || '';
  const day = parseInt(document.getElementById('entry-day')?.value || selectedDay, 10);
  const status = document.getElementById('entry-status')?.value || 'Present';
  const income = parseFloat(document.getElementById('entry-income')?.value || 0);
  const note = document.getElementById('entry-note')?.value.trim() || '';
  if (!employee) return;

  const grossIncome = isNaN(income) ? 0 : income;
  const deductions = computePayrollDeductions(grossIncome);
  const store = getUserStore(currentUser);
  store.entries.push({
    id: uid(),
    year: getPhilippinesToday().year,
    month: selectedMonth,
    day,
    employee,
    status,
    income: grossIncome,
    deductions,
    expense: 0,
    category: '',
    note,
    createdAt: new Date().toISOString()
  });

  saveUserStore(currentUser, store);
  e.target.reset();
  initDaySelector();
  renderPayrollDeductionPreview();
  renderCurrentView();
}

function renderMonthlyEntries() {
  const container = document.getElementById('monthly-entries-list');
  if (!container) return;

  const store = syncAllData();
  const monthEntries = (store?.entries || []).filter(entry => entry.month === selectedMonth);
  const search = (document.getElementById('monthly-entry-search')?.value || '').trim().toLocaleLowerCase();
  const entries = monthEntries.filter(entry =>
    !search || `${entry.employee || ''} ${entry.note || ''}`.toLocaleLowerCase().includes(search)
  );
  const summary = document.getElementById('monthly-entry-summary');
  if (summary) {
    const gross = entries.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
    const deductions = entries.reduce((sum, entry) => sum + getEntryDeductions(entry, store?.entries || []).totalDeductions, 0);
    const takeHome = entries.reduce((sum, entry) => sum + getEntryDeductions(entry, store?.entries || []).net, 0);
    const employees = new Set(entries.map(entry => String(entry.employee || '').trim().toLocaleLowerCase()).filter(Boolean)).size;
    summary.innerHTML = [
      ['Records', entries.length, 'text-gray-800'],
      ['Employees', employees, 'text-blue-600'],
      ['Gross income', Money.format(gross), 'text-green-600'],
      ['Deductions', Money.format(deductions), 'text-red-600']
    ].map(([label, value, color]) => `<div class="bg-gray-50 rounded-lg p-3"><p class="text-xs text-gray-500">${label}</p><p class="font-bold ${color}">${value}</p></div>`).join('');
  }

  const grouped = new Map();
  entries.forEach(entry => {
    const employee = String(entry.employee || 'Unnamed employee');
    if (!grouped.has(employee)) grouped.set(employee, []);
    grouped.get(employee).push(entry);
  });
  const employeeGroups = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

  container.innerHTML = entries.length
    ? employeeGroups.map(([employee, records]) => {
      records.sort((a, b) => (a.day || 0) - (b.day || 0));
      const gross = records.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
      const deductions = records.reduce((sum, entry) => sum + getEntryDeductions(entry, store?.entries || []).totalDeductions, 0);
      const takeHome = records.reduce((sum, entry) => sum + getEntryDeductions(entry, store?.entries || []).net, 0);
      return `
        <tr class="bg-green-50 border-b-2 border-green-100">
          <td colspan="8" class="px-4 py-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-bold text-gray-800">${employee}</span>
              <span class="text-xs text-gray-600">${records.length} ${records.length === 1 ? 'entry' : 'entries'} · Gross ${Money.format(gross)} · Deductions ${Money.format(deductions)} · Take-home ${Money.format(takeHome)}</span>
            </div>
          </td>
        </tr>
        ${records.map(entry => `
          <tr class="border-b hover:bg-gray-50">
            <td class="px-4 py-2 whitespace-nowrap">${MONTHS[entry.month]} ${entry.day || ''}</td>
            <td class="px-4 py-2 font-medium">${entry.employee || '-'}</td>
            <td class="px-4 py-2 font-semibold ${entry.status === 'Present' ? 'text-green-600' : entry.status === 'Late' ? 'text-amber-600' : entry.status === 'Absent' ? 'text-red-600' : entry.status === 'Leave' ? 'text-blue-600' : 'text-purple-600'}">${entry.status || '-'}</td>
            <td class="px-4 py-2 text-right whitespace-nowrap">${Money.format(entry.income || 0)}</td>
            <td class="px-4 py-2 text-right whitespace-nowrap">${Money.format(getEntryDeductions(entry, store?.entries || []).totalDeductions)}<div class="text-xs text-gray-500">Tax ${Money.format(getEntryDeductions(entry, store?.entries || []).tax)} · SSS ${Money.format(getEntryDeductions(entry, store?.entries || []).sss)} · Pag-IBIG ${Money.format(getEntryDeductions(entry, store?.entries || []).pagibig)} · PhilHealth ${Money.format(getEntryDeductions(entry, store?.entries || []).philhealth)}</div></td>
            <td class="px-4 py-2 text-right whitespace-nowrap">${Money.format(getEntryDeductions(entry, store?.entries || []).net)}</td>
            <td class="px-4 py-2">${entry.note || '-'}</td>
            <td class="px-4 py-2 text-right"><button type="button" onclick="deleteEntry('${entry.id}')" class="text-red-500 text-xs font-medium">Delete</button></td>
          </tr>
        `).join('')}
      `;
    }).join('')
    : `<tr><td colspan="8" class="px-4 py-6 text-center text-gray-500">${monthEntries.length ? 'No entries match your search.' : 'No entries yet for this month.'}</td></tr>`;
}

function deleteEntry(id) {
  if (!currentUser) return;
  const store = getUserStore(currentUser);
  const entry = (store.entries || []).find(item => item.id === id);
  if (!entry) return;
  const employeeName = entry.employee || 'this employee';
  if (!window.confirm(`Delete this payroll entry for ${employeeName}? This cannot be undone.`)) return;
  store.entries = (store.entries || []).filter(item => item.id !== id);
  saveUserStore(currentUser, store);
  renderCurrentView();
}

function handleSaveSettings(e) {
  e.preventDefault();
  if (!currentUser) return;
  const store = getUserStore(currentUser);
  store.settings = store.settings || {};
  const readSetting = (id, fallback) => {
    const value = parseFloat(document.getElementById(id)?.value);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  store.settings.budget = readSetting('setting-budget', 0);
  store.settings.taxExemption = readSetting('setting-tax-exemption', DEFAULT_COMPUTATIONS.taxExemption);
  store.settings.taxRates = [1, 2, 3, 4, 5].map(i => readSetting(`setting-tax-rate-${i}`, DEFAULT_COMPUTATIONS.taxRates[i - 1]));
  store.settings.sssRate = readSetting('setting-sss-rate', DEFAULT_COMPUTATIONS.sssRate);
  store.settings.sssMin = readSetting('setting-sss-min', DEFAULT_COMPUTATIONS.sssMin);
  store.settings.sssMax = readSetting('setting-sss-max', DEFAULT_COMPUTATIONS.sssMax);
  store.settings.pagibigRate = readSetting('setting-pagibig-rate', DEFAULT_COMPUTATIONS.pagibigRate);
  store.settings.pagibigCap = readSetting('setting-pagibig-cap', DEFAULT_COMPUTATIONS.pagibigCap);
  store.settings.pagibigMin = readSetting('setting-pagibig-min', DEFAULT_COMPUTATIONS.pagibigMin);
  store.settings.philhealthRate = readSetting('setting-philhealth-rate', DEFAULT_COMPUTATIONS.philhealthRate);
  store.settings.philhealthMin = readSetting('setting-philhealth-min', DEFAULT_COMPUTATIONS.philhealthMin);
  store.settings.philhealthMax = readSetting('setting-philhealth-max', DEFAULT_COMPUTATIONS.philhealthMax);
  store.settings.vatRate = readSetting('setting-vat-rate', DEFAULT_COMPUTATIONS.vatRate);
  saveUserStore(currentUser, store);
  renderCurrentView();
}

function readAccountingForm(type) {
  const name = (document.getElementById(`${type}-name`)?.value || '').trim();
  const productName = (document.getElementById(`${type}-product-name`)?.value || '').trim();
  const description = (document.getElementById(`${type}-description`)?.value || '').trim();
  const unitPrice = parseFloat(document.getElementById(`${type}-unit-price`)?.value || 0);
  const quantity = parseFloat(document.getElementById(`${type}-quantity`)?.value || 1);
  const vatType = document.getElementById(`${type}-vat-type`)?.value || 'non-vat';
  return {
    name,
    productName,
    description,
    unitPrice: isNaN(unitPrice) ? 0 : unitPrice,
    quantity: isNaN(quantity) ? 1 : quantity,
    vatType
  };
}

function handleAccountingSubmit(e, collectionKey, type) {
  e.preventDefault();
  if (!currentUser) return;

  const data = readAccountingForm(type);
  const totals = getVatDetails(data.unitPrice, data.quantity, data.vatType, getComputationSettings());
  const store = getUserStore(currentUser);

  const entry = {
    id: uid(),
    month: selectedMonth,
    date: new Date().toISOString().split('T')[0],
    type,
    name: data.name,
    productName: data.productName,
    description: data.description,
    unitPrice: data.unitPrice,
    quantity: data.quantity,
    vatType: totals.vatType,
    vatAmount: totals.vatAmount,
    total: totals.total
  };

  store.accounting[collectionKey].push(entry);
  store.accounting.journal.push(entry);
  saveUserStore(currentUser, store);
  e.target.reset();
  renderCurrentView();
}

function deleteAccountingItem(type, id) {
  if (!currentUser) return;
  const store = getUserStore(currentUser);
  const mapKey = type === 'sale' ? 'sales' : type === 'purchase' ? 'purchases' : type === 'expense' ? 'expenses' : type === 'loan' ? 'loans' : 'invoices';
  store.accounting[mapKey] = (store.accounting[mapKey] || []).filter(item => item.id !== id);
  store.accounting.journal = (store.accounting.journal || []).filter(item => item.id !== id);
  saveUserStore(currentUser, store);
  renderCurrentView();
}

function renderAccountingSectionList(items) {
  return (items || []).length
    ? items.map(item => `
      <div class="p-3 rounded-xl bg-gray-50 flex justify-between gap-3">
        <div>
          <p class="font-semibold text-gray-800">${item.name || item.productName || '-'}</p>
          <p class="text-xs text-gray-500">${item.productName ? `Product: ${item.productName}` : ''}</p>
          <p class="text-xs text-gray-500">${item.description || '-'}</p>
          <p class="text-xs text-green-600">Unit: ${Money.format(item.unitPrice || 0)} | Qty: ${item.quantity || 0} | ${item.vatType || 'Non-VAT'}</p>
          <p class="text-xs text-gray-500">VAT: ${Money.format(item.vatAmount || 0)} | Total: ${Money.format(item.total || 0)}</p>
        </div>
        <button type="button" onclick="deleteAccountingItem('${item.type || 'invoice'}', '${item.id}')" class="text-red-500 text-xs font-medium">Delete</button>
      </div>
    `).join('')
    : '<p class="text-gray-500">No records</p>';
}

function renderJournalList(items) {
  const grouped = { invoice: [], sale: [], purchase: [], expense: [], loan: [] };
  (items || []).forEach(item => {
    const key = item.type || 'invoice';
    if (grouped[key]) grouped[key].push(item);
  });

  const sections = [
    { key: 'invoice', title: 'Invoice Journal' },
    { key: 'sale', title: 'Sale Journal' },
    { key: 'purchase', title: 'Purchase Journal' },
    { key: 'expense', title: 'Expenses Journal' },
    { key: 'loan', title: 'Loan Journal' }
  ];

  return sections.map(section => `
    <div class="mb-4">
      <h4 class="font-semibold text-gray-700 mb-2">${section.title}</h4>
      <div class="space-y-2">
        ${(grouped[section.key] || []).length
          ? grouped[section.key].map(item => `
              <div class="p-3 rounded-xl bg-gray-50 flex justify-between gap-3">
                <div>
                  <p class="font-semibold text-gray-800">${item.name || item.productName || '-'}</p>
                  <p class="text-xs text-gray-500">${item.productName ? `Product: ${item.productName}` : ''}</p>
                  <p class="text-xs text-gray-500">${item.description || '-'}</p>
                  <p class="text-xs text-gray-500">${Money.format(item.total || 0)} • ${item.vatType || 'Non-VAT'} • ${item.date || ''}</p>
                </div>
                <button type="button" onclick="deleteAccountingItem('${item.type || 'invoice'}', '${item.id}')" class="text-red-500 text-xs font-medium">Delete</button>
              </div>
            `).join('')
          : '<p class="text-gray-500 text-sm">No records</p>'
        }
      </div>
    </div>
  `).join('');
}

function renderAccountingTrendChart() {
  const canvas = document.getElementById('accounting-trend-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  const store = syncAllData();
  const accounting = store?.accounting || getEmptyStore().accounting;

  const labels = ['Invoices', 'Sales', 'Purchases', 'Expenses', 'Loans'];
  const data = [
    (accounting.invoices || []).reduce((s, x) => s + (x.total || 0), 0),
    (accounting.sales || []).reduce((s, x) => s + (x.total || 0), 0),
    (accounting.purchases || []).reduce((s, x) => s + (x.total || 0), 0),
    (accounting.expenses || []).reduce((s, x) => s + (x.total || 0), 0),
    (accounting.loans || []).reduce((s, x) => s + (x.total || 0), 0)
  ];

  if (accountingTrendChart) accountingTrendChart.destroy();
  accountingTrendChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Totals',
        data,
        backgroundColor: ['#22c55e', '#3b82f6', '#f59e0b', '#ef4444', '#a855f7']
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

function renderSummaryTable(tableId, totalsId) {
  const tbody = document.getElementById(tableId);
  const tfoot = document.getElementById(totalsId);
  if (!tbody || !tfoot) return;

  const totals = getMonthlyTotals(selectedMonth);
  tbody.innerHTML = `
    <tr class="border-b">
      <td class="px-4 py-2">${MONTHS[selectedMonth]}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.income)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.expense)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.savings)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.tax)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.sss)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.pagibig)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.philhealth)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.net)}</td>
    </tr>
  `;
  tfoot.innerHTML = `
    <tr class="font-semibold">
      <td class="px-4 py-2">Total</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.income)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.expense)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.savings)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.tax)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.sss)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.pagibig)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.philhealth)}</td>
      <td class="px-4 py-2 text-right">${Money.format(totals.net)}</td>
    </tr>
  `;
}

function renderSummary() {
  renderSummaryTable('summary-table', 'summary-totals');
}

function renderChart() {
  const canvas = document.getElementById('savings-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  const store = syncAllData();
  const entries = store?.entries || [];
  const labels = MONTHS;
  const data = labels.map((_, month) => {
    const monthEntries = entries.filter(e => e.month === month);
    return monthEntries.reduce((s, e) => s + (e.income || 0) - (e.expense || 0), 0);
  });

  if (savingsChart) savingsChart.destroy();
  savingsChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Savings',
        data,
        borderColor: '#22c55e',
        backgroundColor: 'rgba(34,197,94,0.15)',
        fill: true,
        tension: 0.35
      }]
    },
    options: { responsive: true, maintainAspectRatio: false }
  });
}

function renderSettings() {
  if (!currentUser) return;
  const settings = getComputationSettings();
  const fields = {
    'setting-budget': settings.budget,
    'setting-tax-exemption': settings.taxExemption,
    'setting-tax-rate-1': settings.taxRates[0],
    'setting-tax-rate-2': settings.taxRates[1],
    'setting-tax-rate-3': settings.taxRates[2],
    'setting-tax-rate-4': settings.taxRates[3],
    'setting-tax-rate-5': settings.taxRates[4],
    'setting-sss-rate': settings.sssRate,
    'setting-sss-min': settings.sssMin,
    'setting-sss-max': settings.sssMax,
    'setting-pagibig-rate': settings.pagibigRate,
    'setting-pagibig-cap': settings.pagibigCap,
    'setting-pagibig-min': settings.pagibigMin,
    'setting-philhealth-rate': settings.philhealthRate,
    'setting-philhealth-min': settings.philhealthMin,
    'setting-philhealth-max': settings.philhealthMax,
    'setting-vat-rate': settings.vatRate
  };
  Object.entries(fields).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input) input.value = value;
  });
}

function renderSettings() {
  if (!currentUser) return;
  const settings = getComputationSettings();
  const fields = {
    'setting-budget': settings.budget,
    'setting-tax-exemption': settings.taxExemption,
    'setting-tax-rate-1': settings.taxRates[0],
    'setting-tax-rate-2': settings.taxRates[1],
    'setting-tax-rate-3': settings.taxRates[2],
    'setting-tax-rate-4': settings.taxRates[3],
    'setting-tax-rate-5': settings.taxRates[4],
    'setting-sss-rate': settings.sssRate,
    'setting-sss-min': settings.sssMin,
    'setting-sss-max': settings.sssMax,
    'setting-pagibig-rate': settings.pagibigRate,
    'setting-pagibig-cap': settings.pagibigCap,
    'setting-pagibig-min': settings.pagibigMin,
    'setting-philhealth-rate': settings.philhealthRate,
    'setting-philhealth-min': settings.philhealthMin,
    'setting-philhealth-max': settings.philhealthMax,
    'setting-vat-rate': settings.vatRate
  };
  Object.entries(fields).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input) input.value = value;
  });
}

function renderAccounting() {
  if (!currentUser) return;
  const store = syncAllData();
  const accounting = store?.accounting || getEmptyStore().accounting;

  const invoiceTotal = (accounting.invoices || []).reduce((s, x) => s + (x.total || 0), 0);
  const salesTotal = (accounting.sales || []).reduce((s, x) => s + (x.total || 0), 0);
  const purchaseTotal = (accounting.purchases || []).reduce((s, x) => s + (x.total || 0), 0);
  const expenseTotal = (accounting.expenses || []).reduce((s, x) => s + (x.total || 0), 0);
  const loanTotal = (accounting.loans || []).reduce((s, x) => s + (x.total || 0), 0);
  const profit = salesTotal - purchaseTotal - expenseTotal;
  const net = profit - loanTotal;

  const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = Money.format(value); };
  set('accounting-invoice-total', invoiceTotal);
  set('accounting-sales-total', salesTotal);
  set('accounting-purchase-total', purchaseTotal);
  set('accounting-expense-total', expenseTotal);
  set('accounting-loan-total', loanTotal);

  const invoicesList = document.getElementById('invoices-list');
  const expensesList = document.getElementById('expenses-list');
  const ledgerList = document.getElementById('ledger-list');
  const profitSummary = document.getElementById('profit-summary');
  const vatSummary = document.getElementById('vat-summary');

  if (invoicesList) invoicesList.innerHTML = renderAccountingSectionList(accounting.invoices || []);
  if (expensesList) expensesList.innerHTML = renderAccountingSectionList([
    ...(accounting.sales || []).map(x => ({ ...x, type: 'sale' })),
    ...(accounting.purchases || []).map(x => ({ ...x, type: 'purchase' })),
    ...(accounting.expenses || []).map(x => ({ ...x, type: 'expense' })),
    ...(accounting.loans || []).map(x => ({ ...x, type: 'loan' }))
  ]);
  if (ledgerList) ledgerList.innerHTML = renderJournalList(accounting.journal || []);
  if (profitSummary) profitSummary.innerHTML = `<div>Profit: <span class="font-semibold">${Money.format(profit)}</span></div><div>Net: <span class="font-semibold">${Money.format(net)}</span></div>`;
  if (vatSummary) {
    const vatTotal = [
      ...(accounting.invoices || []),
      ...(accounting.sales || []),
      ...(accounting.purchases || []),
      ...(accounting.expenses || []),
      ...(accounting.loans || [])
    ].reduce((s, x) => s + (x.vatAmount || 0), 0);
    vatSummary.innerHTML = `<div>Total VAT: <span class="font-semibold">${Money.format(vatTotal)}</span></div>`;
  }

  renderAccountingTrendChart();
}

function renderCurrentView() {
  if (!currentUser) return;
  renderSettings();
  updateSelectedMonthLabel();
  renderDashboardStats();
  renderCurrentMonthOverview();
  renderSummary();
  renderChart();
  renderMonthlyEntries();
  renderAttendance();
  renderAccounting();
}

window.addEventListener('DOMContentLoaded', initApp);