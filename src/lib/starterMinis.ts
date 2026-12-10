import type { KovaMini } from './types';

export function createStarterMinis(nowIso: string): KovaMini[] {
  return [
    {
      id: 'mini_focus_pomodoro',
      name: 'Deep Focus Pomodoro',
      description: 'Interactive sprint timer with custom focus/break durations, live progress ring, and session counter.',
      category: 'productivity',
      prompt: 'Build an interactive Pomodoro focus timer with customizable work and break minutes, session log, and audio chime.',
      pinned: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      html: `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Deep Focus Pomodoro</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAFC; color: #0F172A; padding: 24px; }
  .card { max-width: 460px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 24px; }
  .tabs { display: flex; gap: 8px; margin-bottom: 20px; }
  .tab { flex: 1; padding: 8px 12px; border: 1px solid #E2E8F0; border-radius: 8px; background: #F8FAFC; color: #475569; font-size: 13px; font-weight: 600; cursor: pointer; }
  .tab.active { background: #EFF6FF; color: #1D4ED8; border-color: #BFDBFE; }
  .timer { text-align: center; font-family: ui-monospace, monospace; font-size: 56px; font-weight: 700; letter-spacing: -0.04em; margin: 16px 0; color: #0F172A; }
  .bar-bg { height: 6px; background: #E2E8F0; border-radius: 99px; overflow: hidden; margin-bottom: 20px; }
  .bar-fill { height: 100%; background: #1D4ED8; width: 0%; transition: width 0.3s ease; }
  .controls { display: flex; gap: 10px; justify-content: center; margin-bottom: 20px; }
  .btn { padding: 10px 20px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid #CBD5E1; background: #FFFFFF; color: #0F172A; }
  .btn-primary { background: #1D4ED8; border-color: #1D4ED8; color: #FFFFFF; }
  .btn-primary:hover { background: #1E40AF; }
  .settings { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-top: 16px; border-top: 1px solid #E2E8F0; }
  label { display: block; font-size: 12px; color: #475569; margin-bottom: 4px; font-weight: 500; }
  input[type="number"] { width: 100%; padding: 8px 10px; border: 1px solid #CBD5E1; border-radius: 8px; font-size: 13px; }
  .log { margin-top: 16px; padding-top: 14px; border-top: 1px solid #E2E8F0; font-size: 12px; color: #64748B; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="card">
    <div class="tabs">
      <button class="tab active" id="tab-work" type="button">Focus Sprint</button>
      <button class="tab" id="tab-break" type="button">Short Break</button>
    </div>
    <div class="timer" id="display">25:00</div>
    <div class="bar-bg"><div class="bar-fill" id="progress"></div></div>
    <div class="controls">
      <button class="btn btn-primary" id="toggle" type="button">Start Focus</button>
      <button class="btn" id="reset" type="button">Reset</button>
    </div>
    <div class="settings">
      <div>
        <label for="work-min">Focus (min)</label>
        <input id="work-min" type="number" min="1" max="90" value="25" />
      </div>
      <div>
        <label for="break-min">Break (min)</label>
        <input id="break-min" type="number" min="1" max="30" value="5" />
      </div>
    </div>
    <div class="log">
      <span id="mode-status">Ready for focus session</span>
      <strong id="completed">0 sprints done</strong>
    </div>
  </div>
<script>
  let mode = 'work';
  let workSec = 25 * 60;
  let breakSec = 5 * 60;
  let remaining = workSec;
  let total = workSec;
  let timer = null;
  let doneCount = 0;

  const display = document.getElementById('display');
  const progress = document.getElementById('progress');
  const toggleBtn = document.getElementById('toggle');
  const resetBtn = document.getElementById('reset');
  const tabWork = document.getElementById('tab-work');
  const tabBreak = document.getElementById('tab-break');
  const workInput = document.getElementById('work-min');
  const breakInput = document.getElementById('break-min');
  const statusEl = document.getElementById('mode-status');
  const completedEl = document.getElementById('completed');

  function fmt(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function render() {
    display.textContent = fmt(remaining);
    const pct = total > 0 ? Math.min(100, Math.round(((total - remaining) / total) * 100)) : 0;
    progress.style.width = pct + '%';
    toggleBtn.textContent = timer ? 'Pause' : (mode === 'work' ? 'Start Focus' : 'Start Break');
    tabWork.classList.toggle('active', mode === 'work');
    tabBreak.classList.toggle('active', mode === 'break');
    completedEl.textContent = doneCount + (doneCount === 1 ? ' sprint done' : ' sprints done');
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function switchMode(next) {
    stop();
    mode = next;
    workSec = Math.max(1, Math.min(90, Number(workInput.value) || 25)) * 60;
    breakSec = Math.max(1, Math.min(30, Number(breakInput.value) || 5)) * 60;
    total = mode === 'work' ? workSec : breakSec;
    remaining = total;
    statusEl.textContent = mode === 'work' ? 'Ready for focus session' : 'Ready for short break';
    render();
  }

  toggleBtn.addEventListener('click', () => {
    if (timer) {
      stop();
      statusEl.textContent = 'Paused';
      render();
      return;
    }
    statusEl.textContent = mode === 'work' ? 'Focusing...' : 'Recharging...';
    timer = setInterval(() => {
      if (remaining > 0) {
        remaining--;
        render();
      } else {
        stop();
        if (mode === 'work') {
          doneCount++;
          statusEl.textContent = 'Focus sprint complete! Switch to break.';
        } else {
          statusEl.textContent = 'Break complete! Ready for next sprint.';
        }
        render();
      }
    }, 1000);
    render();
  });

  resetBtn.addEventListener('click', () => switchMode(mode));
  tabWork.addEventListener('click', () => switchMode('work'));
  tabBreak.addEventListener('click', () => switchMode('break'));
  workInput.addEventListener('change', () => { if (mode === 'work') switchMode('work'); });
  breakInput.addEventListener('change', () => { if (mode === 'break') switchMode('break'); });
  render();
</script>
</body>
</html>`,
    },
    {
      id: 'mini_saas_pricing',
      name: 'SaaS Unit Economics Calculator',
      description: 'Live revenue, gross margin, and payback calculator for AI and SaaS pricing tiers.',
      category: 'calculator',
      prompt: 'Build a SaaS & AI unit economics calculator with sliders for customers, price, token cost, and CAC.',
      pinned: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      html: `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>SaaS Unit Economics Calculator</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAFC; color: #0F172A; padding: 20px; }
  .wrap { max-width: 680px; margin: 0 auto; display: grid; gap: 16px; }
  .panel { background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; padding: 20px; }
  h1 { font-size: 16px; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
  .field label { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
  .field input[type="range"] { width: 100%; accent-color: #1D4ED8; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
  .kpi { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 14px; }
  .kpi-label { font-size: 11px; color: #64748B; margin-bottom: 4px; }
  .kpi-val { font-family: ui-monospace, monospace; font-size: 20px; font-weight: 700; color: #0F172A; }
  .good { color: #047857; }
  .warn { color: #B45309; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="panel">
      <h1>Inputs</h1>
      <div class="grid">
        <div class="field">
          <label><span>Active Paying Users</span><span id="v-users">500</span></label>
          <input id="users" type="range" min="10" max="5000" step="10" value="500" />
        </div>
        <div class="field">
          <label><span>Monthly Price ($/user)</span><span id="v-price">$29</span></label>
          <input id="price" type="range" min="5" max="199" step="1" value="29" />
        </div>
        <div class="field">
          <label><span>AI & Cloud Cost ($/user)</span><span id="v-cogs">$4.50</span></label>
          <input id="cogs" type="range" min="0.5" max="40" step="0.5" value="4.5" />
        </div>
        <div class="field">
          <label><span>Customer Acquisition Cost</span><span id="v-cac">$85</span></label>
          <input id="cac" type="range" min="10" max="500" step="5" value="85" />
        </div>
      </div>
    </div>
    <div class="panel">
      <h1>Live Unit Economics</h1>
      <div class="kpis">
        <div class="kpi"><div class="kpi-label">MRR</div><div class="kpi-val" id="k-mrr">$0</div></div>
        <div class="kpi"><div class="kpi-label">ARR</div><div class="kpi-val" id="k-arr">$0</div></div>
        <div class="kpi"><div class="kpi-label">Gross Margin</div><div class="kpi-val" id="k-margin">0%</div></div>
        <div class="kpi"><div class="kpi-label">CAC Payback</div><div class="kpi-val" id="k-payback">0 mo</div></div>
      </div>
    </div>
  </div>
<script>
  const els = ['users', 'price', 'cogs', 'cac'].map(id => document.getElementById(id));
  function fmtUsd(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function update() {
    const users = Number(document.getElementById('users').value);
    const price = Number(document.getElementById('price').value);
    const cogs = Number(document.getElementById('cogs').value);
    const cac = Number(document.getElementById('cac').value);

    document.getElementById('v-users').textContent = users.toLocaleString('en-US');
    document.getElementById('v-price').textContent = '$' + price;
    document.getElementById('v-cogs').textContent = '$' + cogs.toFixed(2);
    document.getElementById('v-cac').textContent = '$' + cac;

    const mrr = users * price;
    const grossPerUser = price - cogs;
    const margin = price > 0 ? (grossPerUser / price) * 100 : 0;
    const payback = grossPerUser > 0 ? cac / grossPerUser : 0;

    document.getElementById('k-mrr').textContent = fmtUsd(mrr);
    document.getElementById('k-arr').textContent = fmtUsd(mrr * 12);
    const mEl = document.getElementById('k-margin');
    mEl.textContent = margin.toFixed(1) + '%';
    mEl.className = 'kpi-val ' + (margin >= 70 ? 'good' : 'warn');
    document.getElementById('k-payback').textContent = grossPerUser > 0 ? payback.toFixed(1) + ' mo' : 'N/A';
  }
  els.forEach(el => el.addEventListener('input', update));
  update();
</script>
</body>
</html>`,
    },
    {
      id: 'mini_daily_habits',
      name: 'Daily Habit & Ritual Board',
      description: 'Quick interactive daily checklist to track rituals, add new habits, and see completion percentage.',
      category: 'productivity',
      prompt: 'Build a minimalist daily habit checklist mini-app with progress bar and add/remove controls.',
      pinned: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      html: `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Daily Habit Board</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, sans-serif; background: #F8FAFC; color: #0F172A; padding: 20px; }
  .card { max-width: 520px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 20px; }
  .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
  h1 { font-size: 16px; }
  .pct { font-family: ui-monospace, monospace; font-size: 13px; color: #1D4ED8; font-weight: 700; }
  .bar { height: 6px; background: #E2E8F0; border-radius: 99px; overflow: hidden; margin-bottom: 16px; }
  .bar > div { height: 100%; background: #1D4ED8; width: 0%; transition: width 0.2s; }
  form { display: flex; gap: 8px; margin-bottom: 14px; }
  input[type="text"] { flex: 1; padding: 8px 12px; border: 1px solid #CBD5E1; border-radius: 8px; font-size: 13px; }
  button.add { padding: 8px 14px; background: #1D4ED8; color: #FFFFFF; border: none; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
  ul { list-style: none; display: grid; gap: 8px; }
  li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid #E2E8F0; border-radius: 8px; }
  li label { display: flex; align-items: center; gap: 10px; font-size: 13px; cursor: pointer; flex: 1; }
  li.done span { text-decoration: line-through; color: #94A3B8; }
  button.del { background: transparent; border: none; color: #94A3B8; cursor: pointer; font-size: 12px; padding: 4px 6px; }
  button.del:hover { color: #DC2626; }
</style>
</head>
<body>
  <div class="card">
    <div class="head"><h1>Today's Rituals</h1><span class="pct" id="pct">0%</span></div>
    <div class="bar"><div id="fill"></div></div>
    <form id="form">
      <input id="input" type="text" placeholder="Add a daily habit..." />
      <button class="add" type="submit">Add</button>
    </form>
    <ul id="list"></ul>
  </div>
<script>
  let items = [
    { id: 1, text: 'Review top 3 Google Tasks before noon', done: true },
    { id: 2, text: 'Ship one focused code milestone', done: false },
    { id: 3, text: '20 minutes deep reading or exercise', done: false }
  ];
  const listEl = document.getElementById('list');
  const pctEl = document.getElementById('pct');
  const fillEl = document.getElementById('fill');
  const form = document.getElementById('form');
  const input = document.getElementById('input');

  function render() {
    listEl.textContent = '';
    const doneCount = items.filter(i => i.done).length;
    const pct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
    pctEl.textContent = doneCount + '/' + items.length + ' (' + pct + '%)';
    fillEl.style.width = pct + '%';

    items.forEach(item => {
      const li = document.createElement('li');
      if (item.done) li.className = 'done';
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.done;
      cb.addEventListener('change', () => { item.done = cb.checked; render(); });
      const span = document.createElement('span');
      span.textContent = item.text;
      label.appendChild(cb);
      label.appendChild(span);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = 'Remove';
      del.addEventListener('click', () => { items = items.filter(x => x.id !== item.id); render(); });

      li.appendChild(label);
      li.appendChild(del);
      listEl.appendChild(li);
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    items.unshift({ id: Date.now(), text: val, done: false });
    input.value = '';
    render();
  });
  render();
</script>
</body>
</html>`,
    },
  ];
}
