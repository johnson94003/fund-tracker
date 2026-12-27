// 公積金記帳：網頁端。餘額一律由試算表端計算，網頁只負責送出和顯示。

const PASS_KEY = 'fund-tracker-passcode';
const $ = id => document.getElementById(id);

let state = { members: [], transactions: [], totalPool: 0 };
let passcode = localStorage.getItem(PASS_KEY) || '';
let busy = false;
let pending = {}; // 送出失敗的那一筆，重按時沿用同一個編號，避免重複扣款

// ---------- 連線 ----------

async function call(action, payload = {}) {
    const response = await fetch(API_URL, {
        method: 'POST',
        body: JSON.stringify({ ...payload, action, passcode })
    });
    return response.json();
}

function setBusy(on) {
    busy = on;
    $('loader').hidden = !on;
    document.querySelectorAll('#app .btn, #btn-sync, #login-screen .btn').forEach(b => {
        b.disabled = on || b.dataset.locked === 'true';
    });
}

// 成功時回傳 true，並用試算表端的最新資料更新畫面
async function run(action, payload, successMessage) {
    if (busy) return false;
    setBusy(true);
    try {
        const result = await call(action, payload);
        if (result.status === 'denied') {
            showLogin(passcode ? result.message : '');
            return false;
        }
        if (result.status !== 'success') {
            showToast(result.message, 'error');
            return false;
        }
        state = result.data;
        pending = {}; // 畫面已是最新資料，之後相同的內容就是新的一筆
        render(action !== 'getState');
        if (successMessage) showToast(successMessage, 'success');
        return true;
    } catch (err) {
        console.error(err);
        showToast('連不上試算表，這筆還沒確認存入，請再按一次', 'error');
        return false;
    } finally {
        setBusy(false);
    }
}

// 內容相同的重送使用同一個編號
async function submit(action, payload, successMessage) {
    const key = JSON.stringify([action, payload]);
    const id = pending[key] || (pending[key] = newId());
    return run(action, { ...payload, id }, successMessage);
}

function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- 登入 ----------

// 試算表有設密碼時才會用到
function showLogin(message) {
    passcode = '';
    localStorage.removeItem(PASS_KEY);
    showGate(message, true);
}

function showGate(message, askPasscode) {
    $('app').hidden = true;
    $('login-screen').hidden = false;
    $('passcode-field').hidden = !askPasscode;
    $('login-button').textContent = askPasscode ? '進入' : '重新連線';
    $('login-error').textContent = message;
}

async function login() {
    if (!API_URL) {
        showGate('還沒接上試算表', false);
        return;
    }
    setBusy(true);
    try {
        const result = await call('getState');
        if (result.status === 'denied') {
            showLogin(passcode ? result.message : '');
            return;
        }
        if (result.status !== 'success') {
            showGate(result.message, false);
            return;
        }
        if (passcode) localStorage.setItem(PASS_KEY, passcode);
        state = result.data;
        $('login-screen').hidden = true;
        $('app').hidden = false;
        render(true);
    } catch (err) {
        console.error(err);
        showGate('連不上試算表，請稍後再試', false);
    } finally {
        setBusy(false);
    }
}

// ---------- 畫面 ----------

function money(n) {
    return (n < 0 ? '-' : '') + 'NT$ ' + Math.abs(n).toLocaleString();
}

function formatDate(value) {
    return new Date(value).toLocaleString('zh-TW', {
        year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

// 名稱都是使用者輸入的文字，一律用 textContent 放進畫面
function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
}

function icon(name) {
    return el('i', 'fa-solid ' + name);
}

function fill(container, nodes, emptyText, emptyTag = 'div') {
    container.replaceChildren(...(nodes.length ? nodes : [el(emptyTag, 'empty', emptyText)]));
}

// resetForms 為 false 時保留打到一半的金額
function render(resetForms) {
    $('total-pool-balance').textContent = money(state.totalPool);
    $('member-count-badge').textContent = state.members.length + ' 人';

    fill($('member-dashboard-grid'), state.members.map(m => {
        const low = m.balance < 0;
        return el('div', 'member-card glass-panel' + (low ? ' danger' : ''),
            el('div', 'member-info', el('h3', '', m.name), el('p', '', low ? '餘額不足，需要儲值' : '餘額充足')),
            el('div', 'member-balance ' + (low ? 'text-danger' : 'text-success'), money(m.balance)));
    }), '還沒有成員，請先到「成員」新增。');

    fill($('history-list'), [...state.transactions].sort((a, b) => new Date(b.date) - new Date(a.date)).map(t => {
        const income = t.type === 'topup';
        return el('li', 'history-item',
            el('div', 'history-detail',
                el('div', 'history-title', icon(income ? 'fa-arrow-down text-success' : 'fa-utensils text-danger'), ' ' + t.title),
                el('div', 'history-time', formatDate(t.date) + (t.details ? ' · ' + t.details : ''))),
            el('div', 'history-amount ' + (income ? 'positive' : 'negative'), (income ? '+' : '-') + money(t.amount)));
    }), '還沒有交易紀錄。', 'li');

    fill($('member-manage-list'), state.members.map(m => {
        const button = el('button', 'btn btn-danger-outline', icon('fa-trash'));
        button.setAttribute('aria-label', '刪除 ' + m.name);
        if (m.balance !== 0) {
            button.dataset.locked = 'true';
            button.title = '餘額是 0 才能刪除';
        }
        button.addEventListener('click', () => {
            if (confirm(`確定要刪除 ${m.name} 嗎？`)) run('deleteMember', { memberId: m.id }, `已刪除 ${m.name}`);
        });
        return el('li', 'member-manage-item',
            el('div', 'member-name-display', icon('fa-user'), ' ' + m.name),
            el('div', 'member-actions', el('span', m.balance < 0 ? 'text-danger' : '', money(m.balance)), button));
    }), '還沒有成員。', 'li');

    renderForms(resetForms);
}

function renderForms(reset) {
    const typed = {};
    if (!reset) amountInputs().forEach(i => { typed[i.dataset.id] = i.value; });
    const selected = reset ? '' : $('topup-member-select').value;

    fill($('expense-members-list'), state.members.map(m => {
        const input = el('input', 'form-control expense-amount-input');
        Object.assign(input, { type: 'number', min: '0', step: '1', placeholder: '0', inputMode: 'numeric', value: typed[m.id] || '' });
        input.dataset.id = m.id;
        input.setAttribute('aria-label', m.name + ' 的金額');
        input.addEventListener('input', updateTotal);
        return el('div', 'expense-member-item',
            el('div', 'expense-member-name', icon('fa-user-circle'), ' ' + m.name),
            el('div', 'numpad-input-wrapper expense-member-input', input));
    }), '還沒有成員可以結帳。');
    updateTotal();

    const first = new Option('選擇成員', '');
    first.disabled = true;
    $('topup-member-select').replaceChildren(first,
        ...state.members.map(m => new Option(`${m.name}（目前 ${money(m.balance)}）`, m.id)));
    $('topup-member-select').value = state.members.some(m => m.id === selected) ? selected : '';
}

function amountInputs() {
    return [...document.querySelectorAll('.expense-amount-input')];
}

function updateTotal() {
    $('expense-total-preview').textContent = money(amountInputs().reduce((sum, i) => sum + (Number(i.value) || 0), 0));
}

function switchView(target) {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.target === target));
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === target));
}

function showToast(message, type) {
    const names = { success: 'fa-check-circle', error: 'fa-exclamation-circle' };
    const toast = el('div', 'toast ' + type, icon(names[type]), el('span', '', message));
    $('toast-container').append(toast);
    setTimeout(() => toast.remove(), 3000);
}

// ---------- 操作 ----------

async function submitExpense() {
    const filled = amountInputs().filter(i => i.value !== '' && Number(i.value) !== 0);
    // 瀏覽器會把打錯的數字當成空白，這裡一起擋下來
    if (amountInputs().some(i => i.validity.badInput) ||
        filled.some(i => !Number.isInteger(Number(i.value)) || Number(i.value) < 0)) {
        showToast('金額必須是大於 0 的整數', 'error');
        return;
    }
    if (!filled.length) {
        showToast('請至少輸入一位成員的金額', 'error');
        return;
    }
    const items = filled.map(i => ({ memberId: i.dataset.id, amount: Number(i.value) }));
    const total = items.reduce((sum, i) => sum + i.amount, 0);
    if (await submit('expense', { title: $('expense-title').value.trim(), items }, `已扣款 ${money(total)}`)) {
        $('expense-title').value = '';
        switchView('dashboard');
    }
}

async function submitTopup() {
    const memberId = $('topup-member-select').value;
    const amount = Number($('topup-amount').value);
    if (!memberId) {
        showToast('請選擇成員', 'error');
        return;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
        showToast('金額必須是大於 0 的整數', 'error');
        return;
    }
    const name = state.members.find(m => m.id === memberId).name;
    if (await submit('topup', { memberId, amount }, `${name} 已儲值 ${money(amount)}`)) {
        $('topup-amount').value = '';
    }
}

async function submitMember() {
    const name = $('new-member-name').value.trim();
    if (!name) {
        showToast('請輸入成員名稱', 'error');
        return;
    }
    if (await submit('addMember', { name }, `已新增 ${name}`)) $('new-member-name').value = '';
}

document.querySelectorAll('.nav-btn[data-target]').forEach(b => b.addEventListener('click', () => {
    switchView(b.dataset.target);
    if (b.dataset.target === 'dashboard') run('getState');
}));
$('btn-sync').addEventListener('click', () => run('getState', {}, '已同步'));
$('btn-submit-expense').addEventListener('click', submitExpense);
$('btn-submit-topup').addEventListener('click', submitTopup);
$('btn-add-member').addEventListener('click', submitMember);
$('new-member-name').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) submitMember(); // 注音選字按 Enter 時不送出
});
document.querySelectorAll('.quick-amount-btn').forEach(b => b.addEventListener('click', () => {
    $('topup-amount').value = (Number($('topup-amount').value) || 0) + Number(b.dataset.amount);
}));
$('login-screen').addEventListener('submit', e => {
    e.preventDefault();
    if (!$('passcode-field').hidden) passcode = $('passcode').value.trim();
    $('passcode').value = '';
    login();
});

login();
