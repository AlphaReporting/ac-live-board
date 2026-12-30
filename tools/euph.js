// Live agent board, Euphoria part: Euphoria TMS is the authority for calls.
// Run in a signed-in Euphoria TMS tab (https://tms.euphoria.co.za/) that has these pages open as inner tabs:
//   Realtime Monitor > Current Calls, Realtime Monitor > Realtime Extensions, Call History > Outbound Call History.
// It only reads what those pages show and never keeps or prints phone numbers.
// Usage: run this file, then  await window.EUPH.read('YYYY-MM-DD')  then  window.EUPH.out(a,b)  (12 lines at a time).
// Lines (times are unix seconds):
//   E|read at|dials today (all extensions)|talk seconds today|calls held|oldest call held (unix)
//   X|ext|name|online 1/0|line state (Idle, In Use, Ringing...)            (online lines only, plus agents' offline lines that dialled today)
//   C|ext|name|call state (Calling, Ringing...)|seconds so far             (calls in progress)
//   H|ext|name|dials|answered|talk sec|first dial|last dial|idle min|median gap min|dials last hour|hours h:n;...|answered hours h:n;...
(function () {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const frame = path => [...document.querySelectorAll('iframe')].find(f => { try { return new URL(f.src).pathname.toLowerCase() === path.toLowerCase(); } catch (e) { return false; } });
  const doc = f => f && f.contentWindow ? f.contentWindow.document : null;
  const txt = f => doc(f) && doc(f).body ? doc(f).body.innerText : '';
  const clean = s => String(s || '').replace(/\+?\d[\d\s]{8,}\d/g, '').replace(/[|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
  const button = (f, label) => doc(f) ? [...doc(f).querySelectorAll('input[type=button],input[type=submit],button,a')].find(x => (x.value || x.textContent || '').trim() === label) : null;
  const press = (f, label) => { const b = button(f, label); if (b) { b.click(); return true; } return false; };
  const secs = s => { let t = 0; const h = s.match(/(\d+)\s*h/), m = s.match(/(\d+)\s*min/), x = s.match(/(\d+)\s*sec/); if (h) t += 3600 * h[1]; if (m) t += 60 * m[1]; if (x) t += +x[1]; return t; };
  // SAST wall time "YYYY-MM-DD HH:MM:SS" -> unix seconds
  const unix = s => Math.round(new Date(s.replace(' ', 'T') + '+02:00').getTime() / 1000);
  const sastHour = u => +new Date(u * 1000).toLocaleString('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', hour12: false });
  const E = window.EUPH = window.EUPH || {};
  E.calls = E.calls || {}; E.lines = E.lines || [];
  function historyRows(f) {
    return [...doc(f).querySelectorAll('tr')].map(tr => [...tr.children].map(td => td.innerText.trim()))
      .filter(c => c.length >= 6 && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(c[0]))
      .map(c => { const m = c[1].match(/^(\d{3,5})\s*(.*)$/); const dur = c.find(x => /^\d+\s*(sec|min)/.test(x)) || '0 sec';
        const status = c.find(x => /^(Answered|Busy|Canceled|Cancelled|Unavailable|No Answer|Failed|Congestion|Rejected)/i.test(x)) || '';
        return { at: c[0], ext: m ? m[1] : '', name: clean(m ? m[2] : c[1]), sec: secs(dur), status }; });
  }
  async function waitChange(f, prevFirst, prevCount, maxS) {
    for (let i = 0; i < maxS; i++) { await sleep(1000); const r = historyRows(f); if (r.length && (r[0].at !== prevFirst || r.length !== prevCount)) { await sleep(800); return true; } }
    return false;
  }
  async function loadHistory(f, day) {
    if (E.day !== day) { E.day = day; E.calls = {}; }
    // fresh first page
    let r = historyRows(f); const first = r[0] ? r[0].at : '';
    press(f, 'Display'); await waitChange(f, first, r.length, 15);
    // keep loading older pages until we reach yesterday or every call held is older than the page
    for (let i = 0; i < 30; i++) {
      r = historyRows(f);
      r.forEach(x => { if (x.at.slice(0, 10) === day) E.calls[x.at + '|' + x.ext] = x; });
      const oldest = r[r.length - 1];
      const reachedYesterday = !oldest || oldest.at.slice(0, 10) < day;
      const caughtUp = E.full && r.some(x => E.seen && E.seen[x.at + '|' + x.ext]);
      if (reachedYesterday || caughtUp) break;
      if (!press(f, 'Load More')) break;
      await waitChange(f, r[0].at, r.length, 15);
    }
    E.full = true; E.seen = Object.assign({}, E.calls);
  }
  E.read = async function (day) {
    if (!(typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day))) day = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
    const fCalls = frame('/pages/RealTime-Calls.aspx'), fExt = frame('/pages/RealTime-Extensions.aspx'), fOut = frame('/pages/Outgoing.aspx');
    const missing = [!fCalls && 'Current Calls', !fExt && 'Realtime Extensions', !fOut && 'Outbound Call History'].filter(Boolean);
    if (missing.length) return 'MISSING ' + missing.join(', ');
    press(fExt, 'Display');
    // Euphoria's Current Calls page does not refresh reliably (its timers keep running on calls that
    // have ended), so reload it before every read and wait for its list.
    try { fCalls.contentWindow.location.reload(); } catch (e) {}
    await new Promise(r => setTimeout(r, 1500));
    for (let k = 0; k < 20; k++) {
      try { if (/Active calls|Outbound Calls|No active/i.test(txt(frame('/pages/RealTime-Calls.aspx')))) break; } catch (e) {}
      await new Promise(r => setTimeout(r, 500));
    }
    await loadHistory(fOut, day);
    const now = Math.round(Date.now() / 1000), out = [];
    // per extension from the call history
    const by = {};
    Object.values(E.calls).forEach(c => { (by[c.ext] = by[c.ext] || { name: c.name, list: [] }).list.push(c); });
    const dialled = new Set(Object.keys(by));
    // line status
    const px = txt(fExt).split('\n').map(s => s.trim()).filter(Boolean);
    for (let i = 0; i < px.length; i++) {
      const m = px[i].match(/^(\d{3,5})\s+(.+)$/); if (!m) continue;
      const online = /offline/i.test(px[i + 1] || '') ? 0 : 1;
      if (online || dialled.has(m[1])) out.push(['X', m[1], clean(m[2]), online, clean(online ? (px[i + 2] || '') : 'Offline')].join('|'));
    }
    // calls in progress
    const tc = txt(frame('/pages/RealTime-Calls.aspx') || fCalls);
    const re = /([^\n]+)\n\s*Ext:\s*(\d{3,5})\s*([A-Za-z][A-Za-z ]*?)\s*[\d+\s]*\n\s*Duration:\s*(\d+):(\d\d):(\d\d)/g; let m;
    while ((m = re.exec(tc))) out.push(['C', m[2], clean(m[1]), clean(m[3]), (+m[4]) * 3600 + (+m[5]) * 60 + (+m[6])].join('|'));
    // queue calls are listed as e.g. 'Calling1021 (Teboho)' then 'Duration: 00:04:38'
    const rq = /\n\s*([A-Za-z]+)\s*(\d{3,5})\s*\(([^)\n]+)\)\s*\n\s*Duration:\s*(\d+):(\d\d):(\d\d)/g;
    while ((m = rq.exec(tc))) out.push(['C', m[2], clean(m[3]), 'Queue call', (+m[4]) * 3600 + (+m[5]) * 60 + (+m[6])].join('|'));
    let talkAll = 0, dialsAll = 0;
    for (const [ext, o] of Object.entries(by)) {
      const L = o.list.map(c => ({ t: unix(c.at), sec: c.sec, ans: /^answered/i.test(c.status) })).sort((a, b) => a.t - b.t);
      const gaps = []; for (let i = 1; i < L.length; i++) gaps.push((L[i].t - L[i - 1].t) / 60);
      const sg = [...gaps].sort((a, b) => a - b);
      const med = sg.length ? (sg.length % 2 ? sg[(sg.length - 1) / 2] : (sg[sg.length / 2 - 1] + sg[sg.length / 2]) / 2) : '';
      const idle = Math.max(0, gaps.filter(g => g > 10).reduce((s, g) => s + g, 0) - 90);
      const talk = L.reduce((s, c) => s + c.sec, 0); talkAll += talk; dialsAll += L.length;
      const hrs = {}, hrsA = {}; L.forEach(c => { const h = sastHour(c.t); hrs[h] = (hrs[h] || 0) + 1; if (c.ans) hrsA[h] = (hrsA[h] || 0) + 1; });
      out.push(['H', ext, o.name, L.length, L.filter(c => c.ans).length, talk, L[0].t, L[L.length - 1].t, Math.round(idle),
        med === '' ? '' : Math.round(med * 10) / 10, L.filter(c => now - c.t <= 3600).length,
        Object.entries(hrs).map(([h, n]) => h + ':' + n).join(';'), Object.entries(hrsA).map(([h, n]) => h + ':' + n).join(';')].join('|'));
    }
    const held = Object.values(E.calls), oldest = held.length ? Math.min(...held.map(c => unix(c.at))) : '';
    E.lines = [['E', now, dialsAll, talkAll, held.length, oldest].join('|')].concat(out);
    return E.lines[0] + ' | lines ' + E.lines.length;
  };
  E.count = () => E.lines.length;
  E.out = (a, b) => E.lines.slice(a, b).join('\n');
})();
'euphoria kit loaded';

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
    catch (e) { st.err = String(e.message || e).slice(0, 120);
      // Self-heal: an Euphoria inner page that wandered off to another address blocks reading; reload it.
      if (/Blocked a frame|cross-origin|named property 'document'/i.test(st.err)) {
        document.querySelectorAll('iframe').forEach(f => { try { void f.contentWindow.document.body; } catch (x) { try { f.src = f.src; } catch (y) {} } });
      }
    }
    st.busy = false; draw();
  }
  draw(); tick();
  const loop = { stop: false };
  (function sched() { setTimeout(async () => { if (loop.stop) return; await tick(); sched(); }, 60000); })();
  window.ACAUTO = { t: null, loop, box, st, tick };
  return 'updater running: ' + PATH;
})();
