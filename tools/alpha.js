// Daily agent performance kit: run in a logged-in Alpha Collect tab (https://document-collections.replit.app/...)
// 1) paste this whole script with javascript_tool  2) call  window.DAILY.start('YYYY-MM-DD')
// 3) poll  window.DAILY.status()  every few minutes until done:true
// 4) read rows with  window.DAILY.out(0,12), out(12,24) ...  (pipe-separated lines)
(function () {
  if (!window._origFetch) {
    window._origFetch = window.fetch;
    window.fetch = function (input, init) {
      try { const h = init && init.headers; let a = null;
        if (h) a = h instanceof Headers ? h.get('Authorization') : (h.Authorization || h.authorization);
        if (a) window._auth = a; } catch (e) {}
      return window._origFetch.apply(this, arguments);
    };
  }
  const NONAGENT = ['Admin User', 'Tumelo', 'Puseletso', 'Boitumelo', 'Sifiso'];
  const af = (u) => window._origFetch(u, { headers: { Authorization: window._auth } });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const D = window._D = window._D || { rows: {}, pages: {}, log: [], total: null, done: false };
  async function page(day, p) {
    for (let t = 0; t < 40; t++) {
      const s = Date.now();
      try {
        if (!window._auth) throw new Error('no token yet');
        const r = await af('/api/analytics/reports/call-outcomes?from=' + day + '&to=' + day + '&page=' + p);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        j.rows.forEach(x => D.rows[x.callId] = x);
        D.pages[p] = Math.round((Date.now() - s) / 1000);
        if (p === 1) { D.total = +j.total; D.totals = j.totals; }
        return j;
      } catch (e) { D.log.push('p' + p + ' ' + String(e) + ' ' + Math.round((Date.now() - s) / 1000) + 's'); await sleep(30000); }
    }
    D.gaveUp = (D.gaveUp || []).concat([p]);
  }
  async function run(day, workers) {
    D.day = day; D.start = Date.now();
    for (let w = 0; w < 30 && !window._auth; w++) await sleep(2000);
    await page(day, 1);
    const q = []; for (let p = 2; p <= Math.ceil((D.total || 0) / 50); p++) q.push(p);
    D.q = q;
    await Promise.all(Array.from({ length: workers }, async () => { while (q.length) await page(day, q.shift()); }));
    D.mainDone = Date.now();
  }
  // top-up: re-read the newest pages until every call in Alpha's total is held
  async function topUp(day) {
    D.topping = true;
    const j = await page(day, 1);
    const n = Math.ceil(D.total / 50);
    const newestFirst = j && j.rows.length > 1 && new Date(j.rows[0].startedAt) > new Date(j.rows[j.rows.length - 1].startedAt);
    let tries = 0;
    const order = newestFirst ? Array.from({ length: n }, (_, i) => i + 1) : Array.from({ length: n }, (_, i) => n - i);
    for (const p of order) {
      if (Object.keys(D.rows).length >= D.total || tries > 12) break;
      if (p === 1) continue;
      await page(day, p); tries++;
    }
    D.topping = false; D.done = true; D.end = Date.now();
  }
  function tf(d) { return new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit' }); }
  function hr(d) { return +new Date(d).toLocaleString('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', hour12: false }); }
  function agg() {
    const GEN = /^(no answer|voicemail|voice mail|vm|no response|not answering|unanswered|call dropped|dropped|wrong number|invalid( number)?|not reachable|unreachable|switched off|callback|call back|third party|ptp|rpc)[.\s]*$/i;
    const NOC = /no answer|voice ?mail|not answer|unreachable|not reachable|switched off|went to vm/i;
    const SPOKE = /\b(spoke|spoken|promised|agreed to pay|will pay|she said|he said|confirmed)\b/i;
    const by = {};
    Object.values(D.rows).forEach(r => { const a = r.agentName || '(none)'; if (NONAGENT.includes(a)) return; (by[a] = by[a] || []).push(r); });
    const out = [];
    for (const [a, rs] of Object.entries(by)) {
      rs.sort((x, y) => new Date(x.startedAt) - new Date(y.startedAt));
      const gaps = []; for (let i = 1; i < rs.length; i++) gaps.push((new Date(rs[i].startedAt) - new Date(rs[i - 1].startedAt)) / 60000);
      const sg = [...gaps].sort((x, y) => x - y);
      const med = sg.length ? (sg.length % 2 ? sg[(sg.length - 1) / 2] : (sg[sg.length / 2 - 1] + sg[sg.length / 2]) / 2) : null;
      const idle = Math.max(0, gaps.filter(g => g > 10).reduce((s, g) => s + g, 0) - 90);
      const rpc = rs.filter(r => r.rpcStatus === 'YES'), ptp = rs.filter(r => r.ptpId);
      const rnp = rpc.filter(r => !r.ptpId), rnpf = rnp.filter(r => r.followUpAt || r.followupDiaryId);
      const note = r => (r.notes || '').trim();
      const blank = rs.filter(r => !note(r)).length, gen = rs.filter(r => note(r) && GEN.test(note(r))).length;
      const det = rs.filter(r => note(r).length >= 40 && !GEN.test(note(r))).length;
      const mis = rs.filter(r => { const n = note(r).replace(/contactability[^.\n]*/ig, '');
        return (r.rpcStatus === 'YES' && NOC.test(n) && !SPOKE.test(n)) || (['NO_ANSWER', 'VOICEMAIL'].includes(r.outcomeCode) && SPOKE.test(n)); }).length;
      const hours = {}; rs.forEach(r => { const h = hr(r.startedAt); hours[h] = (hours[h] || 0) + 1; });
      const hp = {}; ptp.forEach(r => { const h = hr(r.startedAt); hp[h] = (hp[h] || 0) + 1; });
      const hrpc = {}; rpc.forEach(r => { const h = hr(r.startedAt); hrpc[h] = (hrpc[h] || 0) + 1; });
      const big = ptp.filter(r => +r.ptpAmount >= 20000).length;
      out.push([D.day, a, rs.length, rpc.length, ptp.length, Math.round(ptp.reduce((s, r) => s + (+r.ptpAmount || 0), 0) * 100) / 100,
        blank, gen, det, rnp.length, rnpf.length, mis, med === null ? '' : Math.round(med * 10) / 10, Math.round(idle),
        tf(rs[0].startedAt), tf(rs[rs.length - 1].startedAt), rs.filter(r => !r.outcomeCode).length, big,
        Object.entries(hours).map(([h, n]) => h + ':' + n).join(';'),
        Object.entries(hrpc).map(([h, n]) => h + ':' + n).join(';'),
        Object.entries(hp).map(([h, n]) => h + ':' + n).join(';'),
        Object.entries(rs.reduce((m, r) => { const b = r.bookName || '(no book)'; m[b] = (m[b] || 0) + 1; return m; }, {})).sort((x, y) => y[1] - x[1]).map(([b, n]) => b + ':' + n).join(';')]);
    }
    return out.sort((x, y) => x[1].localeCompare(y[1]));
  }
  window.DAILY = {
    start(day, workers) { if (D.day !== day) { Object.assign(D, { rows: {}, pages: {}, log: [], total: null, done: false, mainDone: null }); }
      D.running = run(day, workers || 3).then(() => topUp(day)); return 'started ' + day; },
    status() { return JSON.stringify({ day: D.day, total: D.total, got: Object.keys(D.rows).length, left: D.q ? D.q.length : null,
      done: D.done, topping: !!D.topping, mins: D.start ? Math.round((Date.now() - D.start) / 60000) : null, gaveUp: D.gaveUp || [],
      lastLog: D.log.slice(-3).map(s => s.slice(0, 60)), totals: D.totals ? { calls: D.totals.totalCalls, rpc: D.totals.rpcs, ptps: D.totals.ptps, value: D.totals.ptpValue } : null }); },
    out(a, b) { window._AGG = window._AGG || agg(); return window._AGG.slice(a, b).map(r => r.join('|')).join('\n'); },
    count() { window._AGG = agg(); return window._AGG.length; }
  };
})();
'kit loaded';

// Live agent board: run in a logged-in Alpha Collect tab AFTER daily_alpha.js (it reuses window._D and DAILY's maths).
// Usage: run daily_alpha.js, then this file, then  await window.LIVE.refresh('YYYY-MM-DD')  (returns the M line + line count)
// then read lines with  window.LIVE.count()  and  window.LIVE.out(a,b)  (8 lines at a time; output is cut at ~1,500 characters).
// Times are unix seconds (UTC). Lines:
//   M|generatedAt|calls held|Alpha total calls|pages read|seconds taken
//   A|agentId|name|alphaStatus|campaign|lastSeen|onCallSince|calls|rpc|ptps|ptpValue|idleMin|medianGap|firstCall|lastCall|lastOutcome|
//     calls60|noOutcome|mismatch|bigPtps|rnp|rnpf|detailed|books(name:n;...)|hourCalls(h:n;...)|hourRpc|hourPtp
(function () {
  const D = window._D;
  if (!D || !window.DAILY) throw new Error('run daily_alpha.js first');
  const NONAGENT = ['Admin User', 'Tumelo', 'Puseletso', 'Boitumelo', 'Sifiso'];
  const af = (u) => window._origFetch(u, { headers: { Authorization: window._auth } });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const sec = (iso) => iso ? Math.round(new Date(iso).getTime() / 1000) : '';
  async function getJSON(u, tries) {
    for (let t = 0; t < (tries || 8); t++) {
      try {
        if (!window._auth) throw new Error('no token yet');
        const r = await af(u);
        if (r.ok) return await r.json();
        D.log.push('live ' + r.status + ' ' + u.split('?')[0]);
      } catch (e) { D.log.push('live ' + String(e).slice(0, 60)); }
      await sleep(t < 3 ? 5000 : 20000);
    }
    throw new Error('Alpha did not answer: ' + u.split('?')[0]);
  }
  async function callPage(day, p) {
    const j = await getJSON('/api/analytics/reports/call-outcomes?from=' + day + '&to=' + day + '&page=' + p, 10);
    let fresh = 0;
    j.rows.forEach(x => { if (!D.rows[x.callId]) fresh++; D.rows[x.callId] = x; });
    if (p === 1) { D.total = +j.total; D.totals = j.totals; }
    return { j, fresh };
  }
  const L = window.LIVE = window.LIVE || {};
  L.lines = L.lines || [];
  L.refresh = async function (day) {
    const t0 = Date.now(); let pages = 0;
    for (let w = 0; w < 30 && !window._auth; w++) await sleep(2000);
    if (D.day !== day) { Object.assign(D, { day, rows: {}, pages: {}, log: [], total: null, done: false, mainDone: null }); }
    // 1) today's calls: newest pages first, until a page brings nothing new and every call is held
    const first = await callPage(day, 1); pages++;
    const n = Math.max(1, Math.ceil((D.total || 0) / 50));
    const rows1 = first.j.rows;
    const newestFirst = rows1.length > 1 ? new Date(rows1[0].startedAt) >= new Date(rows1[rows1.length - 1].startedAt) : true;
    const order = newestFirst ? Array.from({ length: n - 1 }, (_, i) => i + 2) : Array.from({ length: n }, (_, i) => n - i).filter(p => p !== 1);
    let quiet = first.fresh === 0 ? 1 : 0;
    const missingAny = () => Object.keys(D.rows).length < (D.total || 0);
    for (const p of order) {
      if (!missingAny() && quiet >= 1) break;
      const r = await callPage(day, p); pages++;
      quiet = r.fresh === 0 ? quiet + 1 : 0;
    }
    D.done = true; window._AGG = null;
    // 2) who is online now
    const live = await getJSON('/api/dialer/live', 6);
    const onCall = {};
    (live.activeCalls || []).forEach(c => {
      if (String(c.startedAt || '').slice(0, 10) === day && c.agentId != null) {
        const prev = onCall[c.agentId]; if (!prev || c.startedAt > prev) onCall[c.agentId] = c.startedAt;
      }
    });
    // 3) one line per agent: live status + today's figures
    window.DAILY.count();
    const agg = {}; (window._AGG || []).forEach(r => agg[r[1]] = r);
    const calls = {}; Object.values(D.rows).forEach(r => { (calls[r.agentName] = calls[r.agentName] || []).push(r); });
    const now = Date.now();
    const clean = s => String(s == null ? '' : s).replace(/[|\n\r]/g, ' ');
    const people = new Map();
    (live.agents || []).forEach(a => people.set(a.agentName, a));
    Object.keys(agg).forEach(name => { if (!people.has(name)) people.set(name, { userId: '', agentName: name }); });
    const A = [];
    for (const [name, a] of people) {
      if (NONAGENT.includes(name)) continue;
      const g = agg[name], rs = (calls[name] || []).sort((x, y) => new Date(x.startedAt) - new Date(y.startedAt));
      const last = rs[rs.length - 1];
      const c60 = rs.filter(r => now - new Date(r.startedAt) <= 3600000).length;
      A.push(['A', a.userId, clean(name), clean(a.status || ''), clean(a.campaignName || ''), sec(a.lastSeenAt), sec(onCall[a.userId]),
        g ? g[2] : 0, g ? g[3] : 0, g ? g[4] : 0, g ? g[5] : 0, g ? g[13] : '', g ? g[12] : '',
        rs[0] ? sec(rs[0].startedAt) : '', last ? sec(last.startedAt) : '', last ? clean(last.outcomeCode || '') : '',
        c60, g ? g[16] : 0, g ? g[11] : 0, g ? g[17] : 0, g ? g[9] : 0, g ? g[10] : 0, g ? g[8] : 0,
        g ? clean(g[21]) : '', g ? g[18] : '', g ? g[19] : '', g ? g[20] : ''].join('|'));
    }
    L.lines = [['M', sec(live.generatedAt) || Math.round(now / 1000), Object.keys(D.rows).length, D.total, pages, Math.round((Date.now() - t0) / 1000)].join('|')].concat(A);
    return L.lines[0] + ' | lines ' + L.lines.length;
  };
  L.count = () => L.lines.length;
  L.out = (a, b) => L.lines.slice(a, b).join('\n');
})();
'live kit loaded';

(function(){if(window._auth)return;const b=[...document.querySelectorAll('button')].find(x=>/^\s*Today\s*$/.test(x.textContent));if(b)b.click();})();

// Live board auto-updater. Runs inside a logged-in Alpha or Euphoria tab.
// Every 60 s (weekdays 07:00-17:30 SAST) it reads the source and uploads the raw lines to
// github.com/AlphaReporting/ac-live-board (feed/alpha.txt or feed/euph.txt). GitHub then rebuilds the board.
(function () {
  const REPO = 'AlphaReporting/ac-live-board', KEY = 'acboard_token';
  const isAlpha = /replit\.app$/.test(location.hostname);
  const PATH = isAlpha ? 'feed/alpha.txt' : 'feed/euph.txt';
  const gf = window._origFetch || window.fetch.bind(window);
  // Run page timers from a background worker: Chrome slows main-page timers in background tabs to about once a minute,
  // which made each Euphoria read take ~4 minutes. Worker timers are not slowed.
  (function () {
    if (window._acWT) return;
    try {
      const src = "const t={};onmessage=e=>{const d=e.data;if(d.c==='s'){t[d.id]=setTimeout(()=>{delete t[d.id];postMessage(d.id)},d.ms)}else{clearTimeout(t[d.id]);delete t[d.id]}}";
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const cb = {}; let n = 1e9;
      w.onmessage = e => { const f = cb[e.data]; delete cb[e.data]; if (f) f(); };
      const oST = window.setTimeout.bind(window), oCT = window.clearTimeout.bind(window);
      window.setTimeout = function (fn, ms, ...a) { if (typeof fn !== 'function') return oST(fn, ms, ...a); const id = ++n; cb[id] = () => fn(...a); w.postMessage({ c: 's', id, ms: +ms || 0 }); return id; };
      window.clearTimeout = function (id) { if (typeof id === 'number' && id > 1e9) { delete cb[id]; w.postMessage({ c: 'c', id }); } else oCT(id); };
      window._acWT = w;
    } catch (e) { window._acWT = 'unavailable: ' + e; }
  })();
  if (window.ACAUTO) { clearInterval(window.ACAUTO.t); if (window.ACAUTO.loop) window.ACAUTO.loop.stop = true; try { window.ACAUTO.box.remove(); } catch (e) {} }
  const st = { last: null, err: null, busy: false, sent: 0 };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const sast = () => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date()); const g = t => p.find(x => x.type === t).value; return { day: g('year') + '-' + g('month') + '-' + g('day'), hm: g('hour') + ':' + g('minute'), wd: g('weekday') }; };
  const inHours = () => { const s = sast(); return !['Sat', 'Sun'].includes(s.wd) && s.hm >= '07:00' && s.hm <= '17:30'; };
  const b64 = t => btoa(unescape(encodeURIComponent(t)));
  // small status box with a place to paste the GitHub key
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483647;background:#fff;color:#222;border:1px solid #999;border-radius:8px;padding:6px 8px;font:12px system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2);max-width:300px';
  document.body.appendChild(box);
  function draw() {
    const tok = localStorage.getItem(KEY);
    box.replaceChildren();
    const h = document.createElement('div'); h.style.fontWeight = '600'; h.textContent = 'Live board updater (' + (isAlpha ? 'Alpha' : 'Euphoria') + ')'; box.appendChild(h);
    const s = document.createElement('div');
    s.textContent = !tok ? 'Paste the GitHub key to start.' : st.err ? 'Problem: ' + st.err : st.last ? 'Last sent ' + st.last + ' (' + st.sent + ' today)' : (inHours() ? 'Starting…' : 'Paused outside 07:00–17:30 weekdays');
    if (st.err) s.style.color = '#b3261e'; box.appendChild(s);
    if (!tok) {
      const i = document.createElement('input'); i.type = 'text'; i.name = 'acboard-key-' + Date.now(); i.autocomplete = 'off'; i.setAttribute('data-lpignore', 'true'); i.spellcheck = false; i.placeholder = 'paste key (starts github_pat_)'; i.style.cssText = 'width:190px;margin-top:4px;-webkit-text-security:disc';
      const b = document.createElement('button'); b.textContent = 'Save'; b.style.marginLeft = '4px';
      b.onclick = () => { const v = i.value.trim(); if (!/^(github_pat_|ghp_)/.test(v) || v.length < 30) { st.err = 'That is not a GitHub key – it should start with github_pat_'; draw(); return; } if (v) { localStorage.setItem(KEY, v); st.err = null; draw(); tick(); } };
      box.append(i, b);
    } else {
      const c = document.createElement('a'); c.href = '#'; c.textContent = 'change key'; c.style.cssText = 'font-size:11px;margin-left:0'; c.onclick = e => { e.preventDefault(); localStorage.removeItem(KEY); draw(); }; box.appendChild(c);
    }
  }
  async function put(text) {
    const tok = localStorage.getItem(KEY); if (!tok) throw new Error('no key');
    const H = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
    for (let a = 0; a < 4; a++) {
      const g = await gf('https://api.github.com/repos/' + REPO + '/contents/' + PATH + '?ref=main&t=' + Date.now(), { headers: H, cache: 'no-store' });
      if (g.status === 401 || g.status === 403) throw new Error('GitHub refused the key (' + g.status + ')');
      const sha = g.ok ? (await g.json()).sha : undefined;
      const body = { message: 'feed ' + PATH, content: b64(text), branch: 'main' }; if (sha) body.sha = sha;
      const r = await gf('https://api.github.com/repos/' + REPO + '/contents/' + PATH, { method: 'PUT', headers: H, body: JSON.stringify(body) });
      if (r.ok) return;
      if (r.status === 401 || r.status === 403) throw new Error('GitHub refused the key (' + r.status + ')');
      await sleep(1500 + 1500 * a);
    }
    throw new Error('GitHub upload kept failing');
  }
  async function read() {
    if (isAlpha) { await window.LIVE.refresh(sast().day); return window.LIVE.out(); }
    await window.EUPH.read(); return window.EUPH.out();
  }
  async function tick() {
    if (st.busy || !localStorage.getItem(KEY) || !inHours()) { draw(); return; }
    st.busy = true;
    // Watchdog: a run that hangs (a page or upload that never answers) is abandoned after 2 minutes so the next minute's run can start.
    const limit = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('run took too long – retrying next minute')), ms))]);
    try { const t = await limit(read(), 120000); if (!t || t.length < 50) throw new Error('nothing read – is the tab still logged in?'); await limit(put(t), 60000); st.sent++; st.last = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Johannesburg' }); st.err = null; }
    catch (e) { st.err = String(e.message || e).slice(0, 120); }
    st.busy = false; draw();
  }
  draw(); tick();
  const loop = { stop: false };
  (function sched() { setTimeout(async () => { if (loop.stop) return; await tick(); sched(); }, 60000); })();
  window.ACAUTO = { t: null, loop, box, st, tick };
  return 'updater running: ' + PATH;
})();
