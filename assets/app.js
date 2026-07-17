/*
 * app.js — UI logic for the fitness tracker PWA.
 *
 * Feature parity with the reference project (local-first):
 *  - Body-part-based tracking (chest/shoulder/legs/back/abs)
 *  - Today overview + per-part split view (bottom nav + right quick buttons)
 *  - Exercise template reuse (last sets/reps/weight remembered)
 *  - Per-exercise cue notes (force focus / range / breathing)
 *  - Overload sets (extra sets that don't count toward completion %)
 *  - Weekly / monthly training-day stats + history calendar
 *  - Overnight reset after 02:00 archiving the previous day
 */
(function () {
  'use strict';

  const Store = window.FitnessStore;
  const PARTS = Store.BODY_PARTS;
  const PART_LABELS = {
    chest: '胸',
    shoulder: '肩',
    legs: '腿',
    back: '背',
    abs: '腹',
  };
  const VIEW_TITLES = { today: '今日训练', split: '分部位训练', stats: '训练统计' };
  // Each body part gets its own vivid gradient so the UI reads as colorful.
  const PART_COLORS = {
    chest: ['#ff6b6b', '#ff9e6d'], // warm coral
    shoulder: ['#feca57', '#ff9f43'], // amber
    legs: ['#54a0ff', '#5f27cd'], // blue → violet
    back: ['#1dd1a1', '#10ac84'], // teal
    abs: ['#ee5a9e', '#c44dff'], // pink → purple
  };
  const PART_EMOJI = { chest: '🏋️', shoulder: '🤸', legs: '🦵', back: '🔙', abs: '🔥' };
  const TARGET_SETS = 4; // default target sets per exercise
  const OVERLOAD_SETS = 2; // extra sets that don't affect completion

  // Seed exercises offered as quick templates per body part.
  const SEED = {
    chest: ['平板卧推', '上斜哑铃推举', '双杠臂屈伸'],
    shoulder: ['站姿推举', '侧平举', '面拉'],
    legs: ['深蹲', '腿举', '罗马尼亚硬拉'],
    back: ['引体向上', '杠铃划船', '高位下拉'],
    abs: ['卷腹', '悬垂举腿', '平板支撑'],
  };

  let data = null;
  let view = 'today'; // 'today' | 'split' | 'stats'
  let activePart = 'chest';

  // ---- date helpers -------------------------------------------------------
  function todayKey(d) {
    const dt = d || new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // The "training day" rolls over at 02:00, matching the reference app.
  function trainingDayKey(now) {
    const dt = now ? new Date(now) : new Date();
    if (dt.getHours() < 2) dt.setDate(dt.getDate() - 1);
    return todayKey(dt);
  }

  // ---- status indicator ---------------------------------------------------
  function setStatus(text, kind) {
    const el = document.getElementById('sync-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'sync-status ' + (kind || 'local');
  }

  async function persist() {
    setStatus('保存中…', 'pending');
    try {
      await Store.save(data);
      setStatus('已保存 · 本地', 'synced');
    } catch (e) {
      setStatus('保存失败', 'error');
      console.error(e);
    }
  }

  // ---- exercise model -----------------------------------------------------
  function makeSet() {
    return { reps: 10, weight: 20, done: false };
  }

  function makeExercise(name, part) {
    const tpl = findTemplate(name, part);
    const sets = [];
    for (let i = 0; i < TARGET_SETS; i++) {
      sets.push(tpl ? Object.assign(makeSet(), tpl.set, { done: false }) : makeSet());
    }
    return {
      id: uid(),
      name,
      part,
      note: tpl ? tpl.note || '' : '',
      sets,
      overload: [], // filled on demand
    };
  }

  // Templates persist the most recent set config + note per exercise name.
  function findTemplate(name, part) {
    const list = data.custom_exercises[part] || [];
    return list.find((t) => t.name === name);
  }

  function saveTemplate(ex) {
    const lastDoneSet =
      ex.sets.slice().reverse().find((s) => s.done) || ex.sets[ex.sets.length - 1];
    const tpl = {
      name: ex.name,
      note: ex.note,
      set: { reps: lastDoneSet.reps, weight: lastDoneSet.weight },
    };
    const list = data.custom_exercises[ex.part];
    const idx = list.findIndex((t) => t.name === ex.name);
    if (idx >= 0) list[idx] = tpl;
    else list.push(tpl);
  }

  function uid() {
    return 'x' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
  }

  // ---- completion math ----------------------------------------------------
  // Overload sets are intentionally excluded from the percentage.
  function partStats(part) {
    const list = data.exercises[part] || [];
    let total = 0;
    let done = 0;
    list.forEach((ex) => {
      ex.sets.forEach((s) => {
        total++;
        if (s.done) done++;
      });
    });
    return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function overallStats() {
    let total = 0;
    let done = 0;
    PARTS.forEach((p) => {
      const s = partStats(p);
      total += s.total;
      done += s.done;
    });
    return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  // ---- overnight reset ----------------------------------------------------
  function maybeOvernightReset() {
    const key = trainingDayKey();
    if (data.last_reset === key) return false;

    // Archive the previous day if it had any completed work.
    if (data.last_reset) {
      const prevOverall = overallStats();
      if (prevOverall.done > 0) {
        const parts = {};
        PARTS.forEach((p) => (parts[p] = partStats(p)));
        data.history.push({
          date: data.last_reset,
          parts,
          completed: prevOverall.done,
          total: prevOverall.total,
        });
      }
    }

    // Reset today's check-in state (keep exercise list & templates).
    PARTS.forEach((p) => {
      (data.exercises[p] || []).forEach((ex) => {
        ex.sets.forEach((s) => (s.done = false));
        ex.overload = [];
      });
    });
    data.last_reset = key;
    return true;
  }

  // ---- rendering ----------------------------------------------------------
  function render() {
    const title = document.getElementById('topbar-title');
    if (title) title.textContent = VIEW_TITLES[view] || '健身计划';

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });

    const quick = document.getElementById('quick-parts');
    quick.hidden = view !== 'split';
    if (view === 'split') renderQuickButtons();

    // Theme the whole app with the active part's gradient in split view.
    applyTheme(view === 'split' ? activePart : null);

    const root = document.getElementById('view-root');
    root.innerHTML = '';
    if (view === 'today') renderOverview(root);
    else if (view === 'split') renderPart(root);
    else renderStats(root);
    // Stagger children in on each (re)render for a lively feel.
    animateIn(root);
  }

  // Push the active part's colors into CSS custom properties.
  function applyTheme(part) {
    const el = document.querySelector('.app');
    if (!el) return;
    const c = PART_COLORS[part] || ['#7c5cff', '#4dd4ff'];
    el.style.setProperty('--c1', c[0]);
    el.style.setProperty('--c2', c[1]);
  }

  // Add a staggered entrance animation to direct children of a container.
  function animateIn(root) {
    const kids = Array.from(root.children);
    kids.forEach((el, i) => {
      el.classList.add('rise');
      el.style.animationDelay = Math.min(i * 45, 400) + 'ms';
      el.addEventListener(
        'animationend',
        () => {
          el.classList.remove('rise');
          el.style.animationDelay = '';
        },
        { once: true }
      );
    });
  }

  // Spawn a short-lived particle burst from an element's center. Particles
  // live in a fixed, pointer-transparent overlay so a re-render can't clip them.
  function burst(anchor) {
    if (typeof anchor.getBoundingClientRect !== 'function') return;
    const rect = anchor.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let layer = document.getElementById('fx-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'fx-layer';
      document.body.appendChild(layer);
    }
    const colors = (PART_COLORS[activePart] || ['#7c5cff', '#4dd4ff']).concat(['#fff', '#feca57']);
    const N = 14;
    for (let i = 0; i < N; i++) {
      const p = document.createElement('span');
      p.className = 'fx-dot';
      const ang = (Math.PI * 2 * i) / N + Math.random() * 0.5;
      const dist = 36 + Math.random() * 46;
      p.style.left = cx + 'px';
      p.style.top = cy + 'px';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
      p.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
      p.style.setProperty('--s', (0.6 + Math.random() * 0.8).toFixed(2));
      layer.appendChild(p);
      p.addEventListener('animationend', () => p.remove(), { once: true });
    }
  }

  function renderQuickButtons() {
    const wrap = document.getElementById('quick-parts');
    wrap.innerHTML = '';
    PARTS.forEach((p) => {
      const btn = document.createElement('button');
      btn.className = 'quick-btn' + (p === activePart ? ' active' : '');
      btn.textContent = PART_LABELS[p];
      btn.setAttribute('aria-label', p);
      btn.onclick = () => {
        activePart = p;
        render();
      };
      wrap.appendChild(btn);
    });
  }

  function renderOverview(root) {
    const o = overallStats();

    const header = document.createElement('div');
    header.className = 'overview-header';
    header.innerHTML = `
      <h2>今日总览</h2>
      <div class="big-pct" aria-live="polite">${o.pct}%</div>
      <div class="muted">${o.done}/${o.total} 组已完成</div>`;
    root.appendChild(header);

    PARTS.forEach((p) => {
      const s = partStats(p);
      const count = (data.exercises[p] || []).length;
      const c = PART_COLORS[p];
      const card = document.createElement('button');
      card.className = 'part-card';
      card.style.setProperty('--c1', c[0]);
      card.style.setProperty('--c2', c[1]);
      if (s.pct === 100 && s.total > 0) card.classList.add('done');
      card.onclick = () => {
        view = 'split';
        activePart = p;
        render();
      };
      card.innerHTML = `
        <div class="part-name"><span class="part-emoji">${PART_EMOJI[p]}</span>${PART_LABELS[p]} <span class="muted">${count} 个动作</span></div>
        <div class="bar"><span style="width:${s.pct}%"></span></div>
        <div class="part-pct">${s.pct}%</div>`;
      root.appendChild(card);
    });
  }

  function renderPart(root) {
    const part = activePart;
    const s = partStats(part);

    const head = document.createElement('div');
    head.className = 'part-head';
    head.innerHTML = `
      <h2>${PART_LABELS[part]}部训练 <span class="part-pct">${s.pct}%</span></h2>`;
    root.appendChild(head);

    // Template quick-add row (seed + previously used custom names).
    const tpls = SEED[part].concat(
      (data.custom_exercises[part] || [])
        .map((t) => t.name)
        .filter((n) => SEED[part].indexOf(n) === -1)
    );
    const addRow = document.createElement('div');
    addRow.className = 'add-row';
    tpls.forEach((name) => {
      const b = document.createElement('button');
      b.className = 'tpl-btn';
      b.textContent = '+ ' + name;
      b.onclick = () => {
        data.exercises[part].push(makeExercise(name, part));
        persist();
        render();
      };
      addRow.appendChild(b);
    });
    const custom = document.createElement('button');
    custom.className = 'tpl-btn custom';
    custom.textContent = '+ 自定义';
    custom.onclick = () => {
      const name = prompt('动作名称');
      if (name && name.trim()) {
        data.exercises[part].push(makeExercise(name.trim(), part));
        persist();
        render();
      }
    };
    addRow.appendChild(custom);
    root.appendChild(addRow);

    // Exercise cards.
    const list = data.exercises[part] || [];
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'muted empty';
      empty.textContent = '还没有动作，点上方按钮添加。';
      root.appendChild(empty);
    }
    list.forEach((ex) => root.appendChild(renderExercise(ex)));
  }

  function renderExercise(ex) {
    const card = document.createElement('div');
    card.className = 'ex-card';

    const head = document.createElement('div');
    head.className = 'ex-head';
    head.innerHTML = `<span class="ex-name">${escapeHtml(ex.name)}</span>`;
    const del = document.createElement('button');
    del.className = 'icon-btn del';
    del.textContent = '✕';
    del.setAttribute('aria-label', '删除动作');
    del.onclick = () => {
      data.exercises[ex.part] = data.exercises[ex.part].filter((e) => e.id !== ex.id);
      persist();
      render();
    };
    head.appendChild(del);
    card.appendChild(head);

    // Cue note.
    const note = document.createElement('textarea');
    note.className = 'ex-note';
    note.rows = 1;
    note.placeholder = '发力重点 / 动作幅度 / 呼吸节奏…';
    note.value = ex.note || '';
    note.oninput = () => {
      ex.note = note.value;
    };
    note.onblur = () => {
      saveTemplate(ex);
      persist();
    };
    card.appendChild(note);

    card.appendChild(renderSetTable(ex, ex.sets, false));

    // Overload area.
    const overloadWrap = document.createElement('div');
    overloadWrap.className = 'overload';
    if (ex.overload.length) {
      const label = document.createElement('div');
      label.className = 'overload-label';
      label.textContent = '加练组（不计入完成度）';
      overloadWrap.appendChild(label);
      overloadWrap.appendChild(renderSetTable(ex, ex.overload, true));
    }
    if (ex.overload.length < OVERLOAD_SETS) {
      const addOv = document.createElement('button');
      addOv.className = 'overload-btn';
      addOv.textContent = '+ 加练组';
      addOv.onclick = () => {
        const last = ex.sets[ex.sets.length - 1];
        ex.overload.push(Object.assign(makeSet(), { reps: last.reps, weight: last.weight }));
        persist();
        render();
      };
      overloadWrap.appendChild(addOv);
    }
    card.appendChild(overloadWrap);

    return card;
  }

  function renderSetTable(ex, sets, isOverload) {
    const tbl = document.createElement('div');
    tbl.className = 'sets';
    sets.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'set-row' + (s.done ? ' done' : '');

      const idx = document.createElement('span');
      idx.className = 'set-idx';
      idx.textContent = (isOverload ? 'B' : '') + (i + 1);
      row.appendChild(idx);

      row.appendChild(numField('kg', s.weight, (v) => (s.weight = v)));
      row.appendChild(numField('次', s.reps, (v) => (s.reps = v)));

      const check = document.createElement('button');
      check.className = 'check' + (s.done ? ' on' : '');
      check.textContent = s.done ? '✓' : '';
      check.setAttribute('aria-label', s.done ? '已完成' : '标记完成');
      check.onclick = () => {
        s.done = !s.done;
        if (s.done) {
          saveTemplate(ex);
          burst(check); // celebratory particle pop on completion
        }
        persist();
        render();
      };
      row.appendChild(check);

      tbl.appendChild(row);
    });
    return tbl;
  }

  function numField(unit, value, onChange) {
    const wrap = document.createElement('label');
    wrap.className = 'num-field';
    const input = document.createElement('input');
    input.type = 'number';
    input.inputMode = 'decimal';
    input.min = '0';
    input.value = value;
    input.onchange = () => {
      const v = parseFloat(input.value);
      onChange(isNaN(v) ? 0 : v);
      persist();
    };
    const u = document.createElement('span');
    u.className = 'unit';
    u.textContent = unit;
    wrap.appendChild(input);
    wrap.appendChild(u);
    return wrap;
  }

  // ---- stats + calendar ---------------------------------------------------
  function renderStats(root) {
    const days = new Set(data.history.map((h) => h.date));
    // Count today if anything is done.
    if (overallStats().done > 0) days.add(trainingDayKey());

    const now = new Date();
    let week = 0;
    let month = 0;
    days.forEach((d) => {
      const dt = new Date(d + 'T00:00:00');
      const diff = (now - dt) / 86400000;
      if (diff < 7) week++;
      if (dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth()) month++;
    });

    const statsWrap = document.createElement('div');
    statsWrap.className = 'stats';
    statsWrap.innerHTML = `
      <div class="stat"><div class="stat-num">${week}</div><div class="stat-label">近 7 天</div></div>
      <div class="stat"><div class="stat-num">${month}</div><div class="stat-label">本月</div></div>
      <div class="stat"><div class="stat-num">${days.size}</div><div class="stat-label">累计天数</div></div>`;
    root.appendChild(statsWrap);

    const cal = document.createElement('div');
    cal.className = 'calendar';
    root.appendChild(cal);
    renderCalendar(cal, days);
  }

  function renderCalendar(el, daySet) {
    el.innerHTML = '';
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const first = new Date(year, month, 1);
    const startPad = first.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const title = document.createElement('div');
    title.className = 'cal-title';
    title.textContent = `${year} 年 ${month + 1} 月`;
    el.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'cal-grid';
    ['日', '一', '二', '三', '四', '五', '六'].forEach((w) => {
      const c = document.createElement('div');
      c.className = 'cal-wd';
      c.textContent = w;
      grid.appendChild(c);
    });
    for (let i = 0; i < startPad; i++) {
      grid.appendChild(document.createElement('div'));
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const key = todayKey(new Date(year, month, d));
      const cell = document.createElement('div');
      cell.className = 'cal-day';
      if (daySet.has(key)) cell.classList.add('trained');
      if (key === todayKey(now)) cell.classList.add('today');
      cell.textContent = d;
      grid.appendChild(cell);
    }
    el.appendChild(grid);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[c]);
  }

  // ---- wiring -------------------------------------------------------------
  function bindNav() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.onclick = () => {
        view = btn.dataset.view;
        render();
      };
    });
  }

  async function init() {
    setStatus('加载中…', 'pending');
    data = await Store.load();

    // First run: seed last_reset so archiving starts cleanly.
    if (!data.last_reset) data.last_reset = trainingDayKey();

    const didReset = maybeOvernightReset();
    bindNav();
    render();
    setStatus('已就绪 · 本地', 'synced');
    if (didReset) await persist();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  // Expose a tiny hook for the automated test harness.
  window.__fit = {
    getData: () => data,
    setData: (d) => {
      data = d;
    },
    render,
    stats: { partStats, overallStats },
    trainingDayKey,
    todayKey,
    maybeOvernightReset,
    makeExercise,
    saveTemplate,
    findTemplate,
    PARTS,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
