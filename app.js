'use strict';
const LANGS = [
  ['sixian', '四縣', '四'], ['hailu', '海陸', '海'], ['dapu', '大埔', '大'],
  ['raoping', '饒平', '平'], ['zhaoan', '詔安', '安'], ['nansixian', '南四縣', '南'],
];
const LANG_NAME = Object.fromEntries(LANGS.map(l => [l[0], l[1]]));
const AUDIO_BASE = 'https://hakkadict.moe.edu.tw/static/audio/';
// entry: [head, pron, plain, cats, alt, pos, def, example, similar, antonym, categories, audio]
const cache = {};       // lang -> entries
const charAudio = {};   // lang -> {char: audioFile}
let selected = new Set(JSON.parse(localStorage.getItem('langs') || '["sixian"]'));
if (!selected.size) selected = new Set(['sixian']);
let scope = 'hakka', regexMode = false;
let results = [], shown = 0;
const PAGE = 60;
const $ = id => document.getElementById(id);
const esc = s => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function loadLang(lang) {
  if (cache[lang]) return cache[lang];
  const res = await fetch('data/' + lang + '.json.gz.b64');
  if (!res.ok) throw new Error('資料載入失敗 ' + lang);
  if (!('DecompressionStream' in window))
    throw new Error('瀏覽器不支援 gzip 解壓，請更新瀏覽器');
  const b64 = (await res.text()).replace(/\s+/g, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const text = await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const entries = JSON.parse(text);
  cache[lang] = entries;
  const map = {};
  for (const e of entries) if ([...e[0]].length === 1 && e[11] && !map[e[0]]) map[e[0]] = e[11];
  charAudio[lang] = map;
  return entries;
}
async function loadSelected() {
  $('status').textContent = '載入辭典資料…';
  await Promise.all([...selected].map(loadLang));
  $('status').textContent = '';
}

/* ---------- 查詢 ---------- */
const isHanzi = s => /[^\x00-\xff]/.test(s) && !/[a-zA-Z0-9]/.test(s);
const stripTone = s => s.replace(/[ˊˇˋˆ⁺^+]/g, '');

function matchEntry(e, q) {
  // 回傳 2 精確 / 1 模糊 / 0 無
  const head = e[0], plain = e[2], cats = e[3];
  if (scope === 'chinese') {
    const def = e[6];
    if (def === q || def.startsWith(q + '。') || def.startsWith(q + '，')) return 2;
    return def.includes(q) ? 1 : 0;
  }
  if (regexMode) {
    let re; try { re = new RegExp(q); } catch { return 0; }
    if (re.test(head)) return re.test(head) && head.replace(re, '') === '' ? 2 : 1;
    if (re.test(plain) || re.test(plain.replace(/ /g, ''))) return 1;
    return 0;
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  // 疊字代號 AA / ABB / AABB / ABC
  if (/^[A-D]{2,4}$/.test(q)) {
    const chars = [...head];
    if (chars.length !== q.length) return 0;
    const map = {};
    for (let i = 0; i < q.length; i++) {
      if (map[q[i]] === undefined) map[q[i]] = chars[i];
      else if (map[q[i]] !== chars[i]) return 0;
    }
    // 不同字母須不同字（ABC）
    if (new Set(Object.values(map)).size !== Object.keys(map).length) return 0;
    return 2;
  }
  // w / y 代號（可與漢字、拼音混合，空格或連寫）
  if (/[wy]/.test(q) && !/^[a-z]*[wy][a-z]*$/.test(q.replace(/\s/g, '')) === false && tokens.every(t => /^[wy]+$/.test(t) || isHanzi(t) || /^[a-z]+\d?$/.test(t))) {
    const units = [];
    for (const t of tokens) {
      if (/^[wy]+$/.test(t)) units.push(...[...t].map(c => ({type: c})));
      else if (isHanzi(t)) units.push(...[...t].map(c => ({type: 'h', v: c})));
      else units.push({type: 'p', v: t});
    }
    const chars = [...head], syls = plain ? plain.split(' ') : [];
    // w 對漢字、y 對音節：以音節數為準對齊
    if (units.length !== syls.length && units.some(u => u.type === 'y')) return 0;
    if (units.every(u => u.type === 'w') && units.length !== chars.length) return 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (u.type === 'h' && chars[i] !== u.v) return 0;
      if (u.type === 'p' && !sylMatch(syls[i] || '', cats[i] || '', u.v)) return 0;
    }
    return 2;
  }
  // 拼音（可帶聲調數字/符號，空格或連寫）
  if (/^[a-zˊˇˋˆ⁺^+\d\s]+$/.test(q)) {
    const syls = plain ? plain.split(' ') : [];
    const qtoks = q.split(/\s+/).filter(Boolean);
    if (qtoks.length === 1 && !/\d/.test(q) && !/[ˊˇˋˆ⁺^+]/.test(q)) {
      const joined = syls.join('');
      if (joined === q) return 2;
      if (syls.includes(q)) return 2;
      return joined.includes(q) ? 1 : 0;
    }
    if (qtoks.length > syls.length) return 0;
    let exact = qtoks.length === syls.length;
    for (let i = 0; i < qtoks.length; i++) {
      if (!sylMatch(syls[i], cats[i], qtoks[i])) {
        // 允許從任一音節開始的部分符合
        let ok = false;
        for (let s = 1; s + qtoks.length <= syls.length && !ok; s++)
          ok = qtoks.every((t, j) => sylMatch(syls[s + j], cats[s + j], t));
        return ok ? 1 : 0;
      }
    }
    return exact ? 2 : 1;
  }
  // 漢字
  if (head === q) return 2;
  return head.includes(q) ? 1 : 0;
}
function sylMatch(syl, cat, token) {
  const m = token.match(/^([a-z]+)([0-7]|[ˊˇˋˆ⁺^+]|)$/);
  if (!m) return stripTone(token) === syl;
  if (m[1] !== syl) return false;
  if (!m[2] || m[2] === '0') return true;
  if (/[0-7]/.test(m[2])) return m[2] === cat;
  return true; // 聲調符號寬鬆比對
}

async function search(q, opts = {}) {
  q = q.trim();
  if (!q) { results = []; render(); return; }
  await loadSelected();
  const tokens = q.split(/\s+/).filter(Boolean);
  let found = [];
  if (scope === 'hakka' && !regexMode && tokens.length > 1 && tokens.every(isHanzi)) {
    // 空格多詞逐詞查
    let hitWords = 0;
    for (const t of tokens) {
      let any = false;
      for (const lang of selected) for (const e of cache[lang]) {
        const m = matchEntry(e, t);
        if (m) { found.push({e, lang, m}); any = true; }
      }
      if (any) hitWords++;
    }
    $('status').textContent = `找到 ${hitWords}/${tokens.length} 個詞（${found.length} 筆）`;
  } else {
    for (const lang of selected) for (const e of cache[lang]) {
      const m = matchEntry(e, q);
      if (m) found.push({e, lang, m});
    }
    if (!found.length && !opts.noFallback) {
      // 客語/華語自動 fallback
      const other = scope === 'hakka' ? 'chinese' : 'hakka';
      const keep = scope; scope = other;
      for (const lang of selected) for (const e of cache[lang]) {
        const m = matchEntry(e, q);
        if (m) found.push({e, lang, m});
      }
      if (found.length) {
        setScope(other);
        $('status').textContent = (keep === 'hakka' ? '客語' : '華語') + '找不到，改以' +
          (other === 'hakka' ? '客語' : '華語') + '查詢';
      } else scope = keep;
    }
  }
  found.sort((a, b) => b.m - a.m || a.e[0].length - b.e[0].length);
  results = found; shown = 0;
  render(opts.expandWord);
}

/* ---------- 呈現 ---------- */
function entryHTML(r, expand) {
  const e = r.e, multi = selected.size > 1 || r.forceLang;
  const len = [...e[0]].length;
  const cls = len >= 14 ? 'xlong' : len >= 7 ? 'long' : '';
  return `<article class="entry" data-lang="${r.lang}" data-head="${esc(e[0])}">
    <div class="entry-head">
      <span class="headword ${cls}">${esc(e[0])}</span>
      ${multi ? `<span class="tag">${LANG_NAME[r.lang]}</span>` : ''}
      ${e[5] ? `<span class="tag pos">${esc(e[5])}</span>` : ''}
      <button class="icon-btn play" aria-label="播放發音">🔊</button>
      <button class="icon-btn toggle" aria-label="展開">${expand ? '▾' : '▸'}</button>
    </div>
    <div class="pron">${esc(e[1])}${e[4] ? ` <span class="alt">（${esc(e[4])}）</span>` : ''}</div>
    <div class="def">${esc(e[6])}</div>
    <div class="detail" ${expand ? '' : 'hidden'}>
      ${e[7] ? `<p>${esc(e[7])}</p>` : ''}
      ${e[8] ? `<p><span class="lbl">相似詞</span> ${esc(e[8])}</p>` : ''}
      ${e[9] ? `<p><span class="lbl">相反詞</span> ${esc(e[9])}</p>` : ''}
      ${e[10] ? `<p><span class="lbl">分類</span> ${esc(e[10])}</p>` : ''}
      <div class="actions">
        <button class="compare-btn">六腔調對照</button>
        <button class="share-btn">分享</button>
        <button class="cite-btn">複製引用</button>
      </div>
      <div class="compare-box"></div>
    </div>
  </article>`;
}
function render(expandWord) {
  const box = $('results');
  if (!results.length) {
    box.innerHTML = $('q').value.trim() ? '<p class="group-title">查不到</p>' : '';
    $('more').hidden = true; return;
  }
  const exact = results.filter(r => r.m === 2), fuzzy = results.filter(r => r.m === 1);
  if (!$('status').textContent.includes('找到'))
    $('status').textContent = `精確 ${exact.length} 筆／模糊 ${fuzzy.length} 筆`;
  shown = Math.min(shown + PAGE, results.length);
  const slice = results.slice(0, shown);
  let html = '', lastGroup = null;
  for (const r of slice) {
    const g = r.m === 2 ? '精確' : '模糊';
    if (g !== lastGroup && exact.length && fuzzy.length) {
      html += `<div class="group-title">${g}</div>`; lastGroup = g;
    }
    html += entryHTML(r, expandWord && r.e[0] === expandWord);
  }
  box.innerHTML = html;
  $('more').hidden = shown >= results.length;
  if (shown < results.length) $('more').textContent = `載入更多（已顯示 ${shown} / ${results.length}）`;
}
$('more').onclick = () => render();

/* ---------- 發音 ---------- */
let audioEl = null;
function playFile(file) {
  return new Promise(resolve => {
    const url = AUDIO_BASE + file + (/\.(mp3|wav)$/.test(file) ? '' : '.mp3');
    audioEl = new Audio(url);
    audioEl.onended = resolve; audioEl.onerror = resolve;
    audioEl.play().catch(resolve);
  });
}
async function playEntry(lang, e) {
  if (audioEl) { audioEl.pause(); }
  if (e[11]) return playFile(e[11]);
  // 無整詞音檔：逐字拼湊
  const map = charAudio[lang] || {};
  let played = false;
  for (const ch of e[0]) if (map[ch]) { played = true; await playFile(map[ch]); }
  if (!played) toast('無發音資料');
}

/* ---------- 對照 / 分享 / 引用 ---------- */
async function compare(box, head) {
  box.innerHTML = '載入中…';
  await Promise.all(LANGS.map(l => loadLang(l[0])));
  let rows = '', have = 0;
  for (const [lang, name] of LANGS) {
    const es = cache[lang].filter(e => e[0] === head);
    if (es.length) have++;
    rows += `<tr><td class="c-lang">${name}</td><td>` +
      (es.length ? es.map(e =>
        `<div>${esc(e[1])}${e[4] ? ` <span class="alt">（${esc(e[4])}）</span>` : ''}
         <button data-play="${lang}" data-head="${esc(head)}" aria-label="播放${name}發音">🔊</button>
         <div class="c-def">${esc(e[6])}</div></div>`).join('')
        : '—') + '</td></tr>';
  }
  box.innerHTML = `<div class="group-title">${have}／6 語言有此詞</div><table class="compare">${rows}</table>`;
}
function entryLink(lang, head) {
  return location.origin + location.pathname +
    '?lang=' + lang + '&word=' + encodeURIComponent(head);
}
async function shareEntry(lang, e) {
  const text = `${e[0]}（${e[1]}，${LANG_NAME[lang]}）：${e[6]}`;
  const url = entryLink(lang, e[0]);
  if (navigator.share) {
    try { await navigator.share({title: e[0], text, url}); return; } catch {}
  }
  await navigator.clipboard.writeText(text + ' ' + url);
  toast('已複製分享連結');
}
async function citeEntry(lang, e) {
  const text = `${e[0]}（${e[1]}，${LANG_NAME[lang]}）：${e[6]}——教育部《臺灣客語辭典》 ${entryLink(lang, e[0])}`;
  await navigator.clipboard.writeText(text);
  toast('已複製引用');
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  setTimeout(() => t.hidden = true, 1800);
}

/* ---------- 事件 ---------- */
document.addEventListener('click', async ev => {
  const art = ev.target.closest('.entry');
  if (ev.target.dataset && ev.target.dataset.play) {
    const lang = ev.target.dataset.play;
    const e = cache[lang].find(x => x[0] === ev.target.dataset.head);
    if (e) playEntry(lang, e);
    return;
  }
  if (!art) return;
  const lang = art.dataset.lang, head = art.dataset.head;
  const e = (cache[lang] || []).find(x => x[0] === head);
  if (ev.target.closest('.play')) { if (e) playEntry(lang, e); return; }
  if (ev.target.closest('.compare-btn')) { compare(art.querySelector('.compare-box'), head); return; }
  if (ev.target.closest('.share-btn')) { if (e) shareEntry(lang, e); return; }
  if (ev.target.closest('.cite-btn')) { if (e) citeEntry(lang, e); return; }
  if (ev.target.closest('.entry-head')) {
    const d = art.querySelector('.detail');
    d.hidden = !d.hidden;
    art.querySelector('.toggle').textContent = d.hidden ? '▸' : '▾';
  }
});

function setScope(s) {
  scope = s;
  $('tab-hakka').classList.toggle('active', s === 'hakka');
  $('tab-chinese').classList.toggle('active', s === 'chinese');
  $('q').placeholder = s === 'hakka' ? '查客語漢字、拼音或代號，如 好天、ngai5、AA' : '查華語意思，如 謝謝';
}
$('tab-hakka').onclick = () => { setScope('hakka'); if ($('q').value) search($('q').value); };
$('tab-chinese').onclick = () => { setScope('chinese'); if ($('q').value) search($('q').value); };
$('regex-toggle').onclick = () => {
  regexMode = !regexMode;
  $('regex-toggle').classList.toggle('on', regexMode);
  if ($('q').value) search($('q').value);
};
$('code-help-toggle').onclick = () => $('code-help').hidden = !$('code-help').hidden;

function renderLangs() {
  $('langs').innerHTML = LANGS.map(([code, name, short]) =>
    `<button class="lang ${selected.has(code) ? 'on' : ''}" data-lang="${code}" aria-label="${name}">
       <span class="short">${short}</span><span class="full">${name}</span></button>`).join('');
}
$('langs').onclick = async ev => {
  const btn = ev.target.closest('.lang'); if (!btn) return;
  const code = btn.dataset.lang;
  if (selected.has(code)) { if (selected.size === 1) return; selected.delete(code); }
  else selected.add(code);
  localStorage.setItem('langs', JSON.stringify([...selected]));
  renderLangs(); renderCategories();
  if ($('q').value) search($('q').value);
};

let suggestTimer = null;
$('q').addEventListener('input', () => {
  const q = $('q').value.trim();
  $('clear').hidden = !q;
  $('search-icon').style.display = q ? 'none' : '';
  clearTimeout(suggestTimer);
  if (!q) { $('suggest').hidden = true; return; }
  suggestTimer = setTimeout(async () => {
    await loadSelected();
    const seen = new Set(), items = [];
    for (const lang of selected) for (const e of cache[lang]) {
      if (seen.has(e[0])) continue;
      if (e[0].startsWith(q) || e[2].startsWith(q) || (scope === 'chinese' && e[6].includes(q))) {
        seen.add(e[0]); items.push({e, lang});
        if (items.length >= 8) break;
      }
    }
    const box = $('suggest');
    box.innerHTML = items.map(({e}) =>
      `<button data-word="${esc(e[0])}">${esc(e[0])}` +
      (selected.size === 1 ? `<span class="s-pron">${esc(e[1])}</span>` : '') + '</button>').join('');
    box.hidden = !items.length;
  }, 180);
});
$('suggest').onclick = ev => {
  const b = ev.target.closest('button'); if (!b) return;
  $('q').value = b.dataset.word;
  $('suggest').hidden = true;
  search(b.dataset.word);
};
document.addEventListener('click', ev => {
  if (!ev.target.closest('.searchbox')) $('suggest').hidden = true;
});
$('q').addEventListener('keydown', ev => {
  if (ev.key === 'Enter') { $('suggest').hidden = true; $('q').blur(); search($('q').value); }
});
$('clear').onclick = () => {
  $('q').value = ''; $('clear').hidden = true;
  $('search-icon').style.display = '';
  results = []; $('status').textContent = ''; render(); $('q').focus();
};

/* ---------- 分類 ---------- */
async function renderCategories() {
  await loadSelected();
  const counts = {};
  for (const lang of selected) for (const e of cache[lang])
    for (const c of e[10].split('、').filter(Boolean)) counts[c] = (counts[c] || 0) + 1;
  $('cat-list').innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `<button class="chip" data-cat="${esc(c)}">${esc(c)} ${n}</button>`).join('');
}
$('cat-list').onclick = ev => {
  const b = ev.target.closest('.chip'); if (!b) return;
  document.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b));
  const cat = b.dataset.cat, found = [];
  for (const lang of selected) for (const e of cache[lang])
    if (e[10].split('、').includes(cat)) found.push({e, lang, m: 2});
  results = found; shown = 0;
  $('status').textContent = `${cat}：${found.length} 筆`;
  render();
  $('results').scrollIntoView({behavior: 'smooth'});
};

/* ---------- 啟動 / 深連結 ---------- */
(async () => {
  renderLangs();
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang'), word = params.get('word');
  if (lang && LANG_NAME[lang]) {
    selected = new Set([lang]);
    localStorage.setItem('langs', JSON.stringify([lang]));
    renderLangs();
  }
  renderCategories();
  if (word) {
    $('q').value = word;
    $('clear').hidden = false;
    await search(word, {expandWord: word, noFallback: true});
    if (!results.length) {
      $('status').textContent = '查不到相同詞目，顯示相關結果';
      await search(word, {noFallback: true});
    }
  }
})();
