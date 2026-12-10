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

const VAT_RATE = 0.12;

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
    settings: { budget: 0 },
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

function computePhilippineTax(annualTaxableIncome) {
  if (annualTaxableIncome <= 250000) return 0;
  if (annualTaxableIncome <= 400000) return (annualTaxableIncome - 250000) * 0.20;
  if (annualTaxableIncome <= 800000) return 30000 + (annualTaxableIncome - 400000) * 0.25;
  if (annualTaxableIncome <= 2000000) return 130000 + (annualTaxableIncome - 800000) * 0.30;
  if (annualTaxableIncome <= 8000000) return 490000 + (annualTaxableIncome - 2000000) * 0.32;
  return 2410000 + (annualTaxableIncome - 8000000) * 0.35;
}

function computeSSSContribution(monthlyIncome) {
  const msc = Math.min(Math.max(monthlyIncome, 4000), 35000);
  return msc * 0.045;
}

function computePagibigContribution(monthlyIncome) {
  const incomeBase = Math.min(monthlyIncome, 10000);
  return Math.max(incomeBase * 0.02, 100);
}

function computePhilHealthContribution(monthlyIncome) {
  const incomeBase = Math.min(Math.max(monthlyIncome, 10000), 100000);
  return incomeBase * 0.025;
}

function calculatePayrollDeductions(monthlyIncome) {
  const income = Math.max(0, Number(monthlyIncome) || 0);
  if (income === 0) return { tax: 0, sss: 0, pagibig: 0, philhealth: 0 };

  return {
    tax: computePhilippineTax(income * 12) / 12,
    sss: computeSSSContribution(income),
    pagibig: computePagibigContribution(income),
    philhealth: computePhilHealthContribution(income)
  };
}

function getEmployeePayrollTotals(monthEntries) {
  const employeeIncomes = new Map();
  monthEntries.forEach(entry => {
    const name = String(entry.employee || 'Unassigned').trim().toLocaleLowerCase();
    employeeIncomes.set(name, (employeeIncomes.get(name) || 0) + Number(entry.income || 0));
  });

  return [...employeeIncomes.values()].reduce((totals, income) => {
    const deductions = calculatePayrollDeductions(income);
    totals.tax += deductions.tax;
    totals.sss += deductions.sss;
    totals.pagibig += deductions.pagibig;
    totals.philhealth += deductions.philhealth;
    return totals;
  }, { tax: 0, sss: 0, pagibig: 0, philhealth: 0 });
}

function getVatDetails(unitPrice, quantity, vatType) {
  const subtotal = Number(unitPrice || 0) * Number(quantity || 0);
  const isVat = vatType === 'vat';
  const vatAmount = isVat ? subtotal * VAT_RATE : 0;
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
  updateSelectedMonthLabel();
  renderCurrentView();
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

  const deductions = getEmployeePayrollTotals(monthEntries);
  const { tax, sss, pagibig, philhealth } = deductions;
  const net = savings - tax - sss - pagibig - philhealth;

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
}

function renderCurrentMonthOverview() {
  updateSelectedMonthLabel();
  renderDashboardStats();
  renderCategoryBreakdown();
}

function renderCategoryBreakdown() {
  const container = document.getElementById('category-breakdown');
  if (!container) return;

  const store = syncAllData();
  const entries = (store?.entries || []).filter(entry => entry.month === selectedMonth);
  const attendance = (store?.attendance || []).filter(record => record.month === selectedMonth);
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

  const employeeRecords = [...employeeGroups.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );

  const entryIncome = entries.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
  const employeeCards = employeeRecords.length
    ? employeeRecords.map(group => {
      const employeeIncome = group.entries.reduce((sum, entry) => sum + Number(entry.income || 0), 0);
      const employeeDeductions = calculatePayrollDeductions(employeeIncome);
      const statusCards = statuses.map(status => {
        const entryCount = group.entries.filter(entry => entry.status === status).length;
        const trackerCount = group.attendance.filter(record => record.status === status).length;
        return `<span class="text-[10px] ${colors[status]}">${status}: ${entryCount + trackerCount}</span>`;
      }).join(' • ');

      return `<div class="bg-white rounded-lg p-3">
        <div class="flex items-center justify-between gap-2 mb-1">
          <p class="font-semibold text-gray-800 truncate">${group.name}</p>
          <p class="text-xs font-semibold text-green-600">${Money.format(employeeIncome)}</p>
        </div>
        <p class="text-[10px] text-gray-400 mb-1">Monthly entry income</p>
        <p class="text-[10px] text-gray-600 mb-1">Tax ${Money.format(employeeDeductions.tax)} · SSS ${Money.format(employeeDeductions.sss)} · Pag-IBIG ${Money.format(employeeDeductions.pagibig)} · PhilHealth ${Money.format(employeeDeductions.philhealth)}</p>
        <div class="leading-5">${statusCards}</div>
      </div>`;
    }).join('')
    : '<p class="col-span-2 text-sm text-gray-500 text-center py-2">No employee records yet</p>';

  container.innerHTML = `
    <div class="col-span-2 grid grid-cols-2 gap-2">
      <div class="bg-white rounded-lg p-2">
        <p class="text-xs text-gray-500">Employees</p>
        <p class="font-bold text-gray-800">${employeeRecords.length}</p>
      </div>
      <div class="bg-white rounded-lg p-2">
        <p class="text-xs text-gray-500">Entry Income</p>
        <p class="font-bold text-green-600">${Money.format(entryIncome)}</p>
      </div>
    </div>
    <div class="col-span-2 space-y-2">${employeeCards}</div>
  `;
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

function handleAddEntry(e) {
  e.preventDefault();
  if (!currentUser) return;

  const employee = document.getElementById('entry-employee')?.value.trim() || '';
  const day = parseInt(document.getElementById('entry-day')?.value || selectedDay, 10);
  const status = document.getElementById('entry-status')?.value || 'Present';
  const income = parseFloat(document.getElementById('entry-income')?.value || 0);
  const note = document.getElementById('entry-note')?.value.trim() || '';
  if (!employee) return;

  const store = getUserStore(currentUser);
  store.entries.push({
    id: uid(),
    month: selectedMonth,
    day,
    employee,
    status,
    income: isNaN(income) ? 0 : income,
    expense: 0,
    category: '',
    note,
    createdAt: new Date().toISOString()
  });

  saveUserStore(currentUser, store);
  e.target.reset();
  initDaySelector();
  renderCurrentView();
}

function renderMonthlyEntries() {
  const container = document.getElementById('monthly-entries-list');
  if (!container) return;

  const store = syncAllData();
  const entries = (store?.entries || []).filter(e => e.month === selectedMonth).sort((a, b) => (a.day || 0) - (b.day || 0));

  container.innerHTML = entries.length
    ? entries.map(entry => `
      <tr class="border-b">
        <td class="px-4 py-2">${MONTHS[entry.month]} ${entry.day || ''}</td>
        <td class="px-4 py-2 font-medium">${entry.employee || '-'}</td>
        <td class="px-4 py-2 font-semibold ${entry.status === 'Present' ? 'text-green-600' : entry.status === 'Late' ? 'text-amber-600' : entry.status === 'Absent' ? 'text-red-600' : entry.status === 'Leave' ? 'text-blue-600' : 'text-purple-600'}">${entry.status || '-'}</td>
        <td class="px-4 py-2 text-right">${Money.format(entry.income || 0)}</td>
        <td class="px-4 py-2">${entry.note || '-'}</td>
        <td class="px-4 py-2 text-right"><button type="button" onclick="deleteEntry('${entry.id}')" class="text-red-500 text-xs font-medium">Delete</button></td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="px-4 py-6 text-center text-gray-500">No entries yet</td></tr>';
}

function deleteEntry(id) {
  if (!currentUser) return;
  const store = getUserStore(currentUser);
  store.entries = (store.entries || []).filter(e => e.id !== id);
  saveUserStore(currentUser, store);
  renderCurrentView();
}

function handleSaveSettings(e) {
  e.preventDefault();
  if (!currentUser) return;
  const budget = parseFloat(document.getElementById('setting-budget')?.value || 0);
  const store = getUserStore(currentUser);
  store.settings = store.settings || {};
  store.settings.budget = isNaN(budget) ? 0 : budget;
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
  const totals = getVatDetails(data.unitPrice, data.quantity, data.vatType);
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

function renderCalculationReference() {
  const container = document.getElementById('calculation-reference');
  if (!container) return;

  const totals = getMonthlyTotals(selectedMonth);
  const accounting = syncAllData()?.accounting || getEmptyStore().accounting;
  const vatRecords = [
    ...(accounting.invoices || []),
    ...(accounting.sales || []),
    ...(accounting.purchases || []),
    ...(accounting.expenses || []),
    ...(accounting.loans || [])
  ];
  const recordedVat = vatRecords.reduce((sum, item) => sum + Number(item.vatAmount || 0), 0);
  const totalTax = computePhilippineTax(totals.income * 12);

  container.innerHTML = `
    <h4 class="font-semibold text-gray-800 mb-3">Calculation reference</h4>
    <p class="text-xs text-gray-500 mb-3">Payroll figures use each employee’s combined entries for ${MONTHS[selectedMonth]}. These are estimates based on the formulas currently in the app.</p>
    <div class="grid md:grid-cols-2 gap-3">
      <div class="bg-gray-50 rounded-xl p-4 text-sm space-y-2">
        <p class="font-semibold text-gray-700">Payroll deductions for ${MONTHS[selectedMonth]}</p>
        <p>Withholding tax: annualized employee income is assessed using the progressive annual tax brackets, then divided by 12. Combined current-month deduction: <strong>${Money.format(totals.tax)}</strong>.</p>
        <p>SSS: 4.5% of monthly salary credit, capped at ₱35,000, with a ₱4,000 minimum base. Total: <strong>${Money.format(totals.sss)}</strong>.</p>
        <p>Pag-IBIG: 2% of income up to ₱10,000, with a ₱100 minimum. Total: <strong>${Money.format(totals.pagibig)}</strong>.</p>
        <p>PhilHealth: 2.5% of the income base, subject to ₱10,000 minimum and ₱100,000 maximum. Total: <strong>${Money.format(totals.philhealth)}</strong>.</p>
      </div>
      <div class="bg-gray-50 rounded-xl p-4 text-sm space-y-2">
        <p class="font-semibold text-gray-700">Accounting tax calculations</p>
        <p>VAT rate: <strong>${(VAT_RATE * 100).toFixed(0)}%</strong>. VAT entries calculate VAT as subtotal × rate, then add it to the subtotal.</p>
        <p>VAT recorded across accounting entries: <strong>${Money.format(recordedVat)}</strong>.</p>
        <p>Annualized payroll income for all recorded entries: <strong>${Money.format(totals.income * 12)}</strong>; estimated annual withholding tax: <strong>${Money.format(totalTax)}</strong>.</p>
        <p class="text-xs text-gray-500">Contribution rates and tax brackets are informational estimates and may need updating to match current government rules and employee-specific settings.</p>
      </div>
    </div>
  `;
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
  updateSelectedMonthLabel();
  renderDashboardStats();
  renderCurrentMonthOverview();
  renderSummary();
  renderChart();
  renderMonthlyEntries();
  renderAttendance();
  renderAccounting();
  renderCalculationReference();
}

window.addEventListener('DOMContentLoaded', initApp);