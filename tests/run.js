/*
 * run.js — functional test harness.
 *
 * Loads the real index.html + assets into a jsdom DOM, drives the actual UI
 * (clicks, inputs), and asserts on rendered output and persisted state. This
 * exercises the same code path a browser runs, not a reimplementation.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;
const failures = [];

function ok(name, cond) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failed++;
    failures.push(name);
    console.log('  ✗ ' + name);
  }
}

function eq(name, actual, expected) {
  ok(name + ` (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`, actual === expected);
}

// Build a fresh app instance in its own DOM. Optionally pre-seed persisted
// data and pin "now" so overnight-reset logic is deterministic.
async function boot(opts = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://example.com/',
    pretendToBeVisual: true,
  });
  const { window } = dom;

  // jsdom lacks these; provide minimal shims.
  if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  window.prompt = () => opts.promptValue || null;
  // Force the localStorage fallback path (jsdom has no real IndexedDB).
  delete window.indexedDB;

  // Pin time if requested.
  if (opts.now) {
    const Fixed = class extends window.Date {
      constructor(...a) {
        if (a.length === 0) super(opts.now);
        else super(...a);
      }
      static now() {
        return new window.Date(opts.now).getTime();
      }
    };
    window.Date = Fixed;
  }

  // Pre-seed persisted data via the same key store.js uses.
  if (opts.seed) {
    window.localStorage.setItem('fitness-tracker:fitness_data', JSON.stringify(opts.seed));
  }

  // Evaluate the scripts in DOM order, in the window's global scope.
  for (const src of ['assets/store.js', 'assets/app.js']) {
    const code = fs.readFileSync(path.join(ROOT, src), 'utf8');
    window.eval(code);
  }

  // Wait for async init() to settle.
  await new Promise((r) => setTimeout(r, 50));
  return window;
}

function $(w, sel) {
  return w.document.querySelector(sel);
}
function $all(w, sel) {
  return Array.from(w.document.querySelectorAll(sel));
}
function click(el) {
  el.onclick ? el.onclick() : el.click();
}

async function testInitialRender() {
  console.log('\ninitial render + navigation');
  const w = await boot();
  ok('app root present', !!$(w, '.app'));
  ok('today view is default active', $(w, '.nav-btn.active').dataset.view === 'today');
  ok('overview header rendered', !!$(w, '.overview-header'));
  eq('starts at 0%', $(w, '.big-pct').textContent, '0%');
  ok('five part cards', $all(w, '.part-card').length === 5);

  // Switch to split view.
  click($(w, '.nav-btn[data-view="split"]'));
  ok('split view shows quick buttons', !$(w, '#quick-parts').hidden);
  ok('five quick buttons', $all(w, '.quick-btn').length === 5);
  ok('template add-row present', !!$(w, '.add-row'));

  // Switch to stats.
  click($(w, '.nav-btn[data-view="stats"]'));
  ok('stats has calendar', !!$(w, '.calendar'));
  ok('quick buttons hidden outside split', $(w, '#quick-parts').hidden);
  return w;
}

async function testAddExerciseAndComplete() {
  console.log('\nadd exercise + complete sets + percentage');
  const w = await boot();
  click($(w, '.nav-btn[data-view="split"]'));
  // Add first seed template for chest (default active part).
  const firstTpl = $(w, '.add-row .tpl-btn');
  click(firstTpl);
  ok('exercise card added', $all(w, '.ex-card').length === 1);
  const sets = $all(w, '.ex-card .set-row');
  eq('default 4 target sets', sets.length, 4);

  // Complete all 4 sets.
  $all(w, '.ex-card .check').forEach((c) => click(c));
  const api = w.__fit;
  eq('chest part 100%', api.stats.partStats('chest').pct, 100);
  eq('overall done = 4', api.stats.overallStats().done, 4);

  // Go to overview, confirm percentage reflects (4 of 4 chest = whole = 100).
  click($(w, '.nav-btn[data-view="today"]'));
  eq('overview shows 100%', $(w, '.big-pct').textContent, '100%');
  return w;
}

async function testOverloadNotCounted() {
  console.log('\noverload sets excluded from completion %');
  const w = await boot();
  click($(w, '.nav-btn[data-view="split"]'));
  click($(w, '.add-row .tpl-btn'));
  // Complete all target sets first -> 100%.
  $all(w, '.ex-card .check').forEach((c) => click(c));
  const api = w.__fit;
  eq('100% before overload', api.stats.partStats('chest').pct, 100);

  // Add an overload set and complete it.
  click($(w, '.overload-btn'));
  const rows = $all(w, '.ex-card .set-row');
  ok('overload row added (5 rows total)', rows.length === 5);
  const overloadCheck = $all(w, '.ex-card .check')[4];
  click(overloadCheck);
  eq('still 100% (overload ignored)', api.stats.partStats('chest').pct, 100);
  // done count for target sets unchanged.
  eq('target done still 4', api.stats.partStats('chest').done, 4);
  return w;
}

async function testTemplateReuse() {
  console.log('\ntemplate reuse remembers reps/weight/note');
  const w = await boot();
  const api = w.__fit;
  click($(w, '.nav-btn[data-view="split"]'));
  click($(w, '.add-row .tpl-btn'));

  // Edit weight on first set to 60, reps to 8, then complete it.
  const firstRow = $(w, '.ex-card .set-row');
  const weightInput = firstRow.querySelectorAll('input')[0];
  const repsInput = firstRow.querySelectorAll('input')[1];
  weightInput.value = '60';
  weightInput.onchange();
  repsInput.value = '8';
  repsInput.onchange();
  $(w, '.ex-card .check').onclick(); // complete first set -> saves template

  // Delete the exercise, re-add it, expect remembered config.
  const name = $(w, '.ex-name').textContent;
  click($(w, '.ex-card .icon-btn.del'));
  eq('exercise removed', $all(w, '.ex-card').length, 0);

  const tpl = api.findTemplate(name, 'chest');
  ok('template saved', !!tpl);
  eq('template weight remembered', tpl.set.weight, 60);
  eq('template reps remembered', tpl.set.reps, 8);

  // Re-add and confirm new sets pick up template values.
  const tplBtn = $all(w, '.add-row .tpl-btn').find((b) => b.textContent.includes(name));
  click(tplBtn);
  const newFirst = $(w, '.ex-card .set-row');
  eq('reused weight', newFirst.querySelectorAll('input')[0].value, '60');
  eq('reused reps', newFirst.querySelectorAll('input')[1].value, '8');
  return w;
}

async function testPersistence() {
  console.log('\npersistence across reload');
  const w1 = await boot();
  click($(w1, '.nav-btn[data-view="split"]'));
  click($(w1, '.add-row .tpl-btn'));
  $(w1, '.ex-card .check').onclick();
  await new Promise((r) => setTimeout(r, 30));
  const saved = w1.localStorage.getItem('fitness-tracker:fitness_data');
  ok('data written to storage', !!saved && saved.includes('exercises'));

  // Boot a fresh DOM seeded with the same storage snapshot.
  const seed = JSON.parse(saved);
  const w2 = await boot({ seed });
  const api = w2.__fit;
  eq('reloaded exercise count', api.getData().exercises.chest.length, 1);
  eq('reloaded done set', api.stats.overallStats().done, 1);
  return w2;
}

async function testOvernightReset() {
  console.log('\novernight reset archives previous day');
  // Seed: yesterday had a completed chest exercise, last_reset = yesterday.
  const seed = {
    user_id: 'local-user',
    exercises: {
      chest: [
        {
          id: 'x1',
          name: '平板卧推',
          part: 'chest',
          note: '',
          sets: [
            { reps: 10, weight: 40, done: true },
            { reps: 10, weight: 40, done: true },
            { reps: 10, weight: 40, done: true },
            { reps: 10, weight: 40, done: true },
          ],
          overload: [],
        },
      ],
      shoulder: [],
      legs: [],
      back: [],
      abs: [],
    },
    custom_exercises: { chest: [], shoulder: [], legs: [], back: [], abs: [] },
    history: [],
    last_reset: '2026-07-16',
    updated_at: '2026-07-16T10:00:00.000Z',
  };
  // Boot "now" = 2026-07-17 09:00 (a new training day).
  const w = await boot({ seed, now: '2026-07-17T09:00:00' });
  const api = w.__fit;
  const d = api.getData();
  eq('previous day archived to history', d.history.length, 1);
  eq('archived date', d.history[0].date, '2026-07-16');
  eq('archived completed count', d.history[0].completed, 4);
  eq('last_reset advanced to today', d.last_reset, '2026-07-17');
  // Today's check-ins were reset.
  eq('today sets reset to not-done', api.stats.overallStats().done, 0);
  // Exercise list preserved.
  eq('exercise kept after reset', d.exercises.chest.length, 1);

  // Stats view should show the archived day.
  click($(w, '.nav-btn[data-view="stats"]'));
  const calDays = $all(w, '.cal-day.trained').length;
  ok('calendar marks the trained day', calDays >= 1);
  return w;
}

async function testTrainingDayRollover() {
  console.log('\ntraining-day key rolls over at 02:00');
  const wEarly = await boot({ now: '2026-07-17T01:30:00' });
  eq('before 2am counts as previous day', wEarly.__fit.trainingDayKey(), '2026-07-16');
  const wLate = await boot({ now: '2026-07-17T02:30:00' });
  eq('after 2am counts as same day', wLate.__fit.trainingDayKey(), '2026-07-17');
}

async function testCustomExercise() {
  console.log('\ncustom exercise via prompt');
  const w = await boot({ promptValue: '窄距卧推' });
  click($(w, '.nav-btn[data-view="split"]'));
  click($(w, '.add-row .tpl-btn.custom'));
  const names = $all(w, '.ex-name').map((n) => n.textContent);
  ok('custom exercise added', names.includes('窄距卧推'));
}

(async () => {
  console.log('Fitness Tracker — functional tests (jsdom)');
  try {
    await testInitialRender();
    await testAddExerciseAndComplete();
    await testOverloadNotCounted();
    await testTemplateReuse();
    await testPersistence();
    await testOvernightReset();
    await testTrainingDayRollover();
    await testCustomExercise();
  } catch (e) {
    console.error('\nHarness error:', e);
    process.exit(1);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) {
    console.log('Failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})();
