"""Live agent board: turn the LIVE.out() lines into the dashboard's one data file.

Usage: python3 live_build.py lines.txt out_dir [euph.txt]
euph.txt (optional) holds the EUPH.out() lines read from Euphoria TMS. Euphoria is the authority for calls: when it is given,
calls, answered calls, talk time, first/last call, idle time and calls per hour come from Euphoria; Alpha gives debtors reached
(right-party contacts), promises to pay and call outcomes.
Writes out_dir/live_agents.json ({"rows": [...], "meta": [...]}) with one row per agent, and prints a short check.
Each row also carries the refresh time (generated_at, unix seconds) and the call counts, so the page needs one file only.
"""
import json, sys, os, datetime

lines_path, outdir = sys.argv[1], sys.argv[2]
euph_path = sys.argv[3] if len(sys.argv) > 3 and os.path.exists(sys.argv[3]) else None
os.makedirs(outdir, exist_ok=True)
BOOKC = {'Polokwane Municipality': '#E08A3C', 'Sol Plaatjie Municipality': '#2F5D8A', 'Steve Tshwete Municipality': '#2E8B57', 'MADIBENG MUNI': '#7B5EA7',
         'KANNALAND MUNI': '#1A9E9E', 'Kou Kamma Municipality': '#8C6D46', 'North West Housing': '#D16BA5', 'SASSA KZN': '#C0392B', 'Drive': '#7F8C8D'}
def bshort(b):
    if b.upper().startswith('SPARK'): return 'SPARK'
    return {'SASSA KZN': 'SASSA KZN', 'MADIBENG MUNI': 'Madibeng', 'KANNALAND MUNI': 'Kannaland'}.get(b, b.replace(' Municipality', '').replace('Plaatjie', 'Plaatje'))
def bcol(b): return '#C9A227' if b.upper().startswith('SPARK') else BOOKC.get(b, '#9AA5B1')
def num(x, f=float):
    try: return f(x) if x not in ('', None) else None
    except ValueError: return None
def hours(s):
    out = {}
    for part in (s or '').split(';'):
        if ':' in part:
            h, n = part.split(':'); out[int(h)] = int(n)
    return out

meta_line, rows = None, []
for ln in open(lines_path, encoding='utf-8').read().splitlines():
    p = ln.split('|')
    if p[0] == 'M' and len(p) == 6:
        meta_line = p
    elif p[0] == 'A':
        if len(p) != 27: raise SystemExit(f'Cut-off or wrong line ({len(p)} fields): {ln[:80]}')
        rows.append(p)
if not meta_line: raise SystemExit('No M line: the read is incomplete.')
gen, held, total = int(meta_line[1]), int(meta_line[2]), int(meta_line[3] or 0)
# Euphoria extension -> Alpha agent (names differ slightly in Euphoria)
EXT2AGENT = {'1022': 'Baatseba', '1023': 'Mehleketo Letlhake', '1128': 'Lucky Makgatho', '1129': 'Azola Ludidi', '130': 'Sanele Mlambo',
             '1009': 'Bongumenzi Mtshali', '1010': 'Sharon', '1012': 'Nokuthula', '1013': 'Prudence', '1019': 'Melody Legodi',
             '1020': 'Tinyiko Shibambu', '1021': 'Tebogo', '1024': 'Asanda', '1015': 'Labianca'}
alpha_names = [p[2] for p in rows]
def who(ext, name):
    if ext in EXT2AGENT: return EXT2AGENT[ext]
    first = name.split()[0].lower() if name else ''
    hits = [a for a in alpha_names if a.split()[0].lower() == first]
    return hits[0] if len(hits) == 1 else None
eu, e_ts, e_dials, e_talk = {}, None, None, None
if euph_path:
    for ln in open(euph_path, encoding='utf-8').read().splitlines():
        q = ln.split('|')
        if q[0] == 'E' and len(q) == 4:
            e_ts, e_dials, e_talk = int(q[1]), (int(q[2]) if q[2] else None), (int(q[3]) if q[3] else None)
        elif q[0] == 'E' and len(q) == 6:
            e_ts, e_dials, e_talk = int(q[1]), int(q[2] or 0), int(q[3] or 0)
        elif q[0] == 'H' and len(q) == 13:
            a = who(q[1], q[2])
            if not a: continue
            d = eu.setdefault(a, {'ext': q[1]})
            d['hist'] = {'dials': int(q[3]), 'answered': int(q[4]), 'talk_sec': int(q[5]), 'first': int(q[6]), 'last': int(q[7]),
                         'idle': int(q[8]), 'gap': float(q[9]) if q[9] else None, 'hour': int(q[10]), 'hc': hours(q[11]), 'ha': hours(q[12])}
        elif q[0] in 'XCT' and len(q) == 5:
            a = who(q[1], q[2])
            if not a: continue
            d = eu.setdefault(a, {'ext': q[1]})
            if q[0] == 'X': d['line_online'] = int(q[3]); d['line_state'] = q[4]
            elif q[0] == 'C': d['call_state'] = q[3]; d['call_secs'] = int(q[4])
            elif q[0] == 'T': d['dials'] = int(q[3]); d['talk_sec'] = int(q[4])
    if e_ts is None: raise SystemExit('Euphoria file has no E line: the read is incomplete.')
out = []
for p in rows:
    books = [(b.rsplit(':', 1)[0], int(b.rsplit(':', 1)[1])) for b in p[23].split(';') if ':' in b]
    hc, hr, hp = hours(p[24]), hours(p[25]), hours(p[26])
    calls, rpc, ptps = int(p[7]), int(p[8]), int(p[9])
    r = {'agent': p[2], 'agent_id': p[1], 'alpha_status': p[3], 'campaign': p[4], 'last_seen': num(p[5], int), 'on_call_since': num(p[6], int),
         'calls': calls, 'rpc': rpc, 'rpc_rate': round(100 * rpc / calls, 1) if calls else None, 'ptps': ptps, 'ptp_value': round(float(p[10] or 0), 2),
         'idle_min': num(p[11], int), 'median_gap': num(p[12]), 'first_call': num(p[13], int), 'last_call': num(p[14], int), 'last_outcome': p[15],
         'calls_last_hour': int(p[16] or 0), 'no_outcome': int(p[17] or 0), 'mismatch': int(p[18] or 0), 'big_ptps': int(p[19] or 0),
         'rpc_no_ptp': int(p[20] or 0), 'rpc_no_ptp_followed': int(p[21] or 0), 'detailed_notes': int(p[22] or 0),
         'book': bshort(books[0][0]) if books else '—', 'book_color': bcol(books[0][0]) if books else '#9AA5B1',
         'books': ', '.join(f'{bshort(b)} {n}' for b, n in books),
         'generated_at': gen, 'calls_held': held, 'alpha_total': total}
    e = eu.get(p[2], {})
    r['alpha_calls'] = r['calls']
    h = e.get('hist')
    if e_ts is not None:  # Euphoria is the authority for calls
        h = h or {'dials': 0, 'answered': 0, 'talk_sec': 0, 'first': None, 'last': None, 'idle': None, 'gap': None, 'hour': 0, 'hc': {}, 'ha': {}}
        r.update({'calls': h['dials'], 'answered': h['answered'], 'first_call': h['first'], 'last_call': h['last'], 'idle_min': h['idle'],
                  'median_gap': h['gap'], 'calls_last_hour': h['hour'], 'rpc_rate': round(100 * r['rpc'] / h['dials'], 1) if h['dials'] else None,
                  'calls_source': 'Euphoria'})
        for hh in range(7, 19):
            r[f'c{hh:02d}'] = h['hc'].get(hh, 0); r[f'a{hh:02d}'] = h['ha'].get(hh, 0)
        e = dict(e, dials=h['dials'], talk_sec=h['talk_sec'])
    else:
        r.update({'answered': None, 'calls_source': 'Alpha'})
    r.update({'ext': e.get('ext', ''), 'line_online': e.get('line_online'), 'line_state': e.get('line_state', ''),
              'euph_call_state': e.get('call_state', ''), 'euph_call_secs': e.get('call_secs'), 'euph_at': e_ts,
              'euph_dials': e.get('dials', 0 if e_ts else None), 'talk_sec': e.get('talk_sec', 0 if e_ts else None),
              'euph_dials_all': e_dials, 'euph_talk_all': e_talk})
    for h in range(7, 19):
        r[f'c{h:02d}'] = hc.get(h, 0); r[f'r{h:02d}'] = hr.get(h, 0); r[f'p{h:02d}'] = hp.get(h, 0)
    out.append(r)
out.sort(key=lambda r: (-r['calls'], r['agent']))
when = datetime.datetime.fromtimestamp(gen, datetime.timezone(datetime.timedelta(hours=2))).strftime('%a %-d %b %Y %H:%M:%S')
meta = [{'label': 'Source', 'value': "Alpha Collect: the dialer's live agent list and today's call register; Euphoria TMS: phone lines, calls in progress, dials and talk time today. Both read from the user's signed-in tabs"},
        {'label': 'As at', 'value': when + ' (South African time)'}]
json.dump({'rows': out, 'meta': meta}, open(os.path.join(outdir, 'live_agents.json'), 'w'), separators=(',', ':'))
print(json.dumps({'agents': len(out), 'calls': sum(r['calls'] for r in out), 'held': held, 'alpha_total': total, 'as_at': when,
                  'euphoria_matched': sorted(eu), 'euphoria_dials': e_dials, 'euphoria_talk_min': round(e_talk / 60) if e_talk else None}))
