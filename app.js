// 兩人分帳：網頁端。誰欠誰一律由試算表端計算，網頁只負責送出和顯示。

const PASS_KEY = 'fund-tracker-passcode';
const $ = id => document.getElementById(id);

let state = { members: [], records: [], total: 0, debt: null };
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
        b.disabled = on;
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

// resetForms 為 false 時保留打到一半的內容
function render(resetForms) {
    const { members, records, total, debt } = state;

    $('debt-label').textContent = debt ? `${debt.from} 要給 ${debt.to}` : (members.length < 2 ? '請先到「成員」新增兩個人' : '目前');
    $('debt-amount').textContent = debt ? money(debt.amount) : (members.length < 2 ? '' : '互不相欠');
    $('btn-settle').hidden = !debt;
    $('total-badge').textContent = '總花費 ' + money(total);

    const most = Math.max(...members.map(m => m.paid));
    fill($('member-grid'), members.map(m => el('div', 'member-card glass-panel',
        el('div', 'member-info', el('h3', '', m.name), el('p', '', debt && m.paid === most ? '出比較多' : '')),
        el('div', 'member-balance', money(m.paid)))), '還沒有成員。');
    if (records.some(r => r.type === 'settle')) {
        $('member-grid').append(el('p', 'subtitle', '還給對方的錢也算在自己出的金額裡。'));
    }

    fill($('history-list'), [...records].reverse().map(r => {
        const settled = r.type === 'settle';
        const title = settled ? `${r.payer} ${r.title}` : r.title;
        return el('li', 'history-item',
            el('div', 'history-detail',
                el('div', 'history-title', icon(settled ? 'fa-check text-success' : 'fa-receipt'), ' ' + title),
                el('div', 'history-time', (settled ? '' : `${r.payer} 出錢 · `) + formatDate(r.date))),
            el('div', 'member-actions', el('span', 'history-amount', money(r.amount)),
                deleteButton(title, `確定要刪除「${title}」${money(r.amount)} 嗎？刪掉就不能復原。`,
                    () => run('deleteRecord', { recordId: r.id }, '已刪除，金額已重算'))));
    }), '還沒有紀錄。', 'li');

    $('add-member-panel').hidden = members.length >= 2;
    fill($('member-manage-list'), members.map(m => el('li', 'member-manage-item',
        el('div', 'member-name-display', icon('fa-user'), ' ' + m.name),
        records.length ? '' : deleteButton(m.name, `確定要刪除 ${m.name} 嗎？`,
            () => run('deleteMember', { memberId: m.id }, `已刪除 ${m.name}`)))), '還沒有成員。', 'li');

    renderPayers(resetForms ? '' : selectedPayer());
}

function deleteButton(name, question, action) {
    const button = el('button', 'btn btn-danger-outline btn-delete', icon('fa-trash'));
    button.setAttribute('aria-label', '刪除 ' + name);
    button.addEventListener('click', () => { if (confirm(question)) action(); });
    return button;
}

function selectedPayer() {
    const input = document.querySelector('input[name=payer]:checked');
    return input ? input.value : '';
}

function renderPayers(selected) {
    fill($('payer-options'), state.members.map(m => {
        const input = el('input');
        Object.assign(input, { type: 'radio', name: 'payer', value: m.id, checked: m.id === selected });
        return el('label', 'payer-option', input, el('span', '', m.name));
    }), '請先到「成員」新增兩個人。');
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
    const payerId = selectedPayer();
    const amount = Number($('expense-amount').value);
    if (!payerId) {
        showToast('請選擇誰出錢', 'error');
        return;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
        showToast('金額必須是大於 0 的整數', 'error');
        return;
    }
    const name = state.members.find(m => m.id === payerId).name;
    if (await submit('addExpense', { payerId, amount, title: $('expense-title').value.trim() }, `已記下 ${name} 出 ${money(amount)}`)) {
        $('expense-amount').value = '';
        $('expense-title').value = '';
        switchView('dashboard');
    }
}

function submitSettle() {
    const d = state.debt;
    if (d && confirm(`確定 ${d.from} 已經給 ${d.to} ${money(d.amount)} 了嗎？`)) {
        submit('settle', { fromId: d.fromId, amount: d.amount }, '已結清');
    }
}

async function submitMember() {
    const name = $('new-member-name').value.trim();
    if (!name) {
        showToast('請輸入名字', 'error');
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
$('btn-settle').addEventListener('click', submitSettle);
$('btn-add-member').addEventListener('click', submitMember);
$('new-member-name').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) submitMember(); // 注音選字按 Enter 時不送出
});
$('login-screen').addEventListener('submit', e => {
    e.preventDefault();
    if (!$('passcode-field').hidden) passcode = $('passcode').value.trim();
    $('passcode').value = '';
    login();
});

login();
