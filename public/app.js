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
  renderRewards(latest.score);
  renderNutrition();
  renderActivity();
  renderChart(history);

  const scratchpad = state.notes.find((n) => n.id === 'scratchpad');
  if (scratchpad && document.activeElement !== el('notepad')) {
    el('notepad').value = scratchpad.content || '';
  }

  if (document.activeElement !== el('emailInput')) {
    el('emailInput').value = state.settings?.emailTo || '';
  }

  if (state.profile) {
    if (document.activeElement !== el('profileName')) el('profileName').value = state.profile.name || '';
    if (document.activeElement !== el('profileGoal')) el('profileGoal').value = state.profile.goal || '';
    if (document.activeElement !== el('profileBio')) el('profileBio').value = state.profile.bio || '';
    renderWeeklyScheduleEditor(state.profile.weeklySchedule || {});
    if (document.activeElement !== el('targetCalories')) el('targetCalories').value = state.profile.targetCalories || 2000;
    if (document.activeElement !== el('targetProtein')) el('targetProtein').value = state.profile.targetProtein || 120;
    if (document.activeElement !== el('targetCarbs')) el('targetCarbs').value = state.profile.targetCarbs || 250;
    if (document.activeElement !== el('targetFat')) el('targetFat').value = state.profile.targetFat || 65;
    if (document.activeElement !== el('targetFiber')) el('targetFiber').value = state.profile.targetFiber || 30;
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
  const res = await fetch(`/api/tasks/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  const data = await res.json();
  if (data.newlyUnlocked?.length) {
    for (const r of data.newlyUnlocked) {
      const msg = `Congratulations! You hit ${r.targetScore} momentum—you can buy "${r.title}"!`;
      setStatus(msg);
      if (swRegistration?.showNotification && Notification.permission === 'granted') {
        swRegistration.showNotification('Reward Unlocked!', { body: msg, icon: '/icon.svg' });
      }
    }
  }
  await fetchState();
}

function renderRewards(currentScore) {
  const list = el('rewardList');
  list.innerHTML = '';
  const rewards = state.rewards || [];
  if (!rewards.length) {
    const empty = document.createElement('li');
    empty.className = 'hint';
    empty.textContent = 'No rewards added yet. Add something you want to buy above!';
    list.appendChild(empty);
    return;
  }

  for (const r of rewards) {
    const li = document.createElement('li');
    li.className = `task-item ${r.unlocked ? 'done' : ''}`;

    const title = document.createElement('span');
    title.className = 'task-title';
    const pct = Math.min(100, Math.round((currentScore / r.targetScore) * 100));
    title.textContent = r.unlocked
      ? `${r.title} — Unlocked! (${currentScore}/${r.targetScore} momentum)`
      : `${r.title} — ${currentScore}/${r.targetScore} momentum (${pct}%)`;

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    if (r.unlocked) {
      const claimBtn = document.createElement('button');
      claimBtn.className = 'btn btn-outline btn-sm';
      claimBtn.textContent = r.claimed ? 'Bought ✓' : 'Mark Bought';
      claimBtn.onclick = async () => {
        await fetch(`/api/rewards/${r.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ claimed: !r.claimed })
        });
        await fetchState();
      };
      actions.appendChild(claimBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-outline btn-sm';
    delBtn.textContent = '×';
    delBtn.onclick = async () => {
      await fetch(`/api/rewards/${r.id}`, { method: 'DELETE' });
      await fetchState();
    };
    actions.appendChild(delBtn);

    li.append(title, actions);
    list.appendChild(li);
  }
}

el('rewardForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const titleInput = el('rewardTitleInput');
  const targetInput = el('rewardTargetInput');
  const title = titleInput.value.trim();
  const targetScore = Number(targetInput.value);
  if (!title || !targetScore) return;
  titleInput.value = '';
  targetInput.value = '';
  await fetch('/api/rewards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, targetScore })
  });
  await fetchState();
});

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

  const quotes = [
    'Small daily improvements over time lead to stunning results.',
    'Discipline is choosing between what you want now and what you want most.',
    'Focus on progress, not perfection.',
    'Consistency compounds—one completed task at a time.'
  ];
  const quote = quotes[Math.floor(Math.random() * quotes.length)];
  const pending = (state?.tasks || []).filter((t) => t.status === 'pending');
  const taskLine = pending.length
    ? `You have ${pending.length} task(s) to complete today: ${pending[0].title}`
    : 'All tasks for today are complete!';

  if (swRegistration?.showNotification) {
    swRegistration.showNotification('Self-Dev Tracker', {
      body: `${taskLine}\n"${quote}"`,
      icon: '/icon.svg'
    });
  }
});

document.querySelectorAll('.nav-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const page = btn.dataset.page;
    document.querySelectorAll('.nav-pill').forEach((b) => b.classList.toggle('active', b === btn));
    ['home', 'nutrition', 'activity', 'rewards', 'profile'].forEach((p) => {
      el(`page-${p}`).classList.toggle('hidden', p !== page);
    });
  });
});

el('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  el('profileStatus').textContent = 'Saving...';
  await fetch('/api/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: el('profileName').value,
      goal: el('profileGoal').value,
      bio: el('profileBio').value,
      weeklySchedule: collectWeeklySchedule(),
      targetCalories: el('targetCalories').value,
      targetProtein: el('targetProtein').value,
      targetCarbs: el('targetCarbs').value,
      targetFat: el('targetFat').value,
      targetFiber: el('targetFiber').value
    })
  });
  el('profileStatus').textContent = 'Profile saved!';
  await fetchState();
});

function renderRing(containerId, label, current, target, unit, size = 104, color = '#16a34a') {
  const container = el(containerId);
  const pct = Math.min(100, Math.round((current / Math.max(1, target)) * 100));
  const r = size / 2 - 10;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;
  const strokeColor = current > target ? '#dc2626' : color;

  container.innerHTML = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="8" />
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="8"
        stroke-dasharray="${circ}" stroke-dashoffset="${offset}" stroke-linecap="round"
        transform="rotate(-90 ${size / 2} ${size / 2})" />
      <text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle" font-size="${size > 120 ? 20 : 14}" font-weight="700" fill="#0f172a">${pct}%</text>
    </svg>
    <div class="ring-label">${label}</div>
    <div class="ring-sub">${current} / ${target} ${unit}</div>
  `;
}

function renderNutrition() {
  const meals = state.meals || [];
  const p = state.profile || {};
  const todayMeals = meals.filter((m) => m.date === state.today);
  const totals = todayMeals.reduce(
    (acc, m) => ({
      cal: acc.cal + (m.calories || 0),
      pro: acc.pro + (m.protein || 0),
      carb: acc.carb + (m.carbs || 0),
      fat: acc.fat + (m.fat || 0),
      fib: acc.fib + (m.fiber || 0)
    }),
    { cal: 0, pro: 0, carb: 0, fat: 0, fib: 0 }
  );

  el('nutritionTotals').textContent = `Today: ${totals.cal} / ${p.targetCalories || 2000} kcal`;
  renderRing('ring-calories', 'Calories', totals.cal, p.targetCalories || 2000, 'kcal', 148, '#16a34a');
  renderRing('ring-protein', 'Protein', totals.pro, p.targetProtein || 120, 'g', 100, '#16a34a');
  renderRing('ring-carbs', 'Carbs', totals.carb, p.targetCarbs || 250, 'g', 100, '#16a34a');
  renderRing('ring-fat', 'Fats', totals.fat, p.targetFat || 65, 'g', 100, '#16a34a');
  renderRing('ring-fiber', 'Fiber', totals.fib, p.targetFiber || 30, 'g', 100, '#16a34a');

  const list = el('mealList');
  list.innerHTML = '';
  if (!todayMeals.length) {
    const empty = document.createElement('li');
    empty.className = 'hint';
    empty.textContent = 'No meals logged today yet.';
    list.appendChild(empty);
  } else {
    for (const m of todayMeals) {
      const li = document.createElement('li');
      li.className = 'task-item';
      const title = document.createElement('span');
      title.className = 'task-title';
      title.textContent = `${m.food} — ${m.calories} kcal · ${m.protein}g P · ${m.carbs}g C · ${m.fat || 0}g F · ${m.fiber || 0}g Fib`;
      const del = document.createElement('button');
      del.className = 'btn btn-outline btn-sm';
      del.textContent = '×';
      del.onclick = async () => {
        await fetch(`/api/nutrition/${m.id}`, { method: 'DELETE' });
        await fetchState();
      };
      li.append(title, del);
      list.appendChild(li);
    }
  }

  const histList = el('mealHistoryList');
  histList.innerHTML = '';
  const byDate = {};
  for (const m of meals) {
    if (!byDate[m.date]) byDate[m.date] = { cal: 0, pro: 0, carb: 0, fat: 0, fib: 0, count: 0 };
    byDate[m.date].cal += m.calories || 0;
    byDate[m.date].pro += m.protein || 0;
    byDate[m.date].carb += m.carbs || 0;
    byDate[m.date].fat += m.fat || 0;
    byDate[m.date].fib += m.fiber || 0;
    byDate[m.date].count++;
  }

  const datesAsc = Object.keys(byDate).sort().slice(-activityRangeDays);
  const nSvg = el('nutritionChart');
  nSvg.innerHTML = '';
  if (datesAsc.length) {
    const w = 640, h = 220, padX = 28, padY = 24;
    const cals = datesAsc.map((d) => byDate[d].cal);
    const maxC = Math.max(p.targetCalories || 2000, ...cals, 100);
    const pts = datesAsc.map((d, i) => {
      const x = datesAsc.length === 1 ? w / 2 : padX + (i / (datesAsc.length - 1)) * (w - padX * 2);
      const y = h - padY - (byDate[d].cal / maxC) * (h - padY * 2);
      return { x, y, date: d, cal: byDate[d].cal };
    });
    const ns = 'http://www.w3.org/2000/svg';
    const poly = document.createElementNS(ns, 'polyline');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', '#16a34a');
    poly.setAttribute('stroke-width', '3');
    poly.setAttribute('points', pts.map((pt) => `${pt.x},${pt.y}`).join(' '));
    nSvg.appendChild(poly);
    for (const pt of pts) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', pt.x);
      c.setAttribute('cy', pt.y);
      c.setAttribute('r', '5');
      c.setAttribute('fill', pt.cal > (p.targetCalories || 2000) ? '#dc2626' : '#16a34a');
      nSvg.appendChild(c);
    }
  }

  const datesDesc = [...datesAsc].reverse();
  for (const d of datesDesc) {
    const h = byDate[d];
    const li = document.createElement('li');
    li.className = 'task-item';
    li.textContent = `${d}: ${h.cal} kcal · ${h.pro}g P · ${h.carb}g C · ${h.fat}g F · ${h.fib}g Fib (${h.count} meals)`;
    histList.appendChild(li);
  }
}

el('nutritionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = el('foodInput');
  const amountInput = el('foodAmount');
  const unitSelect = el('foodUnit');
  const item = input.value.trim();
  const amount = amountInput.value.trim();
  const unit = unitSelect.value;
  if (!item || !amount) return;

  const food = `${amount} ${unit} of ${item}`;
  el('logMealBtn').disabled = true;
  el('logMealBtn').textContent = 'Calculating...';
  try {
    const res = await fetch('/api/nutrition/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ food })
    });
    const data = await res.json();
    if (!res.ok) setStatus(data.error || 'Could not log meal.');
    else {
      input.value = '';
      amountInput.value = '';
    }
    await fetchState();
  } finally {
    el('logMealBtn').disabled = false;
    el('logMealBtn').textContent = 'Log Meal';
  }
});

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function renderWeeklyScheduleEditor(schedule) {
  const container = el('weeklyScheduleEditor');
  if (!container || container.dataset.rendered) return;
  container.dataset.rendered = '1';
  for (const day of DAYS) {
    const dData = schedule[day] || { label: '', exercises: '' };
    const exList = (dData.exercises || '').split(',').map((s) => s.trim()).filter(Boolean);

    const card = document.createElement('div');
    card.style.cssText = 'border:1px solid var(--border); border-radius:10px; padding:0.65rem; background:var(--surface); display:flex; flex-direction:column; gap:0.45rem;';

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap;';
    topRow.innerHTML = `
      <strong style="width:95px; font-size:0.88rem;">${day}</strong>
      <input type="text" data-day="${day}" data-field="label" placeholder="Split (e.g. Push Day)" value="${dData.label || ''}" style="flex:1; min-width:130px;" />
      <input type="text" data-day="${day}" data-field="add-ex" placeholder="Add exercise (e.g. Shoulder Press)" style="flex:1; min-width:160px;" />
      <button type="button" class="btn btn-outline btn-sm" data-day="${day}" data-action="add-ex">+</button>
    `;

    const chipsWrap = document.createElement('div');
    chipsWrap.dataset.day = day;
    chipsWrap.dataset.field = 'chips';
    chipsWrap.style.cssText = 'display:flex; flex-wrap:wrap; gap:0.35rem;';

    const addChip = (name) => {
      if (!name) return;
      const chip = document.createElement('span');
      chip.className = 'legend-chip';
      chip.dataset.ex = name;
      chip.style.cssText = 'display:inline-flex; align-items:center; gap:0.35rem; background:#fff;';
      chip.innerHTML = `${name} <button type="button" style="border:none; background:none; cursor:pointer; color:var(--red); font-weight:700; padding:0;">×</button>`;
      chip.querySelector('button').onclick = () => chip.remove();
      chipsWrap.appendChild(chip);
    };

    exList.forEach(addChip);

    const addInput = topRow.querySelector(`[data-field="add-ex"]`);
    const addBtn = topRow.querySelector(`[data-action="add-ex"]`);
    const handleAdd = () => {
      const val = addInput.value.trim();
      if (!val) return;
      addChip(val);
      addInput.value = '';
    };
    addBtn.onclick = handleAdd;
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAdd();
      }
    });

    card.append(topRow, chipsWrap);
    container.appendChild(card);
  }
}

function collectWeeklySchedule() {
  const out = {};
  for (const day of DAYS) {
    const label = document.querySelector(`[data-day="${day}"][data-field="label"]`)?.value.trim() || '';
    const chips = [...document.querySelectorAll(`[data-day="${day}"][data-field="chips"] [data-ex]`)];
    const exercises = chips.map((c) => c.dataset.ex).join(', ');
    out[day] = { label, exercises };
  }
  return out;
}

let activityRangeDays = 7;
let extraTodayExercises = [];
let hiddenTodayExercises = new Set();

function renderActivity() {
  const workouts = state.workouts || [];
  const dayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  const dayPlan = state.profile?.weeklySchedule?.[dayName] || { label: '', exercises: '' };
  const plannedExercises = (dayPlan.exercises || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  el('activityPlanPreview').textContent = plannedExercises.length
    ? `Today is ${dayName}${dayPlan.label ? ` — ${dayPlan.label}` : ''}`
    : `Today is ${dayName}: No workouts scheduled yet. Add your ${dayName} split & exercises in Profile!`;

  const todayWorkouts = workouts.filter((w) => w.date === state.today);
  const totalVol = todayWorkouts.reduce((s, w) => s + (w.volume || 0), 0);
  const totalSets = todayWorkouts.reduce((s, w) => s + (w.sets || 1), 0);
  el('activitySummary').textContent = `Today: ${totalSets} sets · ${totalVol} kg vol`;

  const list = el('activityList');
  list.innerHTML = '';

  const allExercises = [...new Set([...plannedExercises, ...extraTodayExercises, ...todayWorkouts.map((w) => w.exercise)])]
    .filter((ex) => !hiddenTodayExercises.has(ex.toLowerCase()));

  const statsDiv = document.createElement('div');
  statsDiv.className = 'hevy-stats';
  statsDiv.innerHTML = `
    <div class="hevy-stat"><div class="hevy-stat-label">Today's Volume</div><div class="hevy-stat-val">${totalVol} kg</div></div>
    <div class="hevy-stat"><div class="hevy-stat-label">Total Sets</div><div class="hevy-stat-val">${totalSets}</div></div>
    <div class="hevy-stat"><div class="hevy-stat-label">Exercises</div><div class="hevy-stat-val">${allExercises.length}</div></div>
  `;
  list.appendChild(statsDiv);

  for (const exName of allExercises) {
    const todaySets = todayWorkouts.filter((w) => w.exercise.toLowerCase() === exName.toLowerCase());
    const prevSets = workouts
      .filter((w) => w.date < state.today && w.exercise.toLowerCase() === exName.toLowerCase())
      .sort((a, b) => b.date.localeCompare(a.date));
    const prevBest = prevSets[0] ? `${prevSets[0].weight} kg × ${prevSets[0].reps}` : '—';

    const card = document.createElement('div');
    card.className = 'hevy-exercise-card';
    const header = document.createElement('div');
    header.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:0.45rem;';
    header.innerHTML = `<span class="hevy-exercise-title" style="margin:0;">${exName}</span>`;
    const removeBtn = document.createElement('button');
    removeBtn.className = 'btn btn-outline btn-sm';
    removeBtn.textContent = '−';
    removeBtn.title = 'Remove exercise from today';
    removeBtn.onclick = () => {
      hiddenTodayExercises.add(exName.toLowerCase());
      renderActivity();
    };
    header.appendChild(removeBtn);
    card.appendChild(header);

    const table = document.createElement('table');
    table.className = 'hevy-table';
    table.innerHTML = `<thead><tr><th>SET</th><th>PREVIOUS</th><th>KG</th><th>REPS</th><th></th></tr></thead>`;
    const tbody = document.createElement('tbody');

    todaySets.forEach((w, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${idx + 1}</td><td>${prevBest}</td><td>${w.weight}</td><td>${w.reps}</td>`;
      const tdDel = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'btn btn-outline btn-sm';
      del.textContent = '×';
      del.onclick = async () => {
        await fetch(`/api/activity/${w.id}`, { method: 'DELETE' });
        await fetchState();
      };
      tdDel.appendChild(del);
      tr.appendChild(tdDel);
      tbody.appendChild(tr);
    });

    const addRow = document.createElement('tr');
    addRow.innerHTML = `
      <td>+</td>
      <td>${prevBest}</td>
      <td><input type="number" class="inline-kg" placeholder="kg" min="0" step="0.5" style="width:70px; padding:0.25rem 0.4rem;" /></td>
      <td><input type="number" class="inline-reps" placeholder="reps" min="1" style="width:70px; padding:0.25rem 0.4rem;" /></td>
      <td><button type="button" class="btn btn-primary btn-sm inline-log">✓</button></td>
    `;
    addRow.querySelector('.inline-log').onclick = async () => {
      const weight = addRow.querySelector('.inline-kg').value || 0;
      const reps = addRow.querySelector('.inline-reps').value;
      if (!reps) return;
      await fetch('/api/activity/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exercise: exName, weight, reps, sets: 1 })
      });
      await fetchState();
    };
    tbody.appendChild(addRow);

    table.appendChild(tbody);
    card.appendChild(table);
    list.appendChild(card);
  }

  const byDate = {};
  for (const w of workouts) {
    byDate[w.date] = (byDate[w.date] || 0) + (w.volume || 0);
  }
  const datesAsc = Object.keys(byDate).sort().slice(-activityRangeDays);
  const svg = el('activityChart');
  svg.innerHTML = '';
  if (!datesAsc.length) return;

  const w = 640, h = 220, padX = 28, padY = 24;
  const vols = datesAsc.map((d) => byDate[d]);
  const maxV = Math.max(...vols, 10);
  const pts = datesAsc.map((d, i) => {
    const x = datesAsc.length === 1 ? w / 2 : padX + (i / (datesAsc.length - 1)) * (w - padX * 2);
    const y = h - padY - (byDate[d] / maxV) * (h - padY * 2);
    const prevVol = i > 0 ? byDate[datesAsc[i - 1]] : 0;
    return { x, y, date: d, vol: byDate[d], increased: byDate[d] > prevVol };
  });

  const ns = 'http://www.w3.org/2000/svg';
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('fill', 'none');
  poly.setAttribute('stroke', '#16a34a');
  poly.setAttribute('stroke-width', '3');
  poly.setAttribute('points', pts.map((pt) => `${pt.x},${pt.y}`).join(' '));
  svg.appendChild(poly);

  for (const pt of pts) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', pt.x);
    c.setAttribute('cy', pt.y);
    c.setAttribute('r', '5');
    c.setAttribute('fill', pt.increased ? '#16a34a' : '#dc2626');
    svg.appendChild(c);
  }
}

el('quickAddExerciseBtn').addEventListener('click', () => {
  const input = el('quickAddExerciseInput');
  const name = input.value.trim();
  if (!name) return;
  hiddenTodayExercises.delete(name.toLowerCase());
  if (!extraTodayExercises.some((e) => e.toLowerCase() === name.toLowerCase())) {
    extraTodayExercises.push(name);
  }
  input.value = '';
  renderActivity();
});

el('actRangeWeek').addEventListener('click', () => {
  activityRangeDays = 7;
  renderActivity();
});

el('actRangeMonth').addEventListener('click', () => {
  activityRangeDays = 30;
  renderActivity();
});

el('syncHevyBtn').addEventListener('click', async () => {
  el('syncHevyBtn').disabled = true;
  el('syncHevyBtn').textContent = 'Syncing...';
  try {
    const res = await fetch('/api/activity/sync-hevy', { method: 'POST' });
    const data = await res.json();
    setStatus(res.ok ? `Synced ${data.added} Hevy set(s)!` : (data.error || 'Hevy sync failed.'));
    await fetchState();
  } finally {
    el('syncHevyBtn').disabled = false;
    el('syncHevyBtn').textContent = 'Sync Hevy';
  }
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

async function askCoach(message, speakReply = false) {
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
  const replyText = data.reply || data.error || 'No response.';

  if (data.actionsApplied) {
    await fetchState();
  }

  const botP = document.createElement('p');
  botP.className = 'coach-msg';
  botP.innerHTML = `<strong>Coach:</strong> `;
  botP.appendChild(document.createTextNode(replyText));
  log.appendChild(botP);
  log.scrollTop = log.scrollHeight;

  if (speakReply && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(replyText);
    utterance.onend = () => {
      if (liveVoiceActive && recognition) {
        try { recognition.start(); } catch {}
      }
    };
    window.speechSynthesis.speak(utterance);
  }
}

el('coachForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = el('coachInput');
  const message = input.value.trim();
  if (!message) return;
  input.value = '';
  await askCoach(message, false);
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let liveVoiceActive = false;
let speechSilenceTimer = null;
let pendingTranscript = '';

if (SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.lang = 'en-US';
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    let full = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      full += event.results[i][0].transcript;
    }
    pendingTranscript = full.trim();
    if (!pendingTranscript) return;

    clearTimeout(speechSilenceTimer);
    speechSilenceTimer = setTimeout(async () => {
      const toSend = pendingTranscript;
      pendingTranscript = '';
      if (toSend) {
        try { recognition.stop(); } catch {}
        await askCoach(toSend, true);
      }
    }, 1500);
  };

  recognition.onerror = (event) => {
    if (event.error === 'no-speech' && liveVoiceActive) {
      return;
    }
    liveVoiceActive = false;
    el('coachMicBtn').textContent = 'Speak Live';
    setStatus(`Voice error: ${event.error}`);
  };

  recognition.onend = () => {
    if (liveVoiceActive && !window.speechSynthesis?.speaking) {
      try { recognition.start(); } catch {}
    }
  };
} else {
  el('coachMicBtn').disabled = true;
  el('coachMicBtn').textContent = 'Voice Unsupported';
}

el('coachMicBtn').addEventListener('click', () => {
  if (!recognition) return;
  if (liveVoiceActive) {
    liveVoiceActive = false;
    recognition.stop();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    el('coachMicBtn').textContent = 'Speak Live';
  } else {
    liveVoiceActive = true;
    el('coachMicBtn').textContent = 'Stop Live';
    recognition.start();
  }
});

(async function init() {
  if ('serviceWorker' in navigator) {
    swRegistration = await navigator.serviceWorker.register('/sw.js');
    await updatePushButton();
  }
  await fetchState();
})();
