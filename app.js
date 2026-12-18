'use strict';
/* カロリー収支ノート — データはすべて端末内（localStorage）に保存し、外部には送らない。 */

const APP_VERSION = 'v12';   // sw.js の CACHE とそろえる
// ===== 保存 =====
const KEY = 'diet.v1';
const SLOTS = ['朝', '昼', '夜', '間食', 'その他'];
let S = load();

function blank() {
  return { version: 1, profile: {}, goal: { pace: 0.25 }, days: {}, favs: [], ai: 'share' };
}
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? migrate(JSON.parse(raw)) : blank();
  } catch (e) {
    console.error(e);
    return blank();
  }
}
function migrate(d) {
  const b = blank();
  d = Object.assign(b, d || {});
  d.profile = d.profile || {}; d.goal = d.goal || { pace: 0.25 }; d.days = d.days || {}; d.favs = d.favs || []; d.ai = d.ai || 'share';
  // version 1 が最初の形。形を変えたらここで読み替える。
  d.version = 1;
  return d;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('保存できませんでした（端末の空き容量を確認してください）'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ===== 小さな道具 =====
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const r0 = v => Math.round(v);
const r1 = v => Math.round(v * 10) / 10;
const num = v => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/,/g, '')); return isFinite(n) ? n : null; };
const fmt = v => v == null ? '—' : r0(v).toLocaleString('ja-JP');
function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }
function diffDays(a, b) { return Math.round((parseYmd(b) - parseYmd(a)) / 86400000); }
const today = () => ymd(new Date());
const WD = ['日', '月', '火', '水', '木', '金', '土'];
function jpDate(s) { const d = parseYmd(s); return (d.getMonth() + 1) + '月' + d.getDate() + '日（' + WD[d.getDay()] + '）'; }
function md(s) { const p = s.split('-'); return Number(p[1]) + '/' + Number(p[2]); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 2200); }
function day(date, create) {
  if (!S.days[date] && create) S.days[date] = { meals: [], ex: [] };
  const d = S.days[date];
  if (d) { d.meals = d.meals || []; d.ex = d.ex || []; }
  return d;
}
function defaultSlot() { const h = new Date().getHours(); return h < 4 ? '夜' : h < 10 ? '朝' : h < 15 ? '昼' : h < 17 ? '間食' : '夜'; }

// ===== 計算 =====
function ageOn(date) {
  const b = S.profile.birth; if (!b) return null;
  const B = parseYmd(b), D = parseYmd(date);
  let a = D.getFullYear() - B.getFullYear();
  if (D.getMonth() < B.getMonth() || (D.getMonth() === B.getMonth() && D.getDate() < B.getDate())) a--;
  return a;
}
function sortedDates() { return Object.keys(S.days).sort(); }
function latestOn(date, key) {
  const ds = sortedDates();
  for (let i = ds.length - 1; i >= 0; i--) { if (ds[i] <= date && S.days[ds[i]][key] != null) return { v: S.days[ds[i]][key], d: ds[i] }; }
  return null;
}
function weightOn(date) { const w = latestOn(date, 'weight'); return w ? w.v : num(S.profile.weight); }
function profileReady() { const p = S.profile; return !!(p.sex && p.birth && num(p.height) && weightOn(today())); }
// 国立健康・栄養研究所の式
function bmrOn(date) {
  const p = S.profile, w = weightOn(date), a = ageOn(date), h = num(p.height);
  if (!p.sex || w == null || a == null || !h) return null;
  const c = p.sex === 'female' ? 0.9708 : 0.4235;
  return (0.0481 * w + 0.0234 * h - 0.0138 * a - c) * 1000 / 4.186;
}
function exKcal(mets, min, w) { return Math.max(0, (mets - 1) * w * (min / 60) * 1.05); }

function dayStats(date) {
  const d = S.days[date] || { meals: [], ex: [] };
  const meals = d.meals || [], ex = d.ex || [];
  const sum = k => meals.reduce((a, m) => a + (num(m[k]) || 0), 0);
  const intake = meals.length ? sum('kcal') : null;
  const bmr = bmrOn(date);
  const pal = num(S.profile.pal) || 1.5;
  const base = bmr != null ? bmr * pal : null;
  const exk = ex.reduce((a, e) => a + (num(e.kcal) || 0), 0);
  const burn = base != null ? base + exk : null;
  const st = { date, intake, p: sum('p'), f: sum('f'), c: sum('c'), bmr, pal, base, exk, burn,
    balance: (intake != null && burn != null) ? intake - burn : null, warn: [] };
  // 目標
  const g = S.goal, w = weightOn(date), gw = num(g.weight);
  if (burn != null && gw && w) {
    const rest = w - gw;
    let deficit = 0;
    if (rest > 0) {
      if (g.date && g.date > date) deficit = rest * 7200 / diffDays(date, g.date);
      else deficit = (num(g.pace) || 0.25) * 7200 / 7;
    }
    st.deficit = deficit; st.target = burn - deficit; st.restKg = rest;
    const weekly = deficit * 7 / 7200;
    if (weekly > w * 0.01) st.warn.push(`このペースだと1週間に約${r1(weekly)}kg減らす計算です（体重の1%超）。期限を延ばすか目標を見直すと続けやすくなります。`);
    if (st.target < bmr) st.warn.push(`目標の摂取量（${fmt(st.target)}kcal）が基礎代謝（${fmt(bmr)}kcal）を下回っています。無理のない範囲にしましょう。`);
    if (g.date && g.date <= date && rest > 0) st.warn.push('目標の期限を過ぎています。設定のペースで計算しています。');
  }
  return st;
}

// ===== 食品データ =====
let FOODS = null, FOODS_SRC = '';
const ALIAS = {
  'ごはん': ['水稲めし'], 'ご飯': ['水稲めし'], '白米': ['精白米'], 'ライス': ['水稲めし'], '納豆': ['糸引き納豆'], '豆腐': ['木綿豆腐', '絹ごし豆腐'],
  '卵': ['鶏卵'], 'たまご': ['鶏卵'], '玉子': ['鶏卵'],
  '牛乳': ['普通牛乳'], '鶏肉': ['にわとり'], 'とりにく': ['にわとり'], '鶏': ['にわとり'], 'ささみ': ['ささ身'],
  '豚肉': ['ぶた'], '豚': ['ぶた'], '牛肉': ['うし'], '牛': ['うし'],
  'パスタ': ['すぱげってぃ'], 'らーめん': ['中華めん'], 'ラーメン': ['中華めん'], '鮭': ['さけ'], 'さーもん': ['さけ', 'ます'],
  // 料理（成分表の「調理済み流通食品類」など）の表記ゆれ
  'からあげ': ['から揚げ'], '唐揚げ': ['から揚げ'], '唐揚': ['から揚げ'], 'から揚': ['から揚げ'],
  '餃子': ['ぎょうざ'], 'ギョーザ': ['ぎょうざ'], '焼売': ['しゅうまい'], 'シューマイ': ['しゅうまい'], 'シュウマイ': ['しゅうまい'],
  '春巻': ['春巻き'], 'はるまき': ['春巻き'], '炒飯': ['チャーハン'], '焼き飯': ['チャーハン'], '豚汁': ['とん汁'], 'ぶたじる': ['とん汁'],
  '麻婆': ['麻婆'], 'マーボー': ['麻婆'], 'まーぼー': ['麻婆'], '牛丼': ['牛飯'], 'カレーライス': ['カレー類'],
  '豚カツ': ['とんかつ'], 'トンカツ': ['とんかつ'], '味噌': ['みそ'], 'みそしる': ['とん汁', 'みそ'], '味噌汁': ['みそ'],
  'ウィンナー': ['ウインナー'], 'カップラーメン': ['カップめん'], 'カップ麺': ['カップめん'], 'ナゲット': ['チキンナゲット'],
};
function normKey(s) {
  s = String(s).normalize('NFKC').toLowerCase();
  s = s.replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  return s.replace(/[\s　［］\[\]（）()＜＞<>・、,]/g, '');
}
async function loadFoods() {
  if (FOODS) return FOODS;
  const res = await fetch('data/foods.json');
  const j = await res.json();
  FOODS_SRC = j.source;
  FOODS = j.foods.map(f => ({ id: f[0], g: f[1], name: f[2].replace(/＜[^＞]*＞\s*/g, ''), kcal: f[3], p: f[4], f: f[5], c: f[6],
    key: normKey(f[2].replace(/＜[^＞]*＞/g, '')),
    toks: f[2].replace(/＜[^＞]*＞/g, '').split(/[\s　]+/).map(normKey).filter(Boolean) }));
  return FOODS;
}
function searchFoods(q) {
  const terms = String(q).trim().split(/\s+/).filter(Boolean);
  if (!terms.length || !FOODS) return [];
  const alts = terms.map(t => [t].concat(ALIAS[t] || ALIAS[t.normalize('NFKC')] || []).map(normKey).filter(Boolean));
  const out = [];
  for (const f of FOODS) {
    // 言葉ごとに点をつける：名前の区切りと完全一致 0 ・ 区切りの先頭 1 ・ 区切りの途中 2 ・ 区切りをまたぐ 3
    let score = 0, ok = true;
    for (const as of alts) {
      let best = 9;
      for (const a of as) {
        for (const t of f.toks) { const k = t.indexOf(a); if (k >= 0) best = Math.min(best, t === a ? 0 : k === 0 ? 1 : 2); }
        if (best > 3 && f.key.includes(a)) best = 3;
      }
      if (best > 3) { ok = false; break; }
      score += best;
    }
    if (ok) out.push([score, f.key.length, f]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return out.slice(0, 60).map(x => x[2]);
}

// 運動（改訂版「身体活動のメッツ(METs)表」を目安にした値）
const EXERCISES = [
  ['ウォーキング（ふつう）', 3.0], ['ウォーキング（速歩き）', 4.3], ['ジョギング', 7.0],
  ['ランニング（時速8km）', 8.3], ['ランニング（時速10km）', 9.8], ['自転車（ゆっくり）', 4.0],
  ['自転車（ふつう・時速16〜19km）', 6.8], ['水泳（ゆったり）', 6.0], ['筋トレ（ふつう）', 3.5],
  ['筋トレ（きつめ）', 6.0], ['ヨガ', 2.5], ['ストレッチ', 2.3], ['エアロビクス', 7.3],
  ['ダンス', 5.0], ['ハイキング・登山', 6.0], ['階段をのぼる', 4.0], ['ゴルフ（歩き）', 4.3],
  ['テニス', 7.3], ['サッカー・フットサル', 7.0], ['家事（掃除機・床ふき）', 3.3],
];

// ===== 画面の切り替え =====
let TAB = 'today', CUR = today(), DASH_RANGE = 30, HIST_N = 60;
function go(tab) {
  TAB = tab;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  render();
}
function render() {
  if (TAB === 'today') renderToday();
  else if (TAB === 'dash') renderDash();
  else if (TAB === 'hist') renderHist();
  else renderSettings();
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });

// ===== 記録（1日の画面） =====
function renderToday() {
  const d = day(CUR) || { meals: [], ex: [] };
  const st = dayStats(CUR);
  const isToday = CUR === today();
  let h = `<div class="datebar">
    <button class="icon" data-act="prev" aria-label="前の日">◀</button>
    <div class="d"><input type="date" id="dpick" value="${CUR}" max="${today()}" aria-label="日付"><div class="muted">${isToday ? '今日' : jpDate(CUR)}</div></div>
    <button class="icon" data-act="next" aria-label="次の日" ${isToday ? 'disabled' : ''}>▶</button>
  </div>`;
  if (!profileReady()) {
    h += `<div class="alert">最初に「設定」で性別・生年月日・身長・体重を入れると、消費カロリーと収支が計算されます。<br><button class="small primary" data-act="tosettings" style="margin-top:6px">設定を開く</button></div>`;
  }
  st.warn.forEach(w => { h += `<div class="alert">⚠️ ${esc(w)}</div>`; });

  // サマリー
  h += `<div class="card">`;
  if (st.target != null) {
    const left = st.target - (st.intake || 0);
    const pct = Math.min(100, (st.intake || 0) / st.target * 100);
    h += `<div class="muted">目標まで</div>
      <div class="big ${left >= 0 ? 'good' : 'bad'}">${left >= 0 ? 'あと ' + fmt(left) : fmt(-left) + ' オーバー'}<small> kcal</small></div>
      <div class="meter ${left < 0 ? 'over' : ''}"><div style="width:${pct}%"></div></div>
      <div class="muted" style="margin-top:4px">目標の摂取 ${fmt(st.target)} kcal（消費 ${fmt(st.burn)} − 目標の赤字 ${fmt(st.deficit)}）</div>`;
  } else if (st.burn != null) {
    h += `<div class="muted">今日の消費の目安</div><div class="big">${fmt(st.burn)}<small> kcal</small></div>
      <div class="muted">「設定」で目標体重を入れると、あと何 kcal 食べてよいかを表示します。</div>`;
  } else {
    h += `<div class="muted">摂取カロリー</div><div class="big">${fmt(st.intake || 0)}<small> kcal</small></div>`;
  }
  const bal = st.balance;
  h += `<div class="sumgrid">
      <div><b>${fmt(st.intake)}</b><span>摂取</span></div>
      <div><b>${fmt(st.burn)}</b><span>消費</span></div>
      <div><b class="${bal == null ? '' : bal <= 0 ? 'good' : 'bad'}">${bal == null ? '—' : (bal > 0 ? '+' : '') + fmt(bal)}</b><span>収支</span></div>
    </div>`;
  if (st.burn != null) h += `<div class="muted" style="margin-top:6px">消費の内訳：基礎代謝 ${fmt(st.bmr)} × 活動 ${st.pal} ＝ ${fmt(st.base)}　＋ 運動 ${fmt(st.exk)}</div>`;
  if (st.intake != null) h += `<div class="muted">P ${r0(st.p)}g ・ F ${r0(st.f)}g ・ C ${r0(st.c)}g</div>`;
  h += `</div>`;

  // 食事
  h += `<div class="card"><h2>食事を記録する</h2>
    <div class="quick">
      <button data-act="addmeal" data-tab="search"><span class="ic">🔍</span>検索</button>
      <button data-act="addmeal" data-tab="fav"><span class="ic">⭐</span>マイメニュー</button>
      <button data-act="addmeal" data-tab="photo"><span class="ic">📷</span>写真でAI</button>
      <button data-act="addmeal" data-tab="manual"><span class="ic">✏️</span>手入力</button>
    </div>`;
  SLOTS.forEach(sl => {
    const ms = d.meals.filter(m => (m.slot || 'その他') === sl);
    if (!ms.length && sl === 'その他') return;
    const tot = ms.reduce((a, m) => a + (num(m.kcal) || 0), 0);
    h += `<div class="slot"><div class="slot-h"><span>${sl}${ms.length ? `<span class="muted" style="font-weight:400"> ${fmt(tot)} kcal</span>` : ''}</span><span>
      ${ms.length >= 2 ? `<button class="small" data-act="saveset" data-slot="${sl}">セットに保存</button>` : ''}
      ${ms.length ? `<button class="small" data-act="addmeal" data-slot="${sl}">＋ 追加</button>` : ''}</span></div>`;
    if (!ms.length) h += `<div class="empty addrow" data-act="addmeal" data-slot="${sl}">＋ ${sl === '間食' ? '間食' : sl + 'ごはん'}を追加</div>`;
    ms.forEach(m => {
      h += `<div class="item" data-act="editmeal" data-id="${m.id}"><div class="nm"><div>${esc(m.name)}</div>
        <div class="muted">${m.grams ? esc(m.grams) + 'g ・ ' : ''}P ${r1(num(m.p) || 0)} F ${r1(num(m.f) || 0)} C ${r1(num(m.c) || 0)}</div></div>
        <div class="kc">${fmt(m.kcal)}</div></div>`;
    });
    h += `</div>`;
  });
  h += `</div>`;

  // 運動
  h += `<div class="card"><div class="row between"><h2>運動</h2><button class="small primary" data-act="addex">＋ 追加</button></div>`;
  if (!d.ex.length) h += `<div class="empty">まだありません</div>`;
  d.ex.forEach(e => {
    h += `<div class="item"><div class="nm"><div>${esc(e.name)}</div><div class="muted">${e.min ? e.min + '分' : ''}${e.mets ? ' ・ ' + e.mets + 'メッツ' : ''}</div></div>
      <div class="kc">${fmt(e.kcal)}</div><button class="icon" data-act="delex" data-id="${e.id}" aria-label="削除">✕</button></div>`;
  });
  h += `</div>`;

  // 体
  const v = k => d[k] == null ? '' : d[k];
  h += `<div class="card"><h2>体の記録</h2>
    <div class="grid2">
      <label class="f">体重 (kg)<input type="number" inputmode="decimal" step="0.1" data-body="weight" value="${v('weight')}"></label>
      <label class="f">体脂肪率 (%)<input type="number" inputmode="decimal" step="0.1" data-body="bf" value="${v('bf')}"></label>
      <label class="f">筋肉量 (kg)<input type="number" inputmode="decimal" step="0.1" data-body="muscle" value="${v('muscle')}"></label>
      <label class="f">腹囲 (cm)<input type="number" inputmode="decimal" step="0.1" data-body="waist" value="${v('waist')}"></label>
      <label class="f">歩数<input type="number" inputmode="numeric" step="1" data-body="steps" value="${v('steps')}"></label>
    </div>
    <label class="f">メモ（体調・睡眠・外食など）<textarea data-body="note">${esc(d.note || '')}</textarea></label>
    <div class="muted">測れた項目だけで大丈夫です。入力すると自動で保存されます。</div>
  </div>`;
  h += `<button class="fab" data-act="addmeal">＋ 食事を記録</button>`;
  $('#view').innerHTML = h;

  $('#dpick').addEventListener('change', e => { if (e.target.value) { CUR = e.target.value > today() ? today() : e.target.value; render(); } });
  $('#view').querySelectorAll('[data-body]').forEach(inp => inp.addEventListener('change', () => {
    const k = inp.dataset.body, dd = day(CUR, true);
    if (k === 'note') { if (inp.value.trim()) dd.note = inp.value; else delete dd.note; }
    else { const n = num(inp.value); if (n == null) delete dd[k]; else dd[k] = n; }
    cleanupDay(CUR); save(); toast('保存しました');
    if (k === 'weight') renderToday();
  }));
}
function cleanupDay(date) {
  const d = S.days[date]; if (!d) return;
  const keys = Object.keys(d).filter(k => !(k === 'meals' && !d.meals.length) && !(k === 'ex' && !d.ex.length));
  if (!keys.length) delete S.days[date];
}

$('#view').addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act;
  if (a === 'prev') { CUR = addDays(CUR, -1); render(); }
  else if (a === 'next') { if (CUR < today()) { CUR = addDays(CUR, 1); render(); } }
  else if (a === 'tosettings') go('settings');
  else if (a === 'addmeal') openMealModal(t.dataset.slot, t.dataset.tab);
  else if (a === 'saveset') saveSlotAsSet(t.dataset.slot);
  else if (a === 'editmeal') openEditMeal(t.dataset.id);
  else if (a === 'addex') openExModal();
  else if (a === 'delex') {
    const d = day(CUR); d.ex = d.ex.filter(x => x.id !== t.dataset.id); cleanupDay(CUR); save(); render();
  }
  else if (a === 'openday') { CUR = t.dataset.date; go('today'); }
  else if (a === 'more') { HIST_N += 60; render(); }
  else if (a === 'range') { DASH_RANGE = Number(t.dataset.v); render(); }
});

// ===== モーダル =====
function openModal(html) { $('#sheet').innerHTML = html; $('#modal').hidden = false; document.body.style.overflow = 'hidden'; }
function closeModal() { if (GEM_ABORT) GEM_ABORT.forEach(f => f()); $('#modal').hidden = true; $('#sheet').innerHTML = ''; document.body.style.overflow = ''; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });

function slotSelect(sel) { return `<select id="mSlot">${SLOTS.map(s => `<option ${s === sel ? 'selected' : ''}>${s}</option>`).join('')}</select>`; }

let MEAL_TAB = 'search', MANUAL_NAME = '', AI_NAME = '', AI_PHOTO = false, FAV_FILTER = 'all';
function openMealModal(slot, tab, filter) {
  slot = slot || defaultSlot();
  FAV_FILTER = filter || 'all';
  if (tab === 'photo') { MEAL_TAB = 'ai'; AI_PHOTO = true; } else if (tab) MEAL_TAB = tab;
  const html = `<div class="row between"><h2>食事を追加</h2><button class="icon" data-close aria-label="閉じる">✕</button></div>
    <label class="f">区分${slotSelect(slot)}</label>
    <div class="seg" id="mSeg">
      <button data-t="search">🔍 検索</button><button data-t="fav">⭐ マイ</button><button data-t="ai">🤖 AI</button><button data-t="manual">✏️ 手入力</button>
    </div>
    <div id="mBody"></div>`;
  openModal(html);
  $('#mSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { MEAL_TAB = b.dataset.t; mealTab(); } });
  mealTab();
}
function mealTab() {
  document.querySelectorAll('#mSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === MEAL_TAB));
  const box = $('#mBody');
  if (MEAL_TAB === 'search') {
    box.innerHTML = `<input id="q" type="search" placeholder="例：ごはん、鶏 むね、バナナ" autocomplete="off">
      <div class="muted" style="margin-top:4px">文部科学省「日本食品標準成分表」の約2,500品目から探せます（100gあたりの値）。料理は、から揚げ・カレー・ぎょうざなど約50品です。プロテインや市販品は見つからなければ、ラベルの値を手入力で登録してください。</div>
      <div id="picked"></div><div class="results" id="res"><div class="empty" style="padding:10px">読み込み中…</div></div>`;
    loadFoods().then(() => { if ($('#q')) $('#q').dispatchEvent(new Event('input')); })
      .catch(() => { $('#res') && ($('#res').innerHTML = '<div class="empty" style="padding:10px">食品データを読み込めませんでした</div>'); });
    const q = $('#q');
    q.addEventListener('input', () => {
      if (!FOODS) { loadFoods().then(() => q.dispatchEvent(new Event('input'))).catch(() => {}); return; }
      const list = searchFoods(q.value), word = q.value.trim();
      const manual = word ? `<div class="res" data-ai="1" style="background:#f8fafc"><div class="n">🤖 「${esc(word)}」を AI に聞く</div>
        <div class="m">ふだん使っている AI（${esc(aiLabel())}）で調べて、答えを貼り付けて追加できます</div></div>
        <div class="res" data-manual="1" style="background:#f8fafc"><div class="n">✏️ 「${esc(word)}」を手入力で登録</div>
        <div class="m">商品のラベルの値（1食分）を入れて、マイメニューに保存できます</div></div>` : '';
      $('#res').innerHTML = (list.length ? list.map(f => `<div class="res" data-fid="${f.id}"><div class="n">${esc(f.name)}</div>
        <div class="m">100gあたり ${f.kcal}kcal ・ P ${f.p ?? '-'} F ${f.f ?? '-'} C ${f.c ?? '-'}</div></div>`).join('')
        : (word ? `<div class="empty" style="padding:10px">成分表に見つかりません。言葉を短くするか、ひらがなで試してください。</div>` : `<div class="empty" style="padding:10px">食品名を入れてください</div>`)) + manual;
    });
    $('#res').addEventListener('click', e => {
      if (e.target.closest('[data-manual]')) { MANUAL_NAME = $('#q').value.trim(); MEAL_TAB = 'manual'; mealTab(); return; }
      if (e.target.closest('[data-ai]')) { AI_NAME = $('#q').value.trim(); MEAL_TAB = 'ai'; mealTab(); return; }
      const r = e.target.closest('[data-fid]'); if (!r) return;
      const f = FOODS.find(x => x.id === r.dataset.fid); if (f) pickFood(f);
    });
  } else if (MEAL_TAB === 'ai') {
    renderAiTab(box);
  } else if (MEAL_TAB === 'fav') {
    renderFavTab(box);
  } else {
    const preset = MANUAL_NAME; MANUAL_NAME = '';
    box.innerHTML = `<label class="f">名前<input id="mName" placeholder="例：プロテイン 1杯（30g）" value="${esc(preset)}"></label>
      <div class="muted" style="margin:-4px 0 8px">商品は袋や箱のラベルにある「1食分」の値を入れると便利です。</div>
      <label class="f">カロリー (kcal)<input id="mKcal" type="number" inputmode="decimal"></label>
      <div class="grid3"><label class="f">P たんぱく質 (g)<input id="mP" type="number" inputmode="decimal"></label>
      <label class="f">F 脂質 (g)<input id="mF" type="number" inputmode="decimal"></label>
      <label class="f">C 炭水化物 (g)<input id="mC" type="number" inputmode="decimal"></label></div>
      <label class="row" style="font-size:14px;margin:4px 0 10px"><input type="checkbox" id="mFav" style="width:auto" checked> マイメニューにも保存</label>
      <button class="primary" id="mAdd" style="width:100%">追加</button>`;
    $('#mAdd').addEventListener('click', () => {
      const kcal = num($('#mKcal').value);
      if (kcal == null) { toast('カロリーを入れてください'); return; }
      const item = { name: $('#mName').value.trim() || '食事', kcal, p: num($('#mP').value), f: num($('#mF').value), c: num($('#mC').value) };
      addMeal(item, $('#mFav').checked);
    });
  }
}
function gramsButtons() { return [50, 100, 150, 200, 300].map(g => `<button class="small" data-g="${g}">${g}g</button>`).join(''); }
function pickFood(f) {
  const box = $('#picked');
  box.innerHTML = `<div class="picked"><b>${esc(f.name)}</b>
    <div class="row" style="margin-top:8px"><label class="f" style="flex:1;margin:0">量 (g)<input id="pg" type="number" inputmode="decimal" value="100"></label></div>
    <div class="row wrap" style="margin-top:6px" id="gb">${gramsButtons()}</div>
    <div id="pv" style="margin:8px 0;font-weight:700"></div>
    <label class="row" style="font-size:14px;margin-bottom:8px"><input type="checkbox" id="pFav" style="width:auto" checked> マイメニューにも保存（この量で）</label>
    <button class="primary" id="pAdd" style="width:100%">追加</button></div>`;
  const calc = () => {
    const g = num($('#pg').value) || 0, k = g / 100;
    const v = { kcal: f.kcal * k, p: (f.p || 0) * k, f: (f.f || 0) * k, c: (f.c || 0) * k };
    $('#pv').textContent = `${fmt(v.kcal)} kcal ・ P ${r1(v.p)} F ${r1(v.f)} C ${r1(v.c)}`;
    return { g, v };
  };
  $('#pg').addEventListener('input', calc);
  $('#gb').addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) { $('#pg').value = b.dataset.g; calc(); } });
  $('#pAdd').addEventListener('click', () => {
    const { g, v } = calc(); if (!g) { toast('量を入れてください'); return; }
    addMeal({ name: f.name, grams: g, foodId: f.id, kcal: r0(v.kcal), p: r1(v.p), f: r1(v.f), c: r1(v.c) }, $('#pFav').checked);
  });
  calc();
  box.scrollIntoView({ block: 'nearest' });
}
function pickFav(f) {
  if (f.type === 'set') return pickSet(f);
  const box = $('#picked');
  box.innerHTML = `<div class="picked"><b>${esc(f.name)}</b>
    <div class="row wrap" style="margin-top:8px" id="qb">${[0.5, 1, 1.5, 2].map(q => `<button class="small" data-q="${q}">×${q}</button>`).join('')}</div>
    <label class="f" style="margin-top:6px">${f.type === 'recipe' ? '何人前' : '数量'}<input id="fq" type="number" inputmode="decimal" step="0.5" value="1"></label>
    <div id="pv" style="margin:6px 0 10px;font-weight:700"></div>
    <button class="primary" id="pAdd" style="width:100%">追加</button></div>`;
  const calc = () => {
    const q = num($('#fq').value) || 0;
    const v = { kcal: (num(f.kcal) || 0) * q, p: (num(f.p) || 0) * q, f: (num(f.f) || 0) * q, c: (num(f.c) || 0) * q };
    $('#pv').textContent = `${fmt(v.kcal)} kcal ・ P ${r1(v.p)} F ${r1(v.f)} C ${r1(v.c)}`;
    return { q, v };
  };
  $('#fq').addEventListener('input', calc);
  $('#qb').addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) { $('#fq').value = b.dataset.q; calc(); } });
  $('#pAdd').addEventListener('click', () => {
    const { q, v } = calc(); if (!q) { toast('数量を入れてください'); return; }
    const nm = f.type === 'recipe' ? `${f.name}（${q}人前）` : (q === 1 ? f.name : `${f.name} ×${q}`);
    addMeal({ name: nm, kcal: r0(v.kcal), p: r1(v.p), f: r1(v.f), c: r1(v.c) }, false);
  });
  calc();
}
// ===== マイメニュー（単品・セット・レシピ） =====
// favs の type：なし or 'item'＝単品、'set'＝セット（items をそれぞれ記録）、'recipe'＝レシピ（ings の合計 ÷ servings ＝ 1人前）
const FAV_TYPES = { item: '単品', set: 'セット', recipe: 'レシピ' };
const ftype = f => f.type || 'item';
const pfcLine = f => `${fmt(f.kcal)}kcal ・ P ${r1(num(f.p) || 0)} F ${r1(num(f.f) || 0)} C ${r1(num(f.c) || 0)}`;
function sumItems(items) {
  const t = { kcal: 0, p: 0, f: 0, c: 0 };
  items.forEach(it => ['kcal', 'p', 'f', 'c'].forEach(k => t[k] += num(it[k]) || 0));
  return t;
}
function favSub(f) {
  if (ftype(f) === 'set') return `${f.items.length}品 ・ ${pfcLine(f)}`;
  if (ftype(f) === 'recipe') return `1人前 ${pfcLine(f)}（${f.servings}人分で登録）`;
  return pfcLine(f);
}
function renderFavTab(box) {
  const list = S.favs.filter(f => FAV_FILTER === 'all' || ftype(f) === FAV_FILTER).slice().reverse();
  box.innerHTML = `<div class="row wrap" id="fChips" style="margin-bottom:8px">
      ${[['all', 'すべて'], ['item', '単品'], ['set', 'セット'], ['recipe', 'レシピ']].map(([k, l]) => `<button class="small chip ${FAV_FILTER === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}
    </div>
    <div class="row" style="margin-bottom:8px"><button class="small" id="fNewSet" style="flex:1">＋ セットを作る</button><button class="small" id="fNewRecipe" style="flex:1">＋ レシピを作る</button></div>
    <div id="picked"></div>
    ${list.length ? `<div class="results" id="res">${list.map(f => `<div class="res" data-fav="${f.id}"><div class="n">${ftype(f) !== 'item' ? `<span class="badge ${ftype(f)}">${FAV_TYPES[ftype(f)]}</span> ` : ''}${esc(f.name)}</div>
      <div class="m">${favSub(f)}</div></div>`).join('')}</div>`
      : `<div class="empty">${S.favs.length ? 'この種類はまだありません。' : 'まだありません。検索・AI・手入力で追加した物は、自動でここに保存されます。'}<br>いつもの組み合わせは「セット」、手作りの料理は「レシピ」で登録できます。</div>`}`;
  $('#fChips').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) { FAV_FILTER = b.dataset.k; renderFavTab(box); } });
  $('#fNewSet').addEventListener('click', () => openBuilder('set', null, $('#mSlot').value));
  $('#fNewRecipe').addEventListener('click', () => openBuilder('recipe', null, $('#mSlot').value));
  const res = $('#res');
  if (res) res.addEventListener('click', e => {
    const r = e.target.closest('[data-fav]'); if (!r) return;
    const f = S.favs.find(x => x.id === r.dataset.fav); if (f) pickFav(f);
  });
}
function pickSet(f) {
  const box = $('#picked');
  box.innerHTML = `<div class="picked"><b>${esc(f.name)}</b>
    ${f.items.map((it, i) => `<label class="item" style="cursor:pointer"><input type="checkbox" data-i="${i}" checked style="width:auto">
      <div class="nm"><div>${esc(it.name)}</div><div class="muted">${it.grams ? it.grams + 'g ・ ' : ''}P ${r1(num(it.p) || 0)} F ${r1(num(it.f) || 0)} C ${r1(num(it.c) || 0)}</div></div><div class="kc">${fmt(it.kcal)}</div></label>`).join('')}
    <div class="muted" style="margin:6px 0">今日は食べなかった物はチェックを外してください。</div>
    <button class="primary" id="pAdd" style="width:100%">セットを追加</button></div>`;
  $('#pAdd').addEventListener('click', () => {
    const pick = [...box.querySelectorAll('[data-i]')].filter(c => c.checked).map(c => f.items[c.dataset.i]);
    if (!pick.length) { toast('追加する物を選んでください'); return; }
    addMeal(pick.map(it => Object.assign({}, it)), false);
  });
  box.scrollIntoView({ block: 'nearest' });
}
const cleanItem = m => ({ name: m.name, grams: m.grams, foodId: m.foodId, kcal: num(m.kcal), p: num(m.p), f: num(m.f), c: num(m.c) });
function saveSlotAsSet(slot) {
  const d = day(CUR); const ms = d ? d.meals.filter(m => (m.slot || 'その他') === slot) : [];
  if (!ms.length) return;
  openModal(`<div class="row between"><h2>セットとして保存</h2><button class="icon" data-close aria-label="閉じる">✕</button></div>
    <div class="muted" style="margin-bottom:8px">この${esc(slot)}の ${ms.length}品を1つのセットにします。次からはマイメニューのタップ1回で、まとめて記録できます。</div>
    <label class="f">セットの名前<input id="ssName" value="いつもの${esc(slot === '間食' ? '間食' : slot + 'ごはん')}"></label>
    ${ms.map(m => `<div class="item"><div class="nm"><div>${esc(m.name)}</div></div><div class="kc">${fmt(m.kcal)}</div></div>`).join('')}
    <button class="primary" id="ssSave" style="width:100%;margin-top:10px">保存</button>`);
  $('#ssSave').addEventListener('click', () => {
    const items = ms.map(cleanItem), name = $('#ssName').value.trim() || 'セット';
    const rec = Object.assign({ type: 'set', name, items }, roundT(sumItems(items)));
    const old = S.favs.find(f => ftype(f) === 'set' && f.name === name);
    if (old && !confirm(`「${name}」はすでにあります。中身を置き換えますか？`)) return;
    if (old) Object.assign(old, rec); else S.favs.push(Object.assign({ id: uid() }, rec));
    save(); closeModal(); toast(old ? 'セットを置き換えました' : 'セットを保存しました');
  });
}
const roundT = t => ({ kcal: r0(t.kcal), p: r1(t.p), f: r1(t.f), c: r1(t.c) });

// セット・レシピを作る／直す画面。back があれば保存後に食事の追加画面へ戻る
function openBuilder(kind, fav, back) {
  const isR = kind === 'recipe';
  const B = { name: fav ? fav.name : '', servings: fav && fav.servings ? fav.servings : (isR ? 2 : 1),
    items: fav ? (isR ? fav.ings : fav.items).map(x => Object.assign({}, x)) : [] };
  let sub = 'search';
  openModal(`<div class="row between"><h2>${fav ? '' : '新しい'}${isR ? 'レシピ' : 'セット'}${fav ? 'を直す' : ''}</h2><button class="icon" data-close aria-label="閉じる">✕</button></div>
    <div class="muted" style="margin-bottom:8px">${isR ? '材料と量を入れると、1人前のカロリーと PFC を計算して保存します。' : 'いつも一緒に食べる物をまとめます。追加すると、中の品がそれぞれ記録されます。'}</div>
    <div class="${isR ? 'grid2' : ''}">
      <label class="f">${isR ? 'レシピ名' : 'セットの名前'}<input id="bName" value="${esc(B.name)}" placeholder="${isR ? '例：自家製カレー' : '例：いつもの朝ごはん'}"></label>
      ${isR ? `<label class="f">何人分の量か<input id="bServ" type="number" inputmode="decimal" step="0.5" value="${B.servings}"></label>` : ''}
    </div>
    <div id="bList"></div>
    <div class="step" style="margin-top:8px"><b>${isR ? '材料' : '品'}を足す</b>
      <div class="seg" id="bSeg" style="margin-top:6px"><button data-t="search">🔍 検索</button><button data-t="my">⭐ マイ</button><button data-t="manual">✏️ 手入力</button></div>
      <div id="bBody"></div>
    </div>
    <div class="row" style="margin-top:10px">${fav ? '<button class="danger" id="bDel">削除</button>' : ''}<button class="primary" id="bSave" style="flex:1">保存</button></div>`);
  const list = () => {
    const t = sumItems(B.items), sv = isR ? (num($('#bServ').value) || 1) : 1;
    $('#bList').innerHTML = (B.items.length ? B.items.map((it, i) => `<div class="item"><div class="nm"><div>${esc(it.name)}</div>
        <div class="muted">${it.grams ? it.grams + 'g ・ ' : ''}P ${r1(num(it.p) || 0)} F ${r1(num(it.f) || 0)} C ${r1(num(it.c) || 0)}</div></div>
        <div class="kc">${fmt(it.kcal)}</div><button class="icon" data-del="${i}" aria-label="外す">✕</button></div>`).join('')
      : `<div class="empty">${isR ? '材料' : '品'}がまだありません。下から足してください。</div>`)
      + (B.items.length ? `<div style="margin-top:6px;font-weight:700">${isR ? `合計 ${fmt(t.kcal)} kcal → 1人前 ${fmt(t.kcal / sv)} kcal ・ P ${r1(t.p / sv)} F ${r1(t.f / sv)} C ${r1(t.c / sv)}` : `合計 ${fmt(t.kcal)} kcal ・ P ${r1(t.p)} F ${r1(t.f)} C ${r1(t.c)}`}</div>` : '');
  };
  $('#bList').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (b) { B.items.splice(Number(b.dataset.del), 1); list(); } });
  if (isR) $('#bServ').addEventListener('input', list);
  const push = it => { B.items.push(it); list(); toast(`「${it.name}」を足しました`); };
  const body = () => {
    document.querySelectorAll('#bSeg button').forEach(b => b.classList.toggle('on', b.dataset.t === sub));
    const bx = $('#bBody');
    if (sub === 'search') {
      bx.innerHTML = `<input id="bq" type="search" placeholder="例：豚こま、たまねぎ、カレールウ" autocomplete="off"><div id="bPick"></div><div class="results" id="bRes" style="max-height:34vh"></div>`;
      const q = $('#bq');
      const upd = () => { const l = searchFoods(q.value).slice(0, 40); $('#bRes').innerHTML = l.length ? l.map(f => `<div class="res" data-fid="${f.id}"><div class="n">${esc(f.name)}</div><div class="m">100gあたり ${f.kcal}kcal</div></div>`).join('') : `<div class="empty" style="padding:10px">${q.value.trim() ? '見つかりません。手入力も使えます' : '食品名を入れてください'}</div>`; };
      q.addEventListener('input', () => { if (!FOODS) loadFoods().then(upd); else upd(); });
      loadFoods().then(upd).catch(() => {});
      $('#bRes').addEventListener('click', e => {
        const r = e.target.closest('[data-fid]'); if (!r) return;
        const f = FOODS.find(x => x.id === r.dataset.fid); if (!f) return;
        $('#bPick').innerHTML = `<div class="picked"><b>${esc(f.name)}</b><div class="row" style="margin-top:6px"><input id="bg" type="number" inputmode="decimal" value="100" style="flex:1"><span>g</span><button class="primary" id="bAddF">足す</button></div><div class="row wrap" id="bgb" style="margin-top:6px">${gramsButtons()}</div></div>`;
        $('#bgb').addEventListener('click', ev => { const b = ev.target.closest('[data-g]'); if (b) $('#bg').value = b.dataset.g; });
        $('#bAddF').addEventListener('click', () => {
          const g = num($('#bg').value); if (!g) { toast('量を入れてください'); return; }
          const k = g / 100;
          push({ name: f.name, grams: g, foodId: f.id, kcal: r0(f.kcal * k), p: r1((f.p || 0) * k), f: r1((f.f || 0) * k), c: r1((f.c || 0) * k) });
          $('#bPick').innerHTML = ''; q.value = ''; upd(); q.focus();
        });
      });
    } else if (sub === 'my') {
      const mine = S.favs.filter(f => ftype(f) === 'item' || (!isR && ftype(f) === 'recipe')).slice().reverse();
      bx.innerHTML = mine.length ? `<div class="results" id="bRes" style="max-height:34vh">${mine.map(f => `<div class="res" data-fav="${f.id}"><div class="n">${ftype(f) === 'recipe' ? '<span class="badge recipe">レシピ</span> ' : ''}${esc(f.name)}</div><div class="m">${pfcLine(f)}${ftype(f) === 'recipe' ? '（1人前）' : ''}</div></div>`).join('')}</div>` : `<div class="empty">マイメニューに単品がまだありません。</div>`;
      const r0el = $('#bRes');
      if (r0el) r0el.addEventListener('click', e => {
        const r = e.target.closest('[data-fav]'); if (!r) return;
        const f = S.favs.find(x => x.id === r.dataset.fav); if (!f) return;
        push({ name: ftype(f) === 'recipe' ? `${f.name}（1人前）` : f.name, kcal: num(f.kcal), p: num(f.p), f: num(f.f), c: num(f.c) });
      });
    } else {
      bx.innerHTML = `<label class="f">名前<input id="bmName" placeholder="例：カレールウ 2皿分"></label>
        <div class="grid2"><label class="f">量 (g・任意)<input id="bmG" type="number" inputmode="decimal"></label><label class="f">カロリー (kcal)<input id="bmK" type="number" inputmode="decimal"></label></div>
        <div class="grid3"><label class="f">P (g)<input id="bmP" type="number" inputmode="decimal"></label><label class="f">F (g)<input id="bmF" type="number" inputmode="decimal"></label><label class="f">C (g)<input id="bmC" type="number" inputmode="decimal"></label></div>
        <button class="primary" id="bmAdd" style="width:100%">足す</button>`;
      $('#bmAdd').addEventListener('click', () => {
        const k = num($('#bmK').value); if (k == null) { toast('カロリーを入れてください'); return; }
        push({ name: $('#bmName').value.trim() || '材料', grams: num($('#bmG').value) || undefined, kcal: k, p: num($('#bmP').value), f: num($('#bmF').value), c: num($('#bmC').value) });
        ['#bmName', '#bmG', '#bmK', '#bmP', '#bmF', '#bmC'].forEach(id => $(id).value = '');
      });
    }
  };
  $('#bSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { sub = b.dataset.t; body(); } });
  body(); list();
  const after = () => { closeModal(); if (back) openMealModal(back, 'fav', kind); else render(); };
  $('#bSave').addEventListener('click', () => {
    const name = $('#bName').value.trim();
    if (!name) { toast('名前を入れてください'); return; }
    if (!B.items.length) { toast(`${isR ? '材料' : '品'}を1つ以上足してください`); return; }
    const t = sumItems(B.items);
    let rec;
    if (isR) { const sv = num($('#bServ').value) || 1; rec = Object.assign({ type: 'recipe', name, servings: sv, ings: B.items }, roundT({ kcal: t.kcal / sv, p: t.p / sv, f: t.f / sv, c: t.c / sv })); }
    else rec = Object.assign({ type: 'set', name, items: B.items }, roundT(t));
    if (fav) Object.assign(fav, rec); else S.favs.push(Object.assign({ id: uid() }, rec));
    save(); toast(isR ? 'レシピを保存しました' : 'セットを保存しました'); after();
  });
  if (fav) $('#bDel').addEventListener('click', () => {
    if (!confirm(`「${fav.name}」を削除しますか？`)) return;
    S.favs = S.favs.filter(x => x !== fav); save(); toast('削除しました'); after();
  });
}

// ===== AI に聞く =====
// アプリからは AI を直接呼ばない。質問文や写真を、ユーザーが選んだ AI のアプリ・サイトに渡し、答えを貼り付けてもらう。
// 外に出るのは、ユーザーがボタンを押したときの食品名か写真だけ（体重などの記録は渡さない）。
const AIS = {
  share: { label: '共有メニューから選ぶ' },
  gemini: { label: 'Gemini', url: () => 'https://gemini.google.com/app', prefill: false },
  chatgpt: { label: 'ChatGPT', url: q => 'https://chatgpt.com/?q=' + encodeURIComponent(q), prefill: true },
  claude: { label: 'Claude', url: q => 'https://claude.ai/new?q=' + encodeURIComponent(q), prefill: true },
};
const aiLabel = () => (AIS[S.ai] || AIS.share).label;
const AI_FORMAT = '食品: 名前 / 量: 量の目安 / kcal: 数字 / P: 数字 / F: 数字 / C: 数字';
function textPrompt(name) {
  return `「${name}」の一般的な1食分のカロリーと PFC（たんぱく質・脂質・炭水化物）を調べてください。市販品なら、メーカーの栄養成分表示の値を優先してください。\n`
    + `答えの最後に、次の形式で1行だけ書いてください（数字には単位を付けない）。\n${AI_FORMAT}`;
}
function photoPrompt(memo) {
  return `この写真の食事（または栄養成分表示のラベル）のカロリーと PFC（たんぱく質・脂質・炭水化物）を推定してください。${memo ? '内容のメモ：' + memo + '。' : ''}ラベルが写っていれば、その値を使ってください。\n`
    + `答えの最後に、品目ごとに次の形式で1行ずつ書いてください（数字には単位を付けない。合計の行は不要）。\n${AI_FORMAT}`;
}
function copyText(t) { try { return navigator.clipboard.writeText(t).then(() => true, () => false); } catch (e) { return Promise.resolve(false); } }
function askText(name) {
  const q = textPrompt(name), ai = AIS[S.ai] || AIS.share;
  if (!ai.url) {
    if (navigator.share) { navigator.share({ text: q }).catch(() => {}); return; }
    copyText(q).then(ok => toast(ok ? '質問文をコピーしました。AI に貼り付けて送ってください' : 'コピーできませんでした'));
    return;
  }
  const p = copyText(q);
  window.open(ai.url(q), '_blank', 'noopener');
  p.then(ok => toast(ai.prefill ? `${ai.label} を開きました（質問が入っていなければ貼り付けてください）` : (ok ? `質問文をコピーしました。${ai.label} に貼り付けて送ってください` : `${ai.label} を開きました`)));
}
function sharePhoto(file, memo) {
  const q = photoPrompt(memo);
  copyText(q);
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], text: q }).catch(() => {});
  } else {
    toast('この端末では写真を直接渡せません。質問文をコピーしたので、AI に写真と一緒に送ってください');
  }
}
function parseAi(text, fallback) {
  const t = String(text).normalize('NFKC').replace(/\*\*|__|`/g, '');
  const NUM = '(?:約|およそ)?\\s*([\\d,]+(?:\\.\\d+)?)(?:\\s*[〜~\\-–]\\s*([\\d,]+(?:\\.\\d+)?))?';
  const get = (line, re) => { const m = re.exec(line); if (!m) return null; const a = parseFloat(m[1].replace(/,/g, '')), b = m[2] ? parseFloat(m[2].replace(/,/g, '')) : null; return (b != null && isFinite(b)) ? (a + b) / 2 : a; };
  const reK1 = new RegExp('kcal\\s*[:=]?\\s*' + NUM, 'i'), reK2 = new RegExp(NUM + '\\s*kcal', 'i');
  const reP = new RegExp('(?:^|[^A-Za-z])(?:P|たんぱく質|タンパク質|蛋白質)\\s*[:=]?\\s*' + NUM);
  const reF = new RegExp('(?:^|[^A-Za-z])(?:F|脂質)\\s*[:=]?\\s*' + NUM);
  const reC = new RegExp('(?:^|[^A-Za-z])(?:C|炭水化物)\\s*[:=]?\\s*' + NUM);
  const lines = t.split(/\r?\n/).map(l => l.trim()).filter(l => /kcal/i.test(l));
  const strict = lines.filter(l => /(食品|品目|名前)\s*:/.test(l));
  const use = strict.length ? strict : lines.slice(-1);
  const out = [];
  use.forEach(line => {
    const kcal = get(line, reK1) ?? get(line, reK2);
    if (kcal == null) return;
    const nm = /(?:食品|品目|名前)\s*:\s*([^/|]+)/.exec(line), amt = /量\s*:\s*([^/|]+)/.exec(line);
    let name = nm ? nm[1].trim() : '';
    if (/^合計|合計$/.test(name)) return;
    name = name.replace(/^[-・*\d.)\s]+/, '') || fallback || 'AI の推定';
    const amount = amt ? amt[1].trim() : '';
    out.push({ name: amount ? `${name}（${amount}）` : name, kcal: r0(kcal), p: get(line, reP), f: get(line, reF), c: get(line, reC), ai: true });
  });
  return out;
}
// ===== 任意：Gemini API でアプリ内から調べる =====
// 使う人が自分の API キーを設定したときだけ動く。キーは S とは別に保存し、書き出しファイルに含めない。
// 送るのはボタンを押したときの食品名か写真だけ（記録は送らない）。
const GEM_KEY = 'diet.gemkey', GEM_MODEL = 'diet.gemmodel', GEM_API = 'https://generativelanguage.googleapis.com/v1beta/';
const gemKey = () => localStorage.getItem(GEM_KEY) || '';
// 使えるモデルの候補：新しい flash → flash-latest → flash-lite の順
async function gemCandidates(key) {
  const r = await fetch(GEM_API + 'models?pageSize=200', { headers: { 'x-goog-api-key': key } });
  if (!r.ok) { const e = await gemRead(r); throw gemError(e.status, e.msg); }
  const names = ((await r.json()).models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  const ver = (n, lite) => { const m = new RegExp('^gemini-(\\d+(?:\\.\\d+)?)-flash' + (lite ? '-lite' : '') + '$').exec(n); return m ? Number(m[1]) : -1; };
  const byVer = lite => names.filter(n => ver(n, lite) >= 0).sort((a, b) => ver(b, lite) - ver(a, lite));
  const flash = [...byVer(false), ...names.filter(n => n === 'gemini-flash-latest')];
  const lite = [...byVer(true), ...names.filter(n => n === 'gemini-flash-lite-latest')];
  const out = []; for (let i = 0; i < Math.max(flash.length, lite.length); i++) { if (flash[i]) out.push(flash[i]); if (lite[i]) out.push(lite[i]); }
  if (!out.length) throw new Error('この API キーで使える Gemini のモデルが見つかりませんでした。');
  return [...new Set(out)].slice(0, 8);
}
// エラーの中身を読む。429 のときは、どの上限か（quotaId・上限値）と、何秒待てばよいか（retryDelay）も取る
async function gemRead(r) {
  let msg = '', quota = [], retry = 0;
  try {
    const j = await r.json(), er = j.error || {};
    msg = er.message || '';
    (er.details || []).forEach(d => {
      if (/QuotaFailure/.test(d['@type'] || '')) (d.violations || []).forEach(v => quota.push({ id: v.quotaId || v.quotaMetric || '', value: v.quotaValue }));
      if (/RetryInfo/.test(d['@type'] || '')) retry = parseFloat(d.retryDelay) || 0;
    });
    if (!retry) { const m = /retry in ([\d.]+)s/i.exec(msg); if (m) retry = parseFloat(m[1]); }
  } catch (e) {}
  return { ok: false, status: r.status, msg, quota, retry };
}
// 429 以外の失敗を日本語で短く
function stepText(r) {
  if (r.status === 'timeout' || r.status === 'network') return r.msg;
  if (r.status === 200) return '答えが空でした';
  if (r.status === 404) return 'このキーでは使えないモデルです';
  if (r.status === 503 || r.status === 500) return 'Google 側が混んでいます（' + r.status + '）';
  return 'エラー ' + r.status + (r.msg ? '：' + r.msg.slice(0, 60) : '');
}
// 429 の理由を日本語で短く
function quotaText(r) {
  const q = r.quota || [];
  if (q.some(v => String(v.value) === '0')) return '無料枠では使えません（上限 0）';
  const v = q[0];
  if (v) {
    const per = /PerMinute|per_minute/i.test(v.id) ? '1分あたり' : /PerDay|per_day/i.test(v.id) ? '1日あたり' : '';
    return `${per}の上限${v.value ? '（' + v.value + '回）' : ''}に達しました${r.retry ? '。あと約' + Math.ceil(r.retry) + '秒で使えます' : ''}`;
  }
  return (r.retry ? `上限に達しました。あと約${Math.ceil(r.retry)}秒で使えます` : '上限に達しました') + (r.msg ? `（${r.msg.slice(0, 50)}）` : '');
}
function gemError(status, msg) {
  if (status === 400 && /api key/i.test(msg)) return new Error('API キーが正しくありません。設定で入れ直してください。');
  if (status === 403) return new Error('この API キーでは Gemini を使えません（権限がありません）。' + (msg ? '（Google から：' + msg.slice(0, 160) + '）' : ''));
  return new Error(`Gemini からエラーが返りました（${status}）${msg ? '：' + msg.slice(0, 200) : ''}`);
}
let GEM_ABORT = null;   // 「やめる」用
async function gemCall(key, model, parts, search, group) {
  const body = { contents: [{ role: 'user', parts }] };
  if (search) body.tools = [{ google_search: {} }];
  const ctl = new AbortController(), limit = 25000;
  const timer = setTimeout(() => ctl.abort('timeout'), limit);
  const stop = () => ctl.abort('cancel');
  if (GEM_ABORT) GEM_ABORT.add(stop);
  if (group) group.add(() => ctl.abort('won'));   // ほかの問い合わせで答えが出たら止める
  let r;
  try { r = await fetch(GEM_API + 'models/' + model + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: ctl.signal }); }
  catch (e) {
    if (ctl.signal.reason === 'cancel') throw new Error('やめました。');
    if (ctl.signal.reason === 'won') return { ok: false, status: 'won', msg: '' };
    if (ctl.signal.aborted) return { ok: false, status: 'timeout', msg: `${limit / 1000}秒たっても返事がありませんでした` };
    return { ok: false, status: 'network', msg: 'インターネットにつながらないか、通信が切れました' };
  } finally { clearTimeout(timer); if (GEM_ABORT) GEM_ABORT.delete(stop); }
  if (!r.ok) return gemRead(r);
  const j = await r.json();
  const text = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(p => p.text || '').join('').trim();
  return { ok: true, text };
}
// いくつかのモデルに同時に問い合わせ、最初に返ってきた答えを使う（Google 側が混んでいても待たされにくい）。
// 前に使えた組み合わせを先頭に、新しい flash と軽い flash-lite を混ぜて 3 つずつ。使えた組み合わせを覚える。
// 検索つきが上限になったら、1時間は検索なしで問い合わせる
const GEM_NOSEARCH = 'diet.gemnosearch';
async function gemRun(key, parts, onStep) {
  const noSearchUntil = Number(localStorage.getItem(GEM_NOSEARCH) || 0);
  let searchOk = Date.now() > noSearchUntil;
  const saved = (localStorage.getItem(GEM_MODEL) || '').split('|');
  const models = await gemCandidates(key);
  const list = [], seen = new Set();
  const add = (m, sr) => { const id = m + '|' + (sr ? 1 : 0); if (m && !seen.has(id)) { seen.add(id); list.push({ m, sr, id }); } };
  if (saved[0] && (saved[1] === '0' || searchOk)) add(saved[0], saved[1] !== '0');
  if (searchOk) add(models[0], true);
  models.forEach(m => add(m, false));
  const why = [], bad = new Set(); let n = 0;
  const label = a => a.m + (a.sr ? '（検索あり）' : '');
  for (let wave = 0; wave < 2; wave++) {
    const batch = list.filter(a => !a.done && !bad.has(a.m) && (!a.sr || searchOk)).slice(0, 3);
    if (!batch.length) break;
    batch.forEach(a => a.done = true); n += batch.length;
    if (onStep) onStep(`${batch.map(label).join('、')} に同時に問い合わせています（${n}回目まで）`);
    const group = new Set();
    const hit = await new Promise(resolve => {
      let left = batch.length;
      batch.forEach(a => gemCall(key, a.m, parts, a.sr, group).then(r => {
        if (r.ok && r.text) { group.forEach(f => f()); resolve({ a, r }); return; }
        if (r.status !== 'won') {
          const res = r.ok ? { status: 200, msg: '' } : r;
          why.push(`${label(a)}：${res.status === 429 ? quotaText(res) : stepText(res)}`);
          if (res.status === 429 && a.sr) { searchOk = false; localStorage.setItem(GEM_NOSEARCH, Date.now() + 3600000); }
          if (res.status === 404) bad.add(a.m);
          if ((res.status === 400 && /api key/i.test(res.msg)) || res.status === 403) { group.forEach(f => f()); resolve({ fatal: res }); return; }
        }
        if (--left === 0) resolve(null);
      }, e => resolve({ err: e })));
    });
    if (hit && hit.err) throw hit.err;
    if (hit && hit.fatal) throw gemError(hit.fatal.status, hit.fatal.msg);
    if (hit) { localStorage.setItem(GEM_MODEL, hit.a.id); return { text: hit.r.text, model: hit.a.m, search: hit.a.sr }; }
    if (why.some(w => /1分あたり/.test(w))) break;
  }
  if (saved[0]) localStorage.removeItem(GEM_MODEL);
  const zero = why.length && why.filter(w => /上限/.test(w)).length === why.length && why.every(w => /上限 0/.test(w));
  throw new Error((zero ? 'この API キーでは、Gemini の無料枠が使えないようです。Google AI Studio の「API キー」の画面で、プラン（Free / 有料）や利用状況を確かめてください。'
    : 'Gemini から答えをもらえませんでした（Google 側が混んでいるか、利用上限です）。少し時間をおくか、下の「外の AI アプリで聞く」を使ってください。') + '\n' + why.join('\n'));
}
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.85));
  return await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
}
async function gemAsk({ name, file }, onStep) {
  const key = gemKey(); if (!key) throw new Error('API キーが設定されていません。');
  const parts = [{ text: file ? photoPrompt(name) : textPrompt(name) }];
  if (file) parts.push({ inline_data: { mime_type: 'image/jpeg', data: await shrinkImage(file) } });
  return (await gemRun(key, parts, onStep)).text;
}

function renderAiTab(box) {
  const name = AI_NAME; AI_NAME = '';
  const photoNow = AI_PHOTO; AI_PHOTO = false;
  const auto = !!gemKey();
  const verb = auto ? '調べる' : '聞く';
  box.innerHTML = `${auto ? `<div class="muted" style="margin-bottom:6px">⚡ 設定した Gemini で、アプリの中で自動で調べます。送るのは写真か入れた名前だけです。</div>`
      : `<div class="muted" style="margin-bottom:6px">送り先：<b>${esc(aiLabel())}</b>（設定で変えられます）。AI に渡るのは、選んだ写真か入れた名前だけです。</div>`}
    <div class="step"><b>📷 写真で${verb}</b>
      <div class="quick two" style="margin-top:6px">
        <button id="aCamBtn"><span class="ic">📷</span>撮る</button>
        <button id="aPickBtn"><span class="ic">🖼️</span>アルバムから選ぶ</button>
      </div>
      <input type="file" id="aCam" accept="image/*" capture="environment" hidden>
      <input type="file" id="aPick" accept="image/*" hidden>
      <div id="aPhotoBox"></div>
    </div>
    <div class="step"><b>💬 名前で${verb}</b>
      <form id="aForm" class="row" style="margin-top:6px" action="#">
        <input id="aName" type="search" enterkeyhint="search" value="${esc(name)}" placeholder="例：マイプロテイン 抹茶" style="flex:1">
        <button class="primary" id="aAskText" type="submit">${verb}</button>
      </form>
      <div class="muted" style="margin-top:4px">入れたらキーボードの確定（検索）でも${verb === '調べる' ? '調べ始めます' : '聞けます'}。</div>
    </div>
    ${auto ? `<button class="small" id="aOuter">外の AI アプリで聞く（${esc(aiLabel())}）</button>` : ''}
    <div id="aItems"></div>
    <${auto ? 'details' : 'div'} class="step" id="aPasteBox"><${auto ? 'summary' : 'b'} style="font-weight:700">${auto ? 'AI の答え（外の AI アプリの答えを貼るときもここ）' : '② AI の答えをコピーして、ここに貼り付け'}</${auto ? 'summary' : 'b'}>
      <textarea id="aAns" placeholder="AI の答えを全部コピーして、ここに貼り付け" style="margin-top:6px"></textarea>
      <button id="aPaste" style="width:100%;margin-top:6px">📋 コピーした答えを貼り付け</button>
    </${auto ? 'details' : 'div'}>`;
  let outer = !gemKey();   // true：外の AI アプリへ渡す（コピー＆貼り付け）、false：アプリ内で Gemini API を呼ぶ
  let tick = null;
  const busy = on => {
    ['#aAskText', '#aCamBtn', '#aPickBtn'].forEach(id => $(id) && ($(id).disabled = on));
    clearInterval(tick);
    if (!on) return;
    const t0 = Date.now();
    $('#aItems').innerHTML = `<div class="picked">⏳ <span id="aStep">Gemini で調べています</span>… <b id="aSec">0</b>秒
      <div class="muted">いくつかのモデルに同時に聞いて、早く返ってきた答えを使います。</div>
      <button class="small" id="aStop" style="margin-top:6px">やめる</button></div>`;
    $('#aStop').addEventListener('click', () => { if (GEM_ABORT) GEM_ABORT.forEach(f => f()); });
    tick = setInterval(() => { const el = $('#aSec'); if (el) el.textContent = Math.round((Date.now() - t0) / 1000); else clearInterval(tick); }, 1000);
    $('#aItems').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const runGem = async args => {
    busy(true); GEM_ABORT = new Set();
    try { $('#aAns').value = await gemAsk(args, msg => { const el = $('#aStep'); if (el) el.textContent = msg; }); busy(false); show(); }
    catch (e) { busy(false); if ($('#aItems')) $('#aItems').innerHTML = `<div class="alert" style="margin-top:8px;white-space:pre-line">${esc(e.message)}</div>`; }
    finally { GEM_ABORT = null; }
  };
  if ($('#aOuter')) $('#aOuter').addEventListener('click', () => { outer = true; $('#aOuter').textContent = `このあとは ${aiLabel()} で聞きます`; $('#aOuter').disabled = true; $('#aPasteBox').open = true; });
  $('#aForm').addEventListener('submit', e => {
    e.preventDefault();
    const n = $('#aName').value.trim(); if (!n) { toast('食品名を入れてください'); return; }
    $('#aName').blur();   // キーボードを閉じる
    if (outer) askText(n); else runGem({ name: n });
  });
  $('#aCamBtn').addEventListener('click', () => $('#aCam').click());
  $('#aPickBtn').addEventListener('click', () => $('#aPick').click());
  if (photoNow) $('#aCamBtn').focus();
  const onPhoto = e => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    if (!outer) { $('#aPhotoBox').innerHTML = `<img src="${URL.createObjectURL(f)}" alt="" style="max-width:100%;max-height:160px;border-radius:8px;display:block;margin:8px 0">`; runGem({ name: '', file: f }); return; }
    const url = URL.createObjectURL(f);
    $('#aPhotoBox').innerHTML = `<div class="picked"><img src="${url}" alt="" style="max-width:100%;max-height:200px;border-radius:8px;display:block;margin-bottom:8px">
      <button class="primary" id="aSend" style="width:100%">この写真を AI に送る</button>
      <div class="muted" style="margin-top:4px">共有メニューが開くので、使う AI（Gemini など）を選んでください。</div></div>`;
    $('#aSend').addEventListener('click', () => sharePhoto(f, ''));
  };
  $('#aCam').addEventListener('change', onPhoto);
  $('#aPick').addEventListener('change', onPhoto);
  const show = () => {
    const items = parseAi($('#aAns').value, $('#aName').value.trim());
    const box2 = $('#aItems');
    if (!$('#aAns').value.trim()) { box2.innerHTML = ''; return; }
    if (!items.length) { box2.innerHTML = `<div class="alert" style="margin-top:8px">カロリーの行が見つかりませんでした。AI の答えの最後に「${esc(AI_FORMAT)}」の形の行があるか確かめてください。</div>`; return; }
    box2.innerHTML = `<div class="picked"><b>③ 追加する物を選ぶ</b>${items.map((it, i) => `<label class="item" style="cursor:pointer"><input type="checkbox" data-i="${i}" checked style="width:auto">
        <div class="nm"><div>${esc(it.name)}</div><div class="muted">P ${it.p ?? '-'} F ${it.f ?? '-'} C ${it.c ?? '-'}</div></div><div class="kc">${fmt(it.kcal)}</div></label>`).join('')}
      <div class="muted" style="margin:6px 0">AI の値は推定です。ずれていそうなら、追加したあとにタップして直せます。</div>
      <label class="row" style="font-size:14px;margin-bottom:8px"><input type="checkbox" id="aFav" style="width:auto" checked> マイメニューにも保存</label>
      <button class="primary" id="aAdd" style="width:100%">チェックした物を追加</button></div>`;
    $('#aAdd').addEventListener('click', () => {
      const pick = [...box2.querySelectorAll('[data-i]')].filter(c => c.checked).map(c => items[c.dataset.i]);
      if (!pick.length) { toast('追加する物を選んでください'); return; }
      addMeal(pick.map(({ ai, ...it }) => it), $('#aFav').checked);
    });
  };
  $('#aAns').addEventListener('input', show);
  $('#aPaste').addEventListener('click', async () => {
    try { $('#aAns').value = await navigator.clipboard.readText(); show(); }
    catch (e) { toast('貼り付けできませんでした。入力欄を長押しして貼り付けてください'); }
  });
}

function addMeal(items, fav) {
  const slot = $('#mSlot').value;
  const d = day(CUR, true);
  [].concat(items).forEach(item => {
    d.meals.push(Object.assign({ id: uid(), slot }, item));
    if (fav) {
      // 同じ名前・同じカロリーの物がすでにあれば、二重に登録しない
      const name = item.grams ? `${item.name} ${item.grams}g` : item.name;
      if (!S.favs.some(f => (f.type || 'item') === 'item' && f.name === name && num(f.kcal) === num(item.kcal)))
        S.favs.push({ id: uid(), name, kcal: item.kcal, p: item.p, f: item.f, c: item.c });
    }
  });
  save(); closeModal(); render(); toast(fav ? '追加して、マイメニューにも保存しました' : '追加しました');
}
function openEditMeal(id) {
  const d = day(CUR); const m = d && d.meals.find(x => x.id === id); if (!m) return;
  openModal(`<div class="row between"><h2>食事を編集</h2><button class="icon" data-close aria-label="閉じる">✕</button></div>
    <label class="f">区分${slotSelect(m.slot || 'その他')}</label>
    <label class="f">名前<input id="eName" value="${esc(m.name)}"></label>
    <label class="f">カロリー (kcal)<input id="eKcal" type="number" inputmode="decimal" value="${m.kcal ?? ''}"></label>
    <div class="grid3"><label class="f">P (g)<input id="eP" type="number" inputmode="decimal" value="${m.p ?? ''}"></label>
    <label class="f">F (g)<input id="eF" type="number" inputmode="decimal" value="${m.f ?? ''}"></label>
    <label class="f">C (g)<input id="eC" type="number" inputmode="decimal" value="${m.c ?? ''}"></label></div>
    <div class="row" style="margin-top:6px"><button class="danger" id="eDel">削除</button><button class="primary" id="eSave" style="flex:1">保存</button></div>`);
  $('#eSave').addEventListener('click', () => {
    const kcal = num($('#eKcal').value); if (kcal == null) { toast('カロリーを入れてください'); return; }
    Object.assign(m, { slot: $('#mSlot').value, name: $('#eName').value.trim() || '食事', kcal, p: num($('#eP').value), f: num($('#eF').value), c: num($('#eC').value) });
    save(); closeModal(); render(); toast('保存しました');
  });
  $('#eDel').addEventListener('click', () => {
    d.meals = d.meals.filter(x => x.id !== id); cleanupDay(CUR); save(); closeModal(); render(); toast('削除しました');
  });
}
function openExModal() {
  const w = weightOn(CUR);
  openModal(`<div class="row between"><h2>運動を追加</h2><button class="icon" data-close aria-label="閉じる">✕</button></div>
    <div class="seg" id="xSeg"><button data-t="list" class="on">種類から選ぶ</button><button data-t="manual">手入力</button></div>
    <div id="xList">
      <label class="f">種類<select id="xType">${EXERCISES.map((x, i) => `<option value="${i}">${x[0]}（${x[1]}メッツ）</option>`).join('')}</select></label>
      <label class="f">時間（分）<input id="xMin" type="number" inputmode="numeric" value="30"></label>
      <div id="xPv" style="font-weight:700;margin-bottom:6px"></div>
      <div class="muted" style="margin-bottom:10px">安静にしていても使う分を引いた、運動で増えた分だけを足します。${w ? '' : '体重が未入力のため計算できません。'}</div>
    </div>
    <div id="xMan" hidden>
      <label class="f">名前<input id="xName" placeholder="例：スマートウォッチの計測値"></label>
      <label class="f">消費カロリー (kcal)<input id="xKcal" type="number" inputmode="decimal"></label>
    </div>
    <button class="primary" id="xAdd" style="width:100%">追加</button>`);
  let mode = 'list';
  const calc = () => { const [n, m] = EXERCISES[$('#xType').value]; const min = num($('#xMin').value) || 0; const k = w ? exKcal(m, min, w) : null; $('#xPv').textContent = k == null ? '' : `約 ${fmt(k)} kcal`; return { n, m, min, k }; };
  $('#xType').addEventListener('change', calc); $('#xMin').addEventListener('input', calc); calc();
  $('#xSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; mode = b.dataset.t;
    document.querySelectorAll('#xSeg button').forEach(x => x.classList.toggle('on', x === b));
    $('#xList').hidden = mode !== 'list'; $('#xMan').hidden = mode === 'list';
  });
  $('#xAdd').addEventListener('click', () => {
    let item;
    if (mode === 'list') { const { n, m, min, k } = calc(); if (!min || k == null) { toast(w ? '時間を入れてください' : '先に体重を入れてください'); return; } item = { name: n, mets: m, min, kcal: r0(k) }; }
    else { const k = num($('#xKcal').value); if (k == null) { toast('カロリーを入れてください'); return; } item = { name: $('#xName').value.trim() || '運動', kcal: r0(k) }; }
    day(CUR, true).ex.push(Object.assign({ id: uid() }, item)); save(); closeModal(); render(); toast('追加しました');
  });
}

// ===== グラフ =====
function renderDash() {
  const all = sortedDates();
  let h = `<h1>グラフ</h1>
    <div class="seg" style="max-width:360px">${[[30, '30日'], [90, '90日'], [365, '1年'], [0, 'すべて']].map(([v, l]) => `<button data-act="range" data-v="${v}" class="${DASH_RANGE === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (!all.length) { $('#view').innerHTML = h + `<div class="card empty">まだ記録がありません。「記録」から入力するとここにグラフが出ます。</div>`; return; }
  const from = DASH_RANGE ? addDays(today(), -DASH_RANGE + 1) : all[0];
  const rows = all.filter(d => d >= from).map(d => {
    const x = S.days[d], st = dayStats(d), done = d < today();
    return { date: d, weight: num(x.weight), bf: num(x.bf), muscle: num(x.muscle), waist: num(x.waist), steps: num(x.steps),
      kcal: st.intake == null ? null : r0(st.intake), kcalDone: (st.intake == null || !done) ? null : r0(st.intake), bal: (st.balance == null || !done) ? null : r0(st.balance), target: st.target,
      p: st.intake == null ? null : r0(st.p), f: st.intake == null ? null : r0(st.f), c: st.intake == null ? null : r0(st.c) };
  });
  const labels = rows.map(r => md(r.date));
  const G = S.goal;
  // カード
  const latest = k => { for (let i = all.length - 1; i >= 0; i--) { const v = num(S.days[all[i]][k]); if (v != null) return { v, d: md(all[i]) }; } return null; };
  const lastN = (k, n) => { const vs = []; for (let i = all.length - 1; i >= 0 && vs.length < n; i--) { if (all[i] >= today()) continue; if (all[i] < addDays(today(), -n)) break; const st = dayStats(all[i]); const v = k === 'kcal' ? st.intake : st.balance; if (v != null) vs.push(v); } return vs; };
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  function card(label, cur, unit, base, goodIsDown) {
    if (!cur) return `<div class="kpi"><div class="label">${label}</div><div class="value">—</div></div>`;
    let delta = `<div class="delta">${cur.d}</div>`;
    if (base != null) {
      const dv = r1(cur.v - base);
      const cls = dv === 0 ? '' : (goodIsDown ? (dv < 0 ? 'down' : 'up') : (dv > 0 ? 'down' : 'up'));
      delta = `<div class="delta ${cls}">${dv > 0 ? '+' : ''}${dv}（開始 ${base}）・${cur.d}</div>`;
    }
    return `<div class="kpi"><div class="label">${label}</div><div class="value">${cur.v}<small> ${unit}</small></div>${delta}</div>`;
  }
  const k7 = avg(lastN('kcal', 7)), b7 = avg(lastN('bal', 7));
  const balSum = rows.reduce((a, r) => a + (r.bal || 0), 0), balDays = rows.filter(r => r.bal != null).length;
  h += `<div class="cards">
    ${card('体重', latest('weight'), 'kg', num(G.startWeight), true)}
    ${card('体脂肪率', latest('bf'), '%', num(G.startBf), true)}
    ${card('腹囲', latest('waist'), 'cm', null, true)}
    ${card('筋肉量', latest('muscle'), 'kg', null, false)}
    <div class="kpi"><div class="label">直近7日 平均摂取（今日を除く）</div><div class="value">${fmt(k7)}<small> kcal</small></div></div>
    <div class="kpi"><div class="label">直近7日 平均収支（今日を除く）</div><div class="value ${b7 == null ? '' : b7 <= 0 ? 'good' : 'bad'}">${b7 == null ? '—' : (b7 > 0 ? '+' : '') + fmt(b7)}<small> kcal</small></div></div>
    <div class="kpi"><div class="label">期間の収支から見た変化</div><div class="value">${balDays ? (balSum > 0 ? '+' : '') + r1(balSum / 7200) : '—'}<small> kg</small></div><div class="delta">${balDays}日分から（今日を除く・脂肪 7,200kcal＝1kg）</div></div>
  </div>`;
  // 進捗
  const wNow = latest('weight'), bfNow = latest('bf');
  const prog = (title, cur, start, goal, unit) => {
    const pct = Math.max(0, Math.min(100, (start - cur) / (start - goal) * 100));
    return `<div class="progress-title"><span>${title}　<b>${cur}${unit}</b></span><span>開始 ${start}${unit} → 目標 ${goal}${unit}（${r0(pct)}%）</span></div><div class="bar"><div style="width:${pct}%"></div></div>`;
  };
  let ph = '';
  if (wNow && num(G.startWeight) && num(G.weight) && num(G.startWeight) !== num(G.weight)) ph += prog('体重の進捗', wNow.v, num(G.startWeight), num(G.weight), 'kg');
  if (bfNow && num(G.startBf) && num(G.bf) && num(G.startBf) !== num(G.bf)) ph += prog('体脂肪率の進捗', bfNow.v, num(G.startBf), num(G.bf), '%');
  if (ph) h += `<div class="card">${ph}</div>`;
  const panels = [['cWeight', '体重 (kg)'], ['cBal', 'カロリー収支 (kcal) — マイナスが減量方向'], ['cKcal', '摂取カロリー (kcal)'], ['cBf', '体脂肪率 (%)'], ['cWaist', '腹囲 (cm)'], ['cMuscle', '筋肉量 (kg)'], ['cPfc', 'PFC (g)'], ['cSteps', '歩数']];
  panels.forEach(([id, t]) => { h += `<div class="card"><h2>${t}</h2><canvas id="${id}"></canvas></div>`; });
  $('#view').innerHTML = h + sourceNote();

  const D = k => rows.map(r => r[k]);
  const movavg = k => rows.map((r, i) => { if (r[k] == null) return null; const vs = []; for (let j = i; j >= 0 && vs.length < 7; j--) { if (rows[j][k] != null) vs.push(rows[j][k]); } return r1(vs.reduce((a, b) => a + b, 0) / vs.length); });
  const goalLine = (v, label, color) => v != null ? [{ v, label, color }] : [];
  chart('cWeight', { labels, unit: 'kg', series: [{ name: '体重', data: D('weight'), color: '#2563eb' }, { name: '7日平均', data: movavg('weight'), color: '#94a3b8', dash: [5, 4], noDots: true }], goals: goalLine(num(G.weight), '目標 ' + G.weight, '#10b981') });
  chart('cBal', { labels, unit: 'kcal', includeZero: true, series: [{ type: 'bar', name: '収支', data: D('bal'), colorFn: v => v <= 0 ? '#34d399' : '#f87171' }, { name: '7日平均', data: movavg('bal'), color: '#4f46e5', dash: [5, 4], noDots: true }] });
  chart('cKcal', { labels, unit: 'kcal', series: [{ type: 'bar', name: '摂取', data: D('kcal'), colorFn: (v, i) => rows[i].target == null ? '#94a3b8' : v <= rows[i].target ? '#34d399' : '#f87171' }, { name: '目標', data: rows.map(r => r.kcal == null || r.target == null ? null : r0(r.target)), color: '#10b981', dash: [3, 3], noDots: true, lineWidth: 1.5 }, { name: '7日平均', data: movavg('kcalDone'), color: '#4f46e5', dash: [5, 4], noDots: true }], min: 0 });
  chart('cBf', { labels, unit: '%', series: [{ data: D('bf'), color: '#f59e0b' }], goals: goalLine(num(G.bf), '目標 ' + G.bf + '%', '#10b981') });
  chart('cWaist', { labels, unit: 'cm', series: [{ data: D('waist'), color: '#10b981' }] });
  chart('cMuscle', { labels, unit: 'kg', series: [{ data: D('muscle'), color: '#16a34a' }] });
  chart('cPfc', { labels, unit: 'g', series: [{ name: 'P', data: D('p'), color: '#ef4444' }, { name: 'F', data: D('f'), color: '#f59e0b' }, { name: 'C', data: D('c'), color: '#3b82f6' }], min: 0 });
  chart('cSteps', { labels, unit: '歩', series: [{ type: 'bar', data: D('steps'), color: '#60a5fa' }], min: 0 });
}

// 既存の自分用ダッシュボードの canvas 描画をもとにしたもの（外部ライブラリなし）
function chart(id, cfg) {
  const cv = document.getElementById(id); if (!cv) return;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth || 320, H = 220;
  cv.width = W * dpr; cv.height = H * dpr;
  const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
  ctx.font = '11px sans-serif';
  const vals = []; cfg.series.forEach(s => s.data.forEach(v => { if (v != null) vals.push(v); })); (cfg.goals || []).forEach(g => vals.push(g.v));
  if (!cfg.series.some(s => s.data.some(v => v != null))) { ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center'; ctx.fillText('まだデータがありません', W / 2, H / 2); cv._hit = null; return; }
  if (cfg.includeZero) vals.push(0);
  let mn = Math.min(...vals), mx = Math.max(...vals);
  if (cfg.min != null) mn = Math.min(mn, cfg.min);
  let sp = (mx - mn) || Math.abs(mx) || 1;
  if (cfg.min == null || mn !== cfg.min) mn -= sp * 0.08;
  mx += sp * 0.08;
  const raw = (mx - mn) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), nrm = raw / mag;
  const tick = (nrm <= 1 ? 1 : nrm <= 2 ? 2 : nrm <= 2.5 ? 2.5 : nrm <= 5 ? 5 : 10) * mag;
  mn = Math.floor(mn / tick) * tick; mx = Math.ceil(mx / tick) * tick; sp = mx - mn;
  const ticks = []; for (let v = mn; v <= mx + tick / 2; v += tick) ticks.push(Math.round(v / tick) * tick);
  const pL = 44, pR = 10, pT = 16, pB = 24, n = cfg.labels.length;
  const X = i => pL + (n <= 1 ? 0.5 : i / (n - 1)) * (W - pL - pR);
  const Y = v => pT + (1 - (v - mn) / sp) * (H - pT - pB);
  ctx.strokeStyle = '#eef2f7'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ticks.forEach(v => { const y = Y(v); ctx.beginPath(); ctx.moveTo(pL, y); ctx.lineTo(W - pR, y); ctx.stroke(); ctx.fillText(Number(v.toFixed(2)).toLocaleString('ja-JP'), pL - 6, y); });
  if (cfg.includeZero) { ctx.save(); ctx.strokeStyle = '#94a3b8'; ctx.beginPath(); ctx.moveTo(pL, Y(0)); ctx.lineTo(W - pR, Y(0)); ctx.stroke(); ctx.restore(); }
  ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const step = Math.max(1, Math.ceil(n / 6));
  const lastLeft = W - pR + 2 - ctx.measureText(cfg.labels[n - 1]).width;
  for (let i = 0; i < n; i += step) { if (n > 1 && X(i) + ctx.measureText(cfg.labels[i]).width / 2 > lastLeft - 6) continue; ctx.fillText(cfg.labels[i], X(i), H - pB + 6); }
  if (n > 1) { ctx.textAlign = 'right'; ctx.fillText(cfg.labels[n - 1], W - pR + 2, H - pB + 6); }
  (cfg.goals || []).forEach(g => {
    const gy = Y(g.v);
    ctx.save(); ctx.strokeStyle = g.color || '#f43f5e'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(pL, gy); ctx.lineTo(W - pR, gy); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = g.color || '#f43f5e'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'left'; ctx.fillText(g.label, pL + 4, gy - 2);
    ctx.restore();
  });
  cfg.series.forEach(s => {
    if (s.type === 'bar') {
      const bw = Math.max(2, Math.min(18, (W - pL - pR) / n * 0.6));
      const base = cfg.includeZero ? Y(0) : H - pB;
      s.data.forEach((v, i) => { if (v == null) return; ctx.fillStyle = s.colorFn ? s.colorFn(v, i) : (s.color || '#94a3b8'); const y = Y(v); ctx.fillRect(X(i) - bw / 2, Math.min(y, base), bw, Math.abs(base - y)); });
    } else {
      ctx.save(); ctx.strokeStyle = s.color; ctx.lineWidth = s.lineWidth || 2; ctx.lineJoin = 'round';
      if (s.dash) ctx.setLineDash(s.dash);
      let started = false; ctx.beginPath();
      s.data.forEach((v, i) => { if (v == null) return; const x = X(i), y = Y(v); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); });
      ctx.stroke(); ctx.restore();
      if (!s.noDots && n <= 120) s.data.forEach((v, i) => { if (v == null) return; ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(X(i), Y(v), 2.6, 0, 7); ctx.fill(); });
    }
  });
  const named = cfg.series.filter(s => s.name);
  if (named.length > 1) {
    let lx = pL + 4; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    named.forEach(s => { ctx.fillStyle = s.color || '#34d399'; ctx.fillRect(lx, 2, 8, 8); ctx.fillStyle = '#475569'; ctx.fillText(s.name, lx + 11, 1); lx += ctx.measureText(s.name).width + 26; });
  }
  const rowsHit = [];
  for (let i = 0; i < n; i++) {
    const items = [];
    cfg.series.forEach(s => { if (s.data[i] == null) return; items.push({ name: s.name || '', color: s.colorFn ? s.colorFn(s.data[i], i) : s.color, val: s.data[i] }); });
    rowsHit.push({ label: cfg.labels[i], items });
  }
  cv._hit = { xs: cfg.labels.map((_, i) => X(i)), rows: rowsHit, unit: cfg.unit || '' };
  attachTip(cv);
}
let TT = null;
function attachTip(cv) {
  if (cv._tipOn) return; cv._tipOn = true;
  if (!TT) { TT = document.createElement('div'); TT.style.cssText = 'position:fixed;pointer-events:none;background:rgba(15,23,42,.92);color:#fff;font-size:12px;line-height:1.6;padding:6px 9px;border-radius:8px;z-index:90;display:none;white-space:nowrap'; document.body.appendChild(TT); }
  const show = e => {
    const hit = cv._hit; if (!hit) return;
    const rect = cv.getBoundingClientRect(), mx = e.clientX - rect.left;
    let best = -1, bd = 1e9;
    hit.xs.forEach((x, i) => { const d = Math.abs(x - mx); if (d < bd) { bd = d; best = i; } });
    const r = hit.rows[best]; if (!r || !r.items.length) { TT.style.display = 'none'; return; }
    TT.innerHTML = '<b>' + esc(r.label) + '</b>' + r.items.map(it => `<br><span style="color:${it.color}">■</span> ${esc(it.name ? it.name + ': ' : '')}${(it.val > 0 && hit.unit === 'kcal' && it.name === '収支' ? '+' : '') + it.val.toLocaleString('ja-JP')}${esc(hit.unit)}`).join('');
    TT.style.display = 'block';
    TT.style.left = Math.max(8, Math.min(e.clientX + 12, window.innerWidth - TT.offsetWidth - 8)) + 'px';
    TT.style.top = Math.max(8, e.clientY - TT.offsetHeight - 14) + 'px';
    clearTimeout(attachTip._t); attachTip._t = setTimeout(() => TT.style.display = 'none', 3000);
  };
  cv.addEventListener('pointerdown', show);
  cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') show(e); });
  cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') TT.style.display = 'none'; });
}
let rsT; window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { if (TAB === 'dash') renderDash(); }, 200); });

// ===== 履歴 =====
function renderHist() {
  const ds = sortedDates().reverse();
  let h = `<h1>履歴</h1>`;
  if (!ds.length) { $('#view').innerHTML = h + `<div class="card empty">まだ記録がありません。</div>`; return; }
  h += `<div class="card hist">`;
  ds.slice(0, HIST_N).forEach(d => {
    const st = dayStats(d), x = S.days[d];
    const parts = [];
    if (st.intake != null) parts.push(`摂取 ${fmt(st.intake)}`);
    if (st.balance != null) parts.push(`<span class="${st.balance <= 0 ? 'good' : 'bad'}">収支 ${st.balance > 0 ? '+' : ''}${fmt(st.balance)}</span>`);
    if (x.weight != null) parts.push(`${x.weight}kg`);
    h += `<div class="day" data-act="openday" data-date="${d}"><div><b>${jpDate(d)}</b><div class="muted">${d.slice(0, 4)}年${x.note ? ' ・ ' + esc(x.note.slice(0, 24)) : ''}</div></div><div style="text-align:right;font-size:13px">${parts.join('<br>') || '<span class="muted">—</span>'}</div></div>`;
  });
  h += `</div>`;
  if (ds.length > HIST_N) h += `<button data-act="more" style="width:100%">もっと見る</button>`;
  $('#view').innerHTML = h;
}

// ===== 設定 =====
function renderSettings() {
  const p = S.profile, g = S.goal;
  const opt = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`;
  let h = `<h1>設定</h1>`;
  if (!profileReady()) h += `<div class="alert">はじめに、あなたの情報を入れてください。データはこの端末の中だけに保存され、外部には送られません。</div>`;
  h += `<div class="card"><h2>あなたの情報</h2>
    <div class="grid2">
      <label class="f">性別<select id="sSex">${opt('', '選んでください', p.sex || '')}${opt('male', '男性', p.sex)}${opt('female', '女性', p.sex)}</select></label>
      <label class="f">生年月日<input id="sBirth" type="date" value="${p.birth || ''}" max="${today()}"></label>
      <label class="f">身長 (cm)<input id="sHeight" type="number" inputmode="decimal" step="0.1" value="${p.height ?? ''}"></label>
      <label class="f">体重 (kg)<input id="sWeight" type="number" inputmode="decimal" step="0.1" value="${p.weight ?? ''}" placeholder="記録があればそちらを優先"></label>
    </div>
    <label class="f">ふだんの活動量（運動は別に記録するので、運動を除いて選んでください）
      <select id="sPal">${opt(1.4, '低い：座っている時間がほとんど（1.4）', p.pal || 1.5)}${opt(1.5, 'ふつう：座り仕事中心で、通勤や家事で動く（1.5）', p.pal || 1.5)}${opt(1.7, '高い：立ち仕事や移動が多い（1.7）', p.pal || 1.5)}</select></label>
  </div>
  <div class="card"><h2>目標</h2>
    <div class="grid2">
      <label class="f">目標体重 (kg)<input id="gWeight" type="number" inputmode="decimal" step="0.1" value="${g.weight ?? ''}"></label>
      <label class="f">期限（任意）<input id="gDate" type="date" value="${g.date || ''}"></label>
      <label class="f">期限がないときのペース<select id="gPace">${[0.25, 0.5, 0.75].map(v => opt(v, `1週間に ${v}kg`, g.pace || 0.25)).join('')}</select></label>
      <label class="f">目標体脂肪率 (%・任意)<input id="gBf" type="number" inputmode="decimal" step="0.1" value="${g.bf ?? ''}"></label>
      <label class="f">開始日<input id="gStart" type="date" value="${g.startDate || ''}"></label>
      <label class="f">開始時の体重 (kg)<input id="gStartW" type="number" inputmode="decimal" step="0.1" value="${g.startWeight ?? ''}"></label>
      <label class="f">開始時の体脂肪率 (%)<input id="gStartBf" type="number" inputmode="decimal" step="0.1" value="${g.startBf ?? ''}"></label>
    </div>
    <div class="muted">開始時の値は空欄なら、保存したときの最新の記録が入ります。グラフの進捗に使います。</div>
  </div>
  <button class="primary" id="sSave" style="width:100%;margin-bottom:10px">保存</button>
  <div class="card" id="calcPv"></div>`;

  h += `<div class="card"><h2>マイメニュー（単品・セット・レシピ）</h2>
    <div class="row" style="margin-bottom:6px"><button class="small" id="sNewSet" style="flex:1">＋ セットを作る</button><button class="small" id="sNewRecipe" style="flex:1">＋ レシピを作る</button></div>`;
  if (!S.favs.length) h += `<div class="empty">まだありません。検索・AI・手入力で追加した物は、自動でここに保存されます。</div>`;
  S.favs.slice().reverse().forEach(f => {
    const t = ftype(f);
    h += `<div class="item"><div class="nm"><div>${t !== 'item' ? `<span class="badge ${t}">${FAV_TYPES[t]}</span> ` : ''}${esc(f.name)}</div><div class="muted">${favSub(f)}</div></div>
      ${t !== 'item' ? `<button class="small" data-editfav="${f.id}">直す</button>` : ''}<button class="icon" data-delfav="${f.id}" aria-label="削除">✕</button></div>`;
  });
  h += `</div>`;

  h += `<div class="card"><h2>AI に聞く</h2>
    <label class="f">使う AI<select id="sAi">${Object.entries(AIS).map(([k, v]) => opt(k, v.label, S.ai)).join('')}</select></label>
    <div class="muted">成分表にない食品を調べるときに開く AI です。写真で聞くときは、どれを選んでいても共有メニューから送ります。アプリから AI へ記録が送られることはありません。</div>
    <details style="margin-top:10px" ${gemKey() ? 'open' : ''}><summary style="font-size:13px;font-weight:600;cursor:pointer">任意：アプリの中で自動で調べる（Gemini API キー）</summary>
      <div class="muted" style="line-height:1.7;margin:6px 0">
        Google の Gemini API キーを入れると、コピーや貼り付けをせずに、アプリの中で AI が調べて値を入れます。使わなくても、上の方法でいつでも聞けます。<br>
        ・キーは <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a> で無料で作れます（Google アカウントが必要）。<br>
        ・送られるのは、ボタンを押したときの食品名か写真だけです。<br>
        ・無料の範囲では、送った内容が Google のサービス改善に使われることがあります。<br>
        ・キーはこの端末にだけ保存し、「書き出し」のファイルにも含めません。
      </div>
      <input id="gKey" type="password" autocomplete="off" placeholder="API キーを貼り付け" value="${esc(gemKey())}">
      <div class="row" style="margin-top:6px"><button class="primary small" id="gSave">保存して確かめる</button>${gemKey() ? '<button class="small danger" id="gDel">キーを消す</button>' : ''}</div><div class="muted" id="gMsg" style="white-space:pre-line;margin-top:6px"></div><div></div>
    </details>
  </div>`;
  h += `<div class="card"><h2>データ（機種変更・バックアップ）</h2>
    <div class="muted" style="margin-bottom:8px">データはこの端末のブラウザの中だけにあります。機種変更の前や、ときどき「書き出し」でファイルに保存してください。新しい端末では「読み込み」でそのファイルを選びます。</div>
    <div class="row wrap">
      <button id="dExport">書き出し（JSON）</button>
      <button id="dImport">読み込み（JSON）</button>
      <button id="dCsv">CSV を取り込む</button>
    </div>
    <div class="muted" style="margin-top:6px">CSV は date, weight_kg, waist_cm, bf_pct, muscle_kg, steps, kcal, protein_g, fat_g, carb_g, note の列を読み取り、今のデータに追加します（同じ日の同じ項目は上書き）。</div>
    <input type="file" id="fJson" accept=".json,application/json" hidden>
    <input type="file" id="fCsv" accept=".csv,text/csv" hidden>
    <div style="margin-top:12px"><button class="danger" id="dClear">すべてのデータを削除</button></div>
  </div>`;
  h += `<div class="card"><h2>このアプリについて</h2><div class="muted" style="line-height:1.8">
    ・基礎代謝は国立健康・栄養研究所の式で計算し、活動量をかけて1日の消費の目安を出します。<br>
    ・運動は「(メッツ − 1) × 体重 × 時間 × 1.05」で、運動で増えた分だけを足します。<br>
    ・脂肪 1kg ≈ 7,200kcal として、目標の期限やペースから1日の目標の赤字を出します。<br>
    ・数値はすべて目安です。持病のある方や妊娠中の方は医師に相談してください。<br>
    ・データはこの端末の中だけに保存され、外部には送信されません。</div></div>`;
  $('#view').innerHTML = h + sourceNote();

  const pv = () => {
    const st = dayStats(today());
    $('#calcPv').innerHTML = st.bmr == null ? `<div class="muted">情報を入れて保存すると、ここに計算結果が出ます。</div>`
      : `<h2>今日の計算結果</h2><div class="muted" style="line-height:1.8">基礎代謝 <b>${fmt(st.bmr)}</b> kcal ・ 1日の消費（運動を除く） <b>${fmt(st.base)}</b> kcal<br>`
        + (st.target != null ? `目標の赤字 <b>${fmt(st.deficit)}</b> kcal/日 ・ 目標の摂取 <b>${fmt(st.target)}</b> kcal/日（運動なしの日）` : '目標体重を入れると、目標の摂取量が出ます。')
        + (st.warn.length ? '<br>' + st.warn.map(w => '⚠️ ' + esc(w)).join('<br>') : '') + `</div>`;
  };
  pv();
  $('#sSave').addEventListener('click', () => {
    Object.assign(S.profile, { sex: $('#sSex').value || undefined, birth: $('#sBirth').value || undefined, height: num($('#sHeight').value), weight: num($('#sWeight').value), pal: num($('#sPal').value) || 1.5 });
    Object.assign(S.goal, { weight: num($('#gWeight').value), date: $('#gDate').value || undefined, pace: num($('#gPace').value) || 0.25, bf: num($('#gBf').value),
      startDate: $('#gStart').value || undefined, startWeight: num($('#gStartW').value), startBf: num($('#gStartBf').value) });
    fillStart();
    save(); renderSettings(); toast('保存しました');
  });
  $('#view').querySelectorAll('[data-delfav]').forEach(b => b.addEventListener('click', () => {
    const f = S.favs.find(x => x.id === b.dataset.delfav);
    if (f && confirm(`「${f.name}」をマイメニューから外しますか？`)) { S.favs = S.favs.filter(x => x !== f); save(); renderSettings(); }
  }));
  $('#view').querySelectorAll('[data-editfav]').forEach(b => b.addEventListener('click', () => {
    const f = S.favs.find(x => x.id === b.dataset.editfav); if (f) openBuilder(ftype(f), f);
  }));
  $('#sNewSet').addEventListener('click', () => openBuilder('set'));
  $('#sNewRecipe').addEventListener('click', () => openBuilder('recipe'));
  $('#sAi').addEventListener('change', e => { S.ai = e.target.value; save(); toast('保存しました'); });
  $('#gSave').addEventListener('click', async () => {
    const k = $('#gKey').value.trim(); if (!k) { toast('API キーを入れてください'); return; }
    $('#gMsg').textContent = '確かめています…';
    localStorage.removeItem(GEM_MODEL);
    try {
      const r = await gemRun(k, [{ text: textPrompt('ごはん 茶碗1杯') }]);
      localStorage.setItem(GEM_KEY, k); renderSettings();
      toast(`使えます（${r.model}${r.search ? '・Google 検索あり' : ''}）。保存しました`);
    } catch (e) { $('#gMsg').textContent = e.message; }
  });
  if ($('#gDel')) $('#gDel').addEventListener('click', () => { localStorage.removeItem(GEM_KEY); localStorage.removeItem(GEM_MODEL); renderSettings(); toast('キーを消しました'); });
  $('#dExport').addEventListener('click', exportJson);
  $('#dImport').addEventListener('click', () => $('#fJson').click());
  $('#dCsv').addEventListener('click', () => $('#fCsv').click());
  $('#fJson').addEventListener('change', e => { const f = e.target.files[0]; if (f) importJson(f); e.target.value = ''; });
  $('#fCsv').addEventListener('change', e => { const f = e.target.files[0]; if (f) importCsv(f); e.target.value = ''; });
  $('#dClear').addEventListener('click', () => {
    if (!confirm('この端末のすべての記録・設定・マイメニューを削除します。元に戻せません。先に「書き出し」をしておくと安全です。削除しますか？')) return;
    S = blank(); save(); localStorage.removeItem(GEM_KEY); localStorage.removeItem(GEM_MODEL); renderSettings(); toast('削除しました');
  });
}
function fillStart() {
  const g = S.goal, ds = sortedDates();
  if (!g.startDate) g.startDate = ds.find(d => S.days[d].weight != null) || today();
  if (g.startWeight == null) { const w = latestOn(g.startDate, 'weight'); g.startWeight = w ? w.v : (ds.map(d => S.days[d].weight).find(v => v != null) ?? num(S.profile.weight)); }
  if (g.startBf == null) { const b = ds.filter(d => d >= g.startDate).map(d => S.days[d].bf).find(v => v != null); if (b != null) g.startBf = b; }
}
function sourceNote() {
  return `<footer class="src">食品データ：日本食品標準成分表（八訂）増補2023年から引用（文部科学省）。<br>数値は目安です。データはこの端末の中だけに保存されます。<br>版：${APP_VERSION}</footer>`;
}

// ===== 書き出し・読み込み =====
function exportJson() {
  const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `diet-backup-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('書き出しました（ダウンロードフォルダ）');
}
function readText(file) { return new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^﻿/, '')); r.onerror = ng; r.readAsText(file, 'utf-8'); }); }
async function importJson(file) {
  try {
    const d = JSON.parse(await readText(file));
    if (!d || typeof d !== 'object' || typeof d.days !== 'object') throw new Error('形式が違います');
    const n = Object.keys(d.days).length;
    if (!confirm(`${n}日分の記録を読み込みます。今この端末にあるデータは置き換わります。よろしいですか？`)) return;
    S = migrate(d); save(); CUR = today(); render(); toast('読み込みました');
  } catch (e) { alert('読み込めませんでした：' + e.message); }
}
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}
async function importCsv(file) {
  try {
    const rows = parseCsv(await readText(file));
    if (rows.length < 2) throw new Error('データがありません');
    const head = rows[0].map(h => h.trim().toLowerCase());
    const ix = k => head.indexOf(k);
    if (ix('date') < 0) throw new Error('date 列が見つかりません');
    const map = { weight: 'weight_kg', waist: 'waist_cm', bf: 'bf_pct', muscle: 'muscle_kg', steps: 'steps' };
    let n = 0;
    rows.slice(1).forEach(r => {
      const date = (r[ix('date')] || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const d = day(date, true);
      Object.entries(map).forEach(([k, col]) => { const v = ix(col) >= 0 ? num(r[ix(col)]) : null; if (v != null) d[k] = v; });
      const note = ix('note') >= 0 ? (r[ix('note')] || '').trim() : '';
      if (note) d.note = note;
      const kcal = ix('kcal') >= 0 ? num(r[ix('kcal')]) : null;
      if (kcal != null) {
        d.meals = d.meals.filter(m => !m.imported);
        const g = c => ix(c) >= 0 ? num(r[ix(c)]) : null;
        d.meals.push({ id: uid(), slot: 'その他', name: '取り込み（1日の合計）', imported: true, kcal, p: g('protein_g'), f: g('fat_g'), c: g('carb_g') });
      }
      cleanupDay(date); n++;
    });
    fillStart();
    save(); render(); toast(`${n}日分を取り込みました`);
  } catch (e) { alert('取り込めませんでした：' + e.message); }
}

// ===== 起動 =====
go(profileReady() ? 'today' : 'settings');
// 新しい版を見つけたら入れ替えて読み込み直す（開き直したときにも確かめる）
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading || !$('#modal').hidden) return;   // 入力の途中では読み込み直さない
    reloading = true; location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}
