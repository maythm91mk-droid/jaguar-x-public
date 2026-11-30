// The free match sources (30 Nov 2026: Maytham found the API-Football plan too dear; it stays on the free plan, for need only).
//  1) ESPN's public scoreboard: every league in leagues.json with an "espn" slug. No key, no daily limit.
//  2) yallashoot (ysscores.com), today's page: the leagues ESPN doesn't carry (Iraq, Egypt, Qatar, UAE), "ys" in
//     leagues.json = a pattern of the competition's Arabic title there. Arabic names come with it.
// Both give the same shape the day lists always had (server.js brief()), so the app needs no change.
// Ids: ESPN 9e9 + its event id (as fill.js), yallashoot 7e9 + its match id, never meeting API-Football ids.
'use strict';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const YS = 'https://www.ysscores.com/ar/fixtures';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
const HOUR = 3600000;

const statusAr = { HT: 'استراحة بين الشوطين', FT: 'انتهت', AET: 'انتهت (أشواط إضافية)', PEN: 'انتهت (ترجيح)', PST: 'تأجلت',
  CANC: 'ألغيت', ABD: 'توقفت', ET: 'أشواط إضافية', P: 'ركلات ترجيح', BT: 'استراحة قبل الأشواط الإضافية' };

function create({ log, leagues, teamAr, leagueAr, leagueLogo, baghdadDate, writeJson, readJson }) {
  // espnDays[date] = [match]; ys = { day, list: [match] }; yStart[ys id] = start (only the page before kick-off shows the time)
  const espnDays = {};
  let ys = { day: '', list: [] };
  const yStart = readJson('ysstart.json', {});
  let fullAt = 0, ysAt = 0, liveAt = 0, espnOk = 0, espnFail = 0, ysOk = 0, ysFail = '';
  const sleep = ms => new Promise(f => setTimeout(f, ms));

  const dateOf = t => new Date(t + 3 * HOUR).toISOString().slice(0, 10);          // Baghdad day of a time
  const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const slugs = () => leagues().filter(l => l.espn).map(l => ({ id: l.id, slug: l.espn }));

  // ---------- ESPN ----------
  function side(c) {
    const t = c.team || {};
    const en = t.displayName || t.name || '';
    return { id: +t.id || 0, name: teamAr({ name: en }) || en, en, logo: t.logo || '', goals: c.score == null || c.score === '' ? null : +c.score };
  }
  function fromEspn(ev, lg) {
    const c = (ev.competitions || [])[0] || {};
    const st = c.status || ev.status || {};
    const ty = st.type || {};
    const name = ty.name || '';
    const per = st.period || 1;
    let short;
    if (ty.state === 'in') short = /HALFTIME/.test(name) ? 'HT' : /SHOOTOUT/.test(name) || per >= 5 ? 'P' : /END_OF_REG|END_REGULATION/.test(name) ? 'BT' : per >= 3 ? 'ET' : per >= 2 ? '2H' : '1H';
    else if (ty.state === 'post') short = /POSTPONED/.test(name) ? 'PST' : /CANCEL/.test(name) ? 'CANC' : /ABANDON/.test(name) ? 'ABD' : /PEN/.test(name) ? 'PEN' : /AET|EXTRA/.test(name) ? 'AET' : 'FT';
    else short = /POSTPONED/.test(name) ? 'PST' : /CANCEL/.test(name) ? 'CANC' : 'NS';
    const off = ['PST', 'CANC', 'ABD'].includes(short);
    const state = off ? 'off' : ty.state === 'in' ? 'in' : ty.state === 'post' ? 'post' : 'pre';
    // displayClock "67'" or "90'+3'"
    const clk = String(st.displayClock || '');
    const mm = clk.match(/^(\d+)'?(?:\s*\+\s*(\d+))?/);
    const minute = state === 'in' && !['HT', 'BT', 'P'].includes(short) && mm ? +mm[1] : null;
    const extra = minute != null && mm[2] ? +mm[2] : null;
    const cs = c.competitors || [];
    const h = cs.find(x => x.homeAway === 'home') || cs[0] || {};
    const a = cs.find(x => x.homeAway === 'away') || cs[1] || {};
    const start = Date.parse(ev.date || c.date) || 0;
    return {
      id: 9e9 + (+ev.id || 0), league: lg, leagueName: leagueAr(lg), leagueLogo: leagueLogo(lg),
      season: ev.season?.year || 0, round: '', start, state, short, status: statusAr[short] || '', minute, extra,
      home: side(h), away: side(a), venue: [c.venue?.fullName, c.venue?.address?.city].filter(Boolean).join('، '), referee: '',
      src: 'espn',
    };
  }
  async function espnGet(slug, q) {
    const r = await fetch(`${ESPN}/${slug}/scoreboard?dates=${q.replace(/-/g, '')}`, { headers: { 'User-Agent': 'JaguarXMatches/1.0' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }
  /** One league, the ESPN dates [qs] → its matches placed on their Baghdad days (only the days in [want]). */
  async function espnLeague(l, qs, want, into) {
    for (const q of qs) {
      let j;
      try { j = await espnGet(l.slug, q); espnOk++; } catch (e) { espnFail++; log('free: espn', l.slug, q, e.message); continue; }
      for (const ev of j.events || []) {
        const m = fromEspn(ev, l.id);
        const d = dateOf(m.start);
        if (!want.has(d)) continue;
        m.q = q;
        const list = (into[d] ??= []);
        const k = list.findIndex(x => x.id === m.id);
        if (k >= 0) list[k] = m; else list.push(m);
      }
      await sleep(120);
    }
  }
  /** Every ESPN league for Baghdad days [ds] (ESPN's days follow US time: day before + the day cover a Baghdad day). */
  async function espnAll(ds) {
    const want = new Set(ds), qs = [...new Set(ds.flatMap(d => [shift(d, -1), d]))].sort();
    const into = {};
    const ls = slugs();
    const ok0 = espnOk;
    for (let i = 0; i < ls.length; i += 4) await Promise.all(ls.slice(i, i + 4).map(l => espnLeague(l, qs, want, into)));
    // Nothing answered (ESPN down / no internet): the kept lists stay as they were.
    if (espnOk === ok0) return false;
    for (const d of ds) espnDays[d] = into[d] || [];
    return true;
  }
  /** Only the leagues with a match on now: their ESPN date again (every minute while one is played). */
  async function espnLive(now) {
    const jobs = new Map();
    for (const [d, list] of Object.entries(espnDays)) for (const m of list) {
      const on = m.state === 'in' || (m.state === 'pre' && m.start <= now + 60000 && now - m.start < 3 * HOUR);
      if (!on) continue;
      const l = slugs().find(x => x.id === m.league);
      if (l) jobs.set(l.slug + '@' + m.q, { l, q: m.q, d });
    }
    if (!jobs.size) return false;
    for (const { l, q } of jobs.values()) {
      const days = new Set(Object.keys(espnDays)), into = {};
      await espnLeague(l, [q], days, into);
      for (const [d, list] of Object.entries(into)) {
        const have = espnDays[d] || [];
        for (const m of list) { const k = have.findIndex(x => x.id === m.id); if (k >= 0) have[k] = m; else have.push(m); }
        espnDays[d] = have;
      }
    }
    return true;
  }

  // ---------- yallashoot (today only) ----------
  const ysLeagues = () => leagues().filter(l => l.ys).map(l => ({ id: l.id, re: new RegExp(l.ys) }));
  const skip = /الدرجة|الثاني|الثالث|تحت \d|سيدات|للسيدات|الشباب|للشباب|الأولمبي|الرديف|كأس|السوبر/;
  const attr = (t, k) => ((t.match(new RegExp('\\b' + k + '="([^"]*)"')) || [])[1] || '');
  const num = (blk, cls) => { const m = blk.match(new RegExp('class="' + cls + '[^"]*"[^>]*>\\s*(\\d+)')); return m ? +m[1] : null; };
  function enOf(slugPart) { let s = slugPart; try { s = decodeURIComponent(s); } catch {} return s.replace(/-/g, ' ').trim(); }

  function parseYs(h, d) {
    const out = [];
    const wraps = [...h.matchAll(/<div id="\d+" champ_title="([^"]*)"[^>]*class="matches-wrapper/g)];
    const ls = ysLeagues();
    for (let w = 0; w < wraps.length; w++) {
      const title = wraps[w][1];
      if (skip.test(title)) continue;
      const lg = ls.find(l => l.re.test(title));
      if (!lg) continue;
      const part = h.slice(wraps[w].index, w + 1 < wraps.length ? wraps[w + 1].index : h.length);
      for (const am of part.matchAll(/<a\s[^>]*\bmatch_id="(\d+)"[^>]*>/g)) {
        const tag = am[0], yid = am[1];
        const end = part.indexOf('</a>', am.index);
        const blk = part.slice(am.index, end < 0 ? undefined : end);
        const ds = +attr(tag, 'data-status');
        const cls = attr(tag, 'class');
        const slug = (attr(tag, 'href').match(/\/match\/\d+\/([^"?#]+)/) || [])[1] || '';
        const [hs = '', as = ''] = slug.split('-vs-');
        const live = /\blive-match\b/.test(cls);
        const done = ds === 4 || /انتهت/.test(blk);
        const off = ds === 14 || /match-postponed|تأجلت|ألغيت/.test(cls + blk);
        const state = off ? 'off' : done ? 'post' : live ? 'in' : 'pre';
        const tm = blk.match(/class="match-date">\s*(\d{1,2}):(\d{2})\s*<i[^>]*>\s*([مص])/);
        if (tm) {
          let hh = +tm[1] % 12; if (tm[3] === 'م') hh += 12;
          yStart[yid] = Date.parse(`${d}T${String(hh).padStart(2, '0')}:${tm[2]}:00+03:00`);
        }
        const mins = +(blk.match(/data-minutes="(\d+)"/) || [])[1] || 0;
        const stText = (blk.match(/live-match-status"\s*>([^<]*)</) || [])[1] || '';
        const ht = /استراحة/.test(stText);
        let start = yStart[yid] || 0;
        if (!start && state === 'in') start = Date.now() - (mins + (mins > 45 ? 15 : 0)) * 60000;
        if (!start) start = Date.parse(`${d}T12:00:00+03:00`);
        const short = off ? 'PST' : done ? 'FT' : live ? (ht ? 'HT' : mins > 45 || /الثاني/.test(stText) ? '2H' : '1H') : 'NS';
        const sd = (n, en, img, g) => ({ id: 0, name: n, en, logo: img, goals: state === 'pre' || state === 'off' ? null : g });
        out.push({
          id: 7e9 + +yid, league: lg.id, leagueName: leagueAr(lg.id), leagueLogo: leagueLogo(lg.id), season: 0,
          round: attr(tag, 'title'), start, state, short, status: statusAr[short] || '', minute: state === 'in' && !ht && mins ? mins : null,
          extra: null, home: sd(attr(tag, 'home_name'), enOf(hs), attr(tag, 'home_image'), num(blk, 'first-team-result')),
          away: sd(attr(tag, 'away_name'), enOf(as), attr(tag, 'away_image'), num(blk, 'second-team-result')),
          venue: '', referee: '', src: 'ys',
        });
      }
    }
    return out;
  }
  async function ysToday() {
    const d = baghdadDate(0);
    const r = await fetch(YS, { headers: { 'User-Agent': UA, 'Accept-Language': 'ar' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('http ' + r.status);
    const h = await r.text();
    if (!/matches-wrapper/.test(h)) throw new Error('no list (blocked?)');
    ys = { day: d, list: parseYs(h, d) };
    for (const k of Object.keys(yStart)) if (Date.now() - yStart[k] > 3 * 86400000) delete yStart[k];
    writeJson('ysstart.json', yStart);
    ysOk++; ysFail = '';
  }

  // ---------- the plan (server.js calls it every minute) ----------
  async function tick() {
    const now = Date.now();
    const d0 = baghdadDate(0), d1 = baghdadDate(1), dm = baghdadDate(-1);
    // Every list again each 30 minutes: yesterday (a match after midnight still on), today, tomorrow.
    if (now - fullAt > 30 * 60000 || !espnDays[d0]) {
      fullAt = now;
      await espnAll([dm, d0, d1]);
      for (const k of Object.keys(espnDays)) if (k < baghdadDate(-7)) delete espnDays[k];
      log('free: espn', [dm, d0, d1].map(d => d + ' ' + (espnDays[d] || []).length).join(', '));
    } else if (now - liveAt >= 55000) {
      liveAt = now;
      await espnLive(now);
    }
    // yallashoot: every 2 minutes while one of its matches is on, else every 30 minutes.
    const ysOn = ys.day === d0 && ys.list.some(m => m.state === 'in' || (m.state === 'pre' && m.start <= now && now - m.start < 3 * HOUR));
    if (ysLeagues().length && (ys.day !== d0 || now - ysAt > (ysOn ? 2 : 30) * 60000)) {
      ysAt = now;
      try { await ysToday(); if (ys.list.length) log('free: ys', ys.list.length, 'matches'); } catch (e) { ysFail = e.message; log('free: ys', e.message); }
    }
  }

  /** The matches of Baghdad day [d] (sorted by the caller). */
  function day(d) {
    const e = espnDays[d] || [];
    return ys.day === d ? [...e, ...ys.list] : e;
  }
  /** A day the loop doesn't keep (the calendar asking): ESPN only, once. */
  async function other(d) { await espnAll([d]); return espnDays[d] || []; }
  /** True when [d] is known from ESPN (a fetch answered). */
  const has = d => !!espnDays[d];
  const status = () => ({ espnOk, espnFail, ysOk, ysFail, days: Object.fromEntries(Object.entries(espnDays).map(([d, l]) => [d, l.length])), ys: ys.day + ' ' + ys.list.length });
  return { tick, day, other, has, status, parseYs };
}

module.exports = { create };
