let state = null;
let swRegistration = null;
let noteSaveTimer = null;

const el = (id) => document.getElementById(id);

function setStatus(msg) {
  el('statusMsg').textContent = msg;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function fetchState() {
  const res = await fetch('/api/state');
  state = await res.json();
  render();
}

function render() {
  if (!state) return;

  el('todayLabel').textContent = `Today: ${state.today}`;
  const history = state.scoreHistory || [];
  const latest = history[history.length - 1] || { score: 0, delta: 0 };

  el('currentScore').textContent = latest.score;
  const deltaEl = el('currentDelta');
  const sign = latest.delta > 0 ? '+' : '';
  deltaEl.textContent = `${sign}${latest.delta}`;
  deltaEl.className = `score-delta ${latest.delta >= 0 ? 'up' : 'down'}`;

  const doneCount = state.tasks.filter((t) => t.status === 'done').length;
  el('taskSummary').textContent = `${doneCount} / ${state.tasks.length} done`;

  renderTasks();
  renderChart(history);

  const scratchpad = state.notes.find((n) => n.id === 'scratchpad');
  if (scratchpad && document.activeElement !== el('notepad')) {
    el('notepad').value = scratchpad.content || '';
  }

  if (document.activeElement !== el('emailInput')) {
    el('emailInput').value = state.settings?.emailTo || '';
  }

  el('smtpBadge').textContent = state.emailConfigured
    ? 'SMTP Configured'
    : 'Configure SMTP in .env to send emails';
}

function renderTasks() {
  const list = el('taskList');
  list.innerHTML = '';

  if (!state.tasks.length) {
    const empty = document.createElement('li');
    empty.className = 'hint';
    empty.textContent = 'No tasks for today yet. Add one above!';
    list.appendChild(empty);
    return;
  }

  for (const task of state.tasks) {
    const li = document.createElement('li');
    li.className = `task-item ${task.status}`;

    const title = document.createElement('span');
    title.className = 'task-title';
    title.textContent = task.title;

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const doneBtn = document.createElement('button');
    doneBtn.className = 'btn btn-outline btn-sm';
    doneBtn.textContent = task.status === 'done' ? 'Undo' : 'Done';
    doneBtn.onclick = () => updateTask(task.id, task.status === 'done' ? 'pending' : 'done');

    const skipBtn = document.createElement('button');
    skipBtn.className = 'btn btn-outline btn-sm';
    skipBtn.textContent = task.status === 'skipped' ? 'Unskip' : 'Skip';
    skipBtn.onclick = () => updateTask(task.id, task.status === 'skipped' ? 'pending' : 'skipped');

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-outline btn-sm';
    delBtn.textContent = '×';
    delBtn.onclick = () => deleteTask(task.id);

    actions.append(doneBtn, skipBtn, delBtn);
    li.append(title, actions);
    list.appendChild(li);
  }
}

function renderChart(history) {
  const svg = el('momentumChart');
  const legend = el('chartLegend');
  svg.innerHTML = '';
  legend.innerHTML = '';

  if (!history.length) return;

  const w = 640;
  const h = 220;
  const padX = 28;
  const padY = 24;

  const scores = history.map((d) => d.score);
  const minS = Math.max(0, Math.min(...scores) - 10);
  const maxS = Math.max(minS + 20, Math.max(...scores) + 10);

  const points = history.map((d, i) => {
    const x = history.length === 1
      ? w / 2
      : padX + (i / (history.length - 1)) * (w - padX * 2);
    const y = h - padY - ((d.score - minS) / (maxS - minS)) * (h - padY * 2);
    return { x, y, ...d };
  });

  const ns = 'http://www.w3.org/2000/svg';

  const polyline = document.createElementNS(ns, 'polyline');
  polyline.setAttribute('fill', 'none');
  polyline.setAttribute('stroke', '#16a34a');
  polyline.setAttribute('stroke-width', '3');
  polyline.setAttribute('stroke-linecap', 'round');
  polyline.setAttribute('stroke-linejoin', 'round');
  polyline.setAttribute('points', points.map((p) => `${p.x},${p.y}`).join(' '));
  svg.appendChild(polyline);

  for (const p of points) {
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', p.x);
    circle.setAttribute('cy', p.y);
    circle.setAttribute('r', '5');
    circle.setAttribute('fill', p.delta >= 0 ? '#16a34a' : '#dc2626');
    svg.appendChild(circle);

    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', p.x);
    label.setAttribute('y', p.y - 10);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('fill', '#334155');
    label.setAttribute('font-size', '11');
    label.textContent = p.score;
    svg.appendChild(label);

    const chip = document.createElement('span');
    chip.className = 'legend-chip';
    const sign = p.delta > 0 ? '+' : '';
    chip.textContent = `${p.date.slice(5)}: ${p.score} (${sign}${p.delta})`;
    legend.appendChild(chip);
  }
}

async function updateTask(id, status) {
  await fetch(`/api/tasks/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  await fetchState();
}

async function deleteTask(id) {
  await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
  await fetchState();
}

el('taskForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = el('taskInput');
  const title = input.value.trim();
  if (!title) return;
  input.value = '';
  await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title })
  });
  await fetchState();
});

el('notepad').addEventListener('input', () => {
  el('noteStatus').textContent = 'Saving...';
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(async () => {
    await fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'scratchpad',
        content: el('notepad').value
      })
    });
    el('noteStatus').textContent = 'Saved';
  }, 400);
});

async function updatePushButton() {
  if (!swRegistration || !('PushManager' in window)) {
    el('pushToggleBtn').textContent = 'Push Unsupported';
    el('pushToggleBtn').disabled = true;
    return;
  }
  const sub = await swRegistration.pushManager.getSubscription();
  el('pushToggleBtn').textContent = sub ? 'Push On (Disable)' : 'Enable Push';
}

el('pushToggleBtn').addEventListener('click', async () => {
  if (!swRegistration) return;
  const existing = await swRegistration.pushManager.getSubscription();
  if (existing) {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: existing.endpoint })
    });
    await existing.unsubscribe();
    setStatus('Push notifications disabled.');
    await updatePushButton();
    return;
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    setStatus('Notification permission denied in browser.');
    return;
  }

  const { publicKey } = await (await fetch('/api/push/public-key')).json();
  const sub = await swRegistration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey)
  });

  await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub)
  });
  setStatus('Push notifications enabled on this device!');
  await updatePushButton();
});

el('saveEmailBtn').addEventListener('click', async () => {
  const emailTo = el('emailInput').value.trim();
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailTo })
  });
  setStatus(`Saved notification email: ${emailTo || '(cleared)'}`);
});

el('testEmailBtn').addEventListener('click', async () => {
  const to = el('emailInput').value.trim();
  const res = await fetch('/api/email/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to })
  });
  const data = await res.json();
  setStatus(data.message || 'Email request completed.');
});

el('testPushBtn').addEventListener('click', async () => {
  const res = await fetch('/api/push/test', { method: 'POST' });
  const data = await res.json();
  setStatus(data.message || 'Push request completed.');
});

el('coachForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = el('coachInput');
  const message = input.value.trim();
  if (!message) return;
  input.value = '';

  const log = el('coachLog');
  const userP = document.createElement('p');
  userP.className = 'coach-msg user';
  userP.innerHTML = `<strong>You:</strong> `;
  userP.appendChild(document.createTextNode(message));
  log.appendChild(userP);

  const res = await fetch('/api/ai/coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message })
  });
  const data = await res.json();

  const botP = document.createElement('p');
  botP.className = 'coach-msg';
  botP.innerHTML = `<strong>Coach:</strong> `;
  botP.appendChild(document.createTextNode(data.reply || data.error || 'No response.'));
  log.appendChild(botP);
  log.scrollTop = log.scrollHeight;
});

(async function init() {
  if ('serviceWorker' in navigator) {
    swRegistration = await navigator.serviceWorker.register('/sw.js');
    await updatePushButton();
  }
  await fetchState();
})();
