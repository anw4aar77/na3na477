(() => {
  const $ = (sel) => document.querySelector(sel);
  const main = $('#main');
  let overview = null;
  let session = { loginEnabled: false, user: null };

  // ---------- helpers ----------
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : null);
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'href') el.setAttribute('href', safeUrl(v) || v.startsWith('#') || v.startsWith('/') ? v : '#');
      else if (k === 'style') Object.assign(el.style, v);
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) el.append(kid && kid.nodeType ? kid : document.createTextNode(kid ?? ''));
    return el;
  }
  const num = (n) => Math.floor(Number(n) || 0).toLocaleString('en-US');
  function short(n) {
    n = Number(n) || 0;
    for (const [v, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
      if (n >= v) return `${(n / v).toFixed(n / v >= 100 ? 0 : 2).replace(/\.?0+$/, '')}${u}`;
    }
    return String(Math.floor(n));
  }
  const date = (ts) => (ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Unknown');
  const coin = (cls = '') => overview?.coinEmojiId
    ? h('img', { class: `coin ${cls}`, src: `https://cdn.discordapp.com/emojis/${overview.coinEmojiId}.png?size=64`, alt: 'GDN' })
    : null;
  const avatar = (url, name) => h('img', { class: 'avatar', src: url, alt: '', width: 42, height: 42, loading: 'lazy' });
  const loading = () => h('p', { class: 'empty' }, 'Loading…');
  const failed = (what) => h('p', { class: 'empty warn' }, `Could not load ${what}. Refresh the page to try again.`);

  async function api(path) {
    const res = await fetch(`/api/${path}`, { credentials: 'same-origin' });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.error || String(res.status));
    }
    return res.json();
  }
  async function post(path, body) {
    const res = await fetch(`/api/${path}`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Something went wrong. Try again.');
    return j;
  }

  let timers = [];
  const every = (fn, ms) => { const t = setInterval(fn, ms); timers.push(t); return t; };
  function toast(text, bad) {
    const el = h('div', { class: `toast ${bad ? 'bad' : ''}`, role: 'status' }, text);
    document.body.append(el);
    setTimeout(() => el.remove(), 4500);
  }
  function clock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return d ? `${d}d ${p(hh)}:${p(m)}:${p(sec)}` : `${p(hh)}:${p(m)}:${p(sec)}`;
  }
  function loginPrompt(root, text) {
    root.append(h('p', { class: 'sub' }, text),
      session.loginEnabled ? h('a', { class: 'btn', href: '/auth/login' }, 'Log in with Discord') : h('p', { class: 'warn' }, 'Login is not set up yet. The server owner needs to add CLIENT_SECRET to the bot settings.'));
  }

  function rich(text) {
    const wrap = h('div');
    for (const line of String(text || '').split('\n')) {
      if (!line.trim()) continue;
      const p = h('p');
      line.split('**').forEach((part, i) => p.append(i % 2 ? h('strong', {}, part) : document.createTextNode(part)));
      wrap.append(p);
    }
    return wrap;
  }

  function tabs(options, active, onPick) {
    const bar = h('div', { class: 'tabs', role: 'group' });
    options.forEach(([key, label]) => {
      bar.append(h('button', {
        type: 'button', 'aria-pressed': String(key === active),
        onclick: () => { onPick(key); }
      }, label));
    });
    return bar;
  }

  // ---------- pages ----------
  async function home(root) {
    const o = overview;
    const result = h('div', { 'aria-live': 'polite' });
    const input = h('input', { id: 'check-id', type: 'text', inputMode: 'numeric', placeholder: 'Paste a Discord user ID', autocomplete: 'off', 'aria-label': 'Discord user ID' });
    const form = h('form', { class: 'check', onsubmit: async (e) => {
      e.preventDefault();
      const id = input.value.trim();
      result.replaceChildren();
      if (!/^\d{15,25}$/.test(id)) {
        result.append(h('div', { class: 'verdict bad' }, h('strong', {}, 'That is not a user ID'), 'A Discord ID is 17 to 20 digits. Turn on Developer Mode, right-click the user, then choose Copy User ID.'));
        return;
      }
      try {
        const list = await api('scammers');
        const hit = list.find((s) => s.id === id);
        result.append(hit
          ? h('div', { class: 'verdict bad' }, h('strong', {}, `${hit.name} is on the scammer list`), `Reason: ${hit.reason || 'No reason saved'}. Added ${date(hit.addedAt)}. Do not pay this account.`)
          : h('div', { class: 'verdict good' }, h('strong', {}, 'Not on the scammer list'), 'This does not prove the person is safe. Use a mediator for large deals.'));
      } catch { result.append(failed('the scammer list')); }
    } }, input, h('button', { type: 'submit' }, 'Check user'));

    const s = o.stats;
    const rows = [
      ['Members', num(s.members)], ['Verified sellers', num(s.sellers)], ['Staff', num(s.staff)], ['Mediators', num(s.mediators)],
      ['Deals completed', num(s.deals)], ['Deals this week', num(s.dealsThisWeek)], ['Feedback posted', num(s.feedbacks)],
      ['Scammers listed', num(s.scammers)], ['Private stores active', num(s.activeStores)]
    ];
    const supply = h('li', {}, h('span', { class: 'label' }, 'GDN in circulation'), h('span', { class: 'val' }, coin(), num(s.gdnSupply)));

    const apps = h('ul', { class: 'ledger' },
      h('li', {}, h('span', { class: 'label' }, 'Seller applications'), h('span', { class: `tag ${o.applications.seller ? 'on' : 'off'}`, style: { marginLeft: 'auto' } }, o.applications.seller ? 'Open' : 'Closed')),
      h('li', {}, h('span', { class: 'label' }, 'Staff applications'), h('span', { class: `tag ${o.applications.staff ? 'on' : 'off'}`, style: { marginLeft: 'auto' } }, o.applications.staff ? 'Open' : 'Closed')));

    root.append(
      h('h1', { class: 'hero' }, 'Check before you pay.'),
      h('p', { class: 'lede' }, `${o.name} keeps a public list of scammers. Look up any Discord ID before you send credits.`),
      form, result,
      h('h2', {}, 'Earn free GDN'),
      h('p', { class: 'sub' }, 'Log in with Discord, claim a daily and weekly reward, finish sponsored tasks and try your luck on the spin.'),
      h('p', {}, h('a', { class: 'btn', href: '#/earn' }, 'Start earning'), ' ', h('a', { class: 'btn ghost', href: '#/spin' }, 'Spin the wheel')),
      h('h2', {}, 'The server in numbers'),
      h('ul', { class: 'ledger' }, rows.map(([l, v]) => h('li', {}, h('span', { class: 'label' }, l), h('span', { class: 'val' }, v))), supply),
      h('h2', {}, 'Applications'), apps,
      o.inviteUrl ? h('p', { style: { marginTop: '32px' } }, h('a', { class: 'btn', href: o.inviteUrl }, 'Join the Discord server')) : null
    );
  }

  async function leaderboards(root) {
    root.append(h('h1', { class: 'page' }, 'Leaderboards'), h('p', { class: 'sub' }, 'The top 10 in each category, refreshed every time you open this page.'));
    const body = h('div', {}, loading());
    root.append(body);
    let data;
    try { data = await api('leaderboards'); } catch { body.replaceChildren(failed('the leaderboards')); return; }

    const render = (key) => {
      const bar = tabs([['coins', 'GDN coins'], ['xp', 'Seller XP'], ['invites', 'Invites']], key, render);
      const list = h('div');
      const items = data[key];
      if (!items.length) list.append(h('p', { class: 'empty' }, 'Nobody is on this board yet.'));
      items.forEach((e, i) => {
        const end = key === 'coins' ? h('div', { class: 'end' }, coin(), num(e.value))
          : key === 'xp' ? h('div', { class: 'end' }, h('div', {}, `Level ${e.level}`, h('small', {}, `${num(e.value)} XP, ${num(e.dones)} deals`)))
          : h('div', { class: 'end' }, h('div', {}, `${num(e.value)}`, h('small', {}, 'valid invites')));
        list.append(h('div', { class: 'row' }, h('div', { class: `rank ${i < 3 ? 'top' : ''}` }, String(i + 1)), avatar(e.avatar, e.name), h('div', { class: 'grow' }, h('div', { class: 'name' }, e.name)), end));
      });
      body.replaceChildren(bar, list);
    };
    render('coins');
  }

  async function scammers(root) {
    root.append(h('h1', { class: 'page' }, 'Scammer list'), h('p', { class: 'sub' }, 'Accounts reported and confirmed by staff. Never trade with anyone on this list.'));
    const body = h('div', {}, loading());
    root.append(body);
    let list;
    try { list = await api('scammers'); } catch { body.replaceChildren(failed('the scammer list')); return; }
    const results = h('div');
    const draw = (q) => {
      const needle = q.trim().toLowerCase();
      const shown = list.filter((s) => !needle || s.name.toLowerCase().includes(needle) || s.id.includes(needle));
      results.replaceChildren(...(shown.length ? shown.map((s) => {
        const proof = safeUrl(s.proof) ? h('a', { href: s.proof, target: '_blank', rel: 'noopener noreferrer' }, 'View proof') : (s.proof || 'No proof saved');
        return h('div', { class: 'row' }, avatar(s.avatar, s.name),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, s.name), h('div', { class: 'meta' }, `ID ${s.id}`), h('div', { class: 'quote' }, s.reason || 'No reason saved'), h('div', { class: 'meta' }, proof)),
          h('div', { class: 'end warn' }, h('small', {}, `Added ${date(s.addedAt)}`)));
      }) : [h('p', { class: 'empty' }, list.length ? 'No one matches that search.' : 'The list is empty.')]));
    };
    const search = h('input', { class: 'search', type: 'search', placeholder: `Search ${list.length} listed accounts by name or ID`, 'aria-label': 'Search scammers', oninput: (e) => draw(e.target.value) });
    body.replaceChildren(search, results);
    draw('');
  }

  async function team(root) {
    root.append(h('h1', { class: 'page' }, 'Team'), h('p', { class: 'sub' }, 'Verified sellers, staff and mediators of the server.'));
    const body = h('div', {}, loading());
    root.append(body);
    let data;
    try { data = await api('team'); } catch { body.replaceChildren(failed('the team')); return; }
    const render = (key) => {
      const bar = tabs([['sellers', `Sellers (${data.sellers.length})`], ['staff', `Staff (${data.staff.length})`], ['mediators', `Mediators (${data.mediators.length})`]], key, render);
      const grid = h('div', { class: 'people' }, data[key].map((m) => h('div', { class: 'row' }, avatar(m.avatar, m.name),
        h('div', { class: 'grow' }, h('div', { class: 'name' }, m.name), m.level ? h('div', { class: 'meta' }, `Level ${m.level}, ${num(m.dones)} deals`) : null))));
      body.replaceChildren(bar, data[key].length ? grid : h('p', { class: 'empty' }, 'No one here yet.'));
    };
    render('sellers');
  }

  async function store(root) {
    root.append(h('h1', { class: 'page' }, 'Store prices'), h('p', { class: 'sub' }, 'Prices are in ProBot credits. Open a ticket in Discord to buy.'));
    const body = h('div', {}, loading());
    root.append(body);
    let p;
    try { p = await api('pricing'); } catch { body.replaceChildren(failed('prices')); return; }
    const priced = (items) => h('div', {}, items.map((i) => h('div', { class: 'row' },
      h('div', { class: 'grow' }, h('div', { class: 'name' }, i.name), h('div', { class: 'meta' }, i.desc)),
      h('div', { class: 'end' }, `${short(i.price)} credits`))));
    body.replaceChildren(
      h('h2', { style: { marginTop: 0 } }, 'Advertising'), priced(p.ads),
      h('h2', {}, 'Private store room'), priced(p.privateStore),
      h('h2', {}, 'Invite rewards'),
      h('p', { class: 'sub' }, 'Invite real members with your personal link and claim credits.'),
      h('div', {}, p.inviteRewards.map((t) => h('div', { class: 'row' }, h('div', { class: 'grow' }, `${t.invites} ${t.invites === 1 ? 'invite' : 'invites'}`), h('div', { class: 'end' }, `${t.reward} credits`))))
    );
  }

  async function rules(root) {
    root.append(h('h1', { class: 'page' }, 'Rules'));
    const body = h('div', {}, loading());
    root.append(body);
    let list;
    try { list = await api('rules'); } catch { body.replaceChildren(failed('the rules')); return; }
    if (!list.length) { body.replaceChildren(h('p', { class: 'empty' }, 'No rules are published yet.')); return; }
    let key = list[0].key;
    let lang = 'en';
    const render = () => {
      const cat = list.find((r) => r.key === key);
      const text = cat[lang] || cat.en;
      body.replaceChildren(
        tabs(list.map((r) => [r.key, r.label]), key, (k) => { key = k; render(); }),
        tabs([['en', 'English'], ['ar', 'العربية']], lang, (l) => { lang = l; render(); }),
        h('h2', { style: { marginTop: '8px' } }, text.title),
        h('p', { class: 'sub' }, text.subtitle),
        h('div', { class: 'rules-body', dir: lang === 'ar' ? 'rtl' : 'ltr', lang }, rich(text.body))
      );
    };
    render();
  }

  async function activity(root) {
    root.append(h('h1', { class: 'page' }, 'Recent activity'), h('p', { class: 'sub' }, 'The latest completed deals and customer feedback.'));
    const body = h('div', {}, loading());
    root.append(body);
    let a;
    try { a = await api('activity'); } catch { body.replaceChildren(failed('activity')); return; }
    const deals = a.deals.length ? a.deals.map((d) => h('div', { class: 'row' }, avatar(d.seller.avatar, d.seller.name),
      h('div', { class: 'grow' }, h('div', { class: 'name' }, d.product || 'Deal'), h('div', { class: 'meta' }, `Sold by ${d.seller.name}, ${date(d.createdAt)}`)),
      d.price ? h('div', { class: 'end' }, d.price) : null)) : [h('p', { class: 'empty' }, 'No deals yet.')];
    const fb = a.feedback.length ? a.feedback.map((f) => h('div', { class: 'row' }, avatar(f.author.avatar, f.author.name),
      h('div', { class: 'grow' }, h('div', { class: 'name' }, f.author.name, f.seller ? ` about ${f.seller.name}` : ''), h('div', { class: 'quote' }, f.content), h('div', { class: 'meta' }, date(f.createdAt))))) : [h('p', { class: 'empty' }, 'No feedback yet.')];
    body.replaceChildren(h('div', { class: 'cols' }, h('section', {}, h('h2', {}, 'Completed deals'), deals), h('section', {}, h('h2', {}, 'Feedback'), fb)));
  }

  // ---------- earn ----------
  async function earn(root) {
    root.append(h('h1', { class: 'page' }, 'Earn GDN'), h('p', { class: 'sub' }, 'Claim your daily and weekly rewards, and finish sponsored tasks to collect more GDN. Spend them on the spin or send them to friends.'));
    if (!session.user) { loginPrompt(root, 'Log in with Discord to claim your rewards.'); return; }
    const body = h('div', {}, loading());
    root.append(body);

    const load = async () => {
      let st;
      try { st = await api('earn'); } catch (e) { body.replaceChildren(h('p', { class: 'empty warn' }, /^\d+$/.test(e.message) ? 'Could not load your rewards. Refresh the page.' : e.message)); return; }
      draw(st);
    };

    function claimCard({ title, desc, amountText, readyAt, onClaim, extra }) {
      const btn = h('button', { type: 'button' }, 'Claim');
      const status = h('div', { class: 'meta' });
      const tick = () => {
        const left = readyAt - Date.now();
        if (left > 0) { btn.disabled = true; btn.textContent = clock(left); status.textContent = 'Come back when the timer ends.'; }
        else { btn.disabled = false; btn.textContent = 'Claim'; status.textContent = 'Ready to claim.'; }
      };
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { const r = await onClaim(); toast(`+${num(r.amount)} GDN added to your wallet`); await load(); }
        catch (e) { toast(e.message, true); await load(); }
      });
      tick();
      every(tick, 1000);
      return h('div', { class: 'card' }, h('h3', {}, title), h('p', { class: 'meta' }, desc),
        h('div', { class: 'amount' }, coin(), amountText), extra || null, h('div', { class: 'card-foot' }, btn, status));
    }

    function taskCard(t) {
      const btn = h('button', { type: 'button' }, `Start (+${num(t.reward)} GDN)`);
      const status = h('div', { class: 'meta' }, `Opens ${t.host}. Stay on the page for ${t.seconds} seconds, then come back and claim.`);
      const foot = h('div', { class: 'card-foot' }, btn, status);
      let phase = 'idle';
      if (t.done) { btn.disabled = true; btn.textContent = 'Completed'; status.textContent = 'You finished this one.'; }
      else if (t.readyAt > Date.now()) {
        btn.disabled = true;
        const tick = () => {
          const left = t.readyAt - Date.now();
          if (left <= 0) { load(); return; }
          btn.textContent = clock(left); status.textContent = 'Available again after the timer.';
        };
        tick(); every(tick, 1000);
      } else {
        btn.addEventListener('click', async () => {
          if (phase === 'wait') return;
          if (phase === 'claim') {
            btn.disabled = true;
            try { const r = await post('earn/task/claim', { id: t.id }); toast(`+${num(r.amount)} GDN added to your wallet`); }
            catch (e) { toast(e.message, true); }
            await load();
            return;
          }
          const win = window.open('', '_blank'); // opened now so the browser does not block it
          btn.disabled = true;
          try {
            const r = await post('earn/task/start', { id: t.id });
            if (win) { win.opener = null; win.location.href = r.url; } else { window.open(r.url, '_blank', 'noopener'); }
            phase = 'wait';
            let left = r.seconds;
            const tick = () => {
              if (left > 0) { btn.textContent = `Wait ${left}s`; left -= 1; return; }
              phase = 'claim'; btn.disabled = false; btn.textContent = 'Claim reward'; status.textContent = 'Done? Claim your GDN.';
              clearInterval(timer);
            };
            const timer = every(tick, 1000);
            tick();
          } catch (e) { if (win) win.close(); toast(e.message, true); btn.disabled = false; }
        });
      }
      return h('div', { class: 'card' }, h('h3', {}, t.title), t.description ? h('p', { class: 'meta' }, t.description) : null,
        h('div', { class: 'amount' }, coin(), `+${num(t.reward)}`), foot);
    }

    function draw(st) {
      timers.forEach(clearInterval); timers = [];
      const streakDots = h('div', { class: 'streak' }, `Streak: ${st.daily.streak} ${st.daily.streak === 1 ? 'day' : 'days'}. Claim every day to grow your reward up to ${num(st.daily.maxAmount)} GDN.`);
      body.replaceChildren(
        h('div', { class: 'wallet-line' }, 'Your balance', h('strong', {}, coin(), num(st.balance))),
        h('div', { class: 'cards' },
          claimCard({ title: 'Daily reward', desc: 'Every 24 hours. Keep your streak alive for a bigger reward.', amountText: `+${num(st.daily.amount)}`, readyAt: st.daily.readyAt, onClaim: () => post('earn/daily'), extra: streakDots }),
          claimCard({ title: 'Weekly reward', desc: 'Every 7 days.', amountText: `+${num(st.weekly.amount)}`, readyAt: st.weekly.readyAt, onClaim: () => post('earn/weekly') })),
        h('h2', {}, 'Sponsored tasks'),
        st.tasks.length
          ? h('div', { class: 'cards' }, st.tasks.map(taskCard))
          : h('p', { class: 'empty' }, 'No sponsored tasks right now. Check back soon.'),
        h('p', { class: 'meta', style: { marginTop: '28px' } }, 'Rewards go to members of the server with a Discord account at least a few days old. One account per person.')
      );
    }
    await load();
  }

  // ---------- spin ----------
  async function spin(root) {
    root.append(h('h1', { class: 'page' }, 'GDN Spin'), h('p', { class: 'sub' }, 'Pay GDN, spin the wheel and win credits, ads, roles and more GDN.'));
    if (!session.user) { loginPrompt(root, 'Log in with Discord to spin the wheel.'); return; }
    const body = h('div', {}, loading());
    root.append(body);
    let cfg, wallet;
    try { [cfg, wallet] = await Promise.all([api('spin/config'), api('wallet')]); }
    catch (e) { body.replaceChildren(h('p', { class: 'empty warn' }, /^\d+$/.test(e.message) ? 'Could not load the spin. Refresh the page.' : e.message)); return; }
    if (!wallet.inServer) { body.replaceChildren(h('p', { class: 'empty warn' }, 'Join the Discord server first, then come back to spin.')); return; }

    let balance = wallet.balance;
    let rot = 0;
    let busy = false;
    const names = Object.fromEntries(cfg.prizes.map((p) => [p.key, p.name]));

    const SIZE = 520;
    const canvas = h('canvas', { class: 'wheel', width: SIZE, height: SIZE, 'aria-label': 'Prize wheel', role: 'img' });
    const ctx = canvas.getContext('2d');
    const n = cfg.wheel.length;
    const seg = (Math.PI * 2) / n;
    const R = SIZE / 2;
    ctx.translate(R, R);
    cfg.wheel.forEach((p, i) => {
      const mid = -Math.PI / 2 + i * seg;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R - 10, mid - seg / 2, mid + seg / 2); ctx.closePath();
      ctx.fillStyle = p.fill; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = '#f0d48e'; ctx.stroke();
      ctx.save(); ctx.rotate(mid); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillStyle = p.text; ctx.font = '700 25px system-ui, sans-serif';
      ctx.fillText(p.label, R - 34, 0, R * 0.62); ctx.restore();
    });
    ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fillStyle = '#d9a441'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#f0d48e'; ctx.stroke();
    ctx.fillStyle = '#08231c'; ctx.font = '700 24px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('GDN', 0, 1);

    const balanceEl = h('strong', {}, coin(), num(balance));
    const result = h('div', { class: 'spin-result', 'aria-live': 'polite' });
    const buttons = cfg.options.map((o) => h('button', { type: 'button', onclick: () => go(o) }, `${o.count} spin${o.count > 1 ? 's' : ''} · ${num(o.cost)} GDN`));
    const refresh = () => { balanceEl.replaceChildren(coin(), num(balance)); buttons.forEach((b, i) => { b.disabled = busy || balance < cfg.options[i].cost; }); };

    async function go(o) {
      if (busy) return;
      busy = true; refresh(); result.replaceChildren();
      let r;
      try { r = await post('spin', { count: o.count }); }
      catch (e) { toast(e.message, true); busy = false; refresh(); return; }
      const idx = cfg.wheel.findIndex((p) => p.key === r.best);
      const segDeg = 360 / n;
      const want = ((-idx * segDeg + (Math.random() - 0.5) * segDeg * 0.6) % 360 + 360) % 360;
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      rot += (((want - (rot % 360)) + 360) % 360) + (reduce ? 0 : 360 * 5);
      canvas.style.transition = reduce ? 'none' : 'transform 4.2s cubic-bezier(.12,.6,.1,1)';
      canvas.style.transform = `rotate(${rot}deg)`;
      setTimeout(() => {
        balance = r.balance; busy = false; refresh(); showResult(r);
      }, reduce ? 50 : 4300);
    }

    function showResult(r) {
      const counts = {};
      r.results.forEach((k) => { counts[k] = (counts[k] || 0) + 1; });
      const order = cfg.prizes.map((p) => p.key).filter((k) => counts[k]);
      const lines = [h('h3', {}, r.results.length > 1 ? 'Your prizes' : 'You got')];
      lines.push(h('ul', { class: 'ledger' }, order.map((k) => h('li', {}, h('span', { class: 'label' }, names[k]), h('span', { class: 'val small' }, counts[k] > 1 ? `×${counts[k]}` : '')))));
      if (r.freeSpins) lines.push(h('p', { class: 'meta' }, `${r.freeSpins} free extra spin${r.freeSpins > 1 ? 's' : ''} from Again.`));
      if (r.gdnWon) lines.push(h('p', { class: 'good' }, `+${num(r.gdnWon)} GDN were added to your wallet.`));
      if (r.autoGranted && r.autoGranted.length) lines.push(h('p', { class: 'good' }, `${r.autoGranted.join(', ')} added to you on Discord.`));
      if (r.claimId) lines.push(h('p', {}, `Prize to collect: open a ticket in Discord and give this Claim ID: `, h('strong', {}, `#${r.claimId}`), r.credits ? ` (${short(r.credits)} credits in total).` : '.'));
      result.replaceChildren(...lines);
    }

    refresh();
    body.replaceChildren(
      h('div', { class: 'wallet-line' }, 'Your balance', balanceEl),
      h('div', { class: 'wheel-wrap' }, h('div', { class: 'pointer', 'aria-hidden': 'true' }), canvas),
      h('div', { class: 'spin-actions' }, ...buttons),
      result,
      h('h2', {}, 'Prizes'),
      h('div', { class: 'chips' }, cfg.prizes.map((p) => h('span', { class: 'tag' }, p.key === 'again' ? 'Again (free extra spin)' : p.name))),
      h('p', { class: 'meta', style: { marginTop: '14px' } }, 'Credits, ads and Spotify are delivered by staff. Keep your Claim ID and open a ticket on Discord.')
    );
  }

  // ---------- transfer (inside the wallet page) ----------
  function transferCard(wallet, balance) {
    const card = h('div', { class: 'card wide' }, h('h3', {}, 'Send GDN'));
    if (!wallet.inServer) { card.append(h('p', { class: 'meta' }, 'Join the Discord server to send GDN.')); return card; }
    if (!wallet.transferEnabled) { card.append(h('p', { class: 'warn' }, 'Transfers are closed right now by an admin.')); return card; }

    let picked = null;
    const picks = h('div', { class: 'picks' });
    const chosen = h('div', { class: 'chosen' });
    const search = h('input', { type: 'search', placeholder: 'Search a member by name or paste their ID', autocomplete: 'off', 'aria-label': 'Member to send GDN to' });
    const amount = h('input', { type: 'text', inputMode: 'text', placeholder: 'Amount, e.g. 500, 10k, 2.5m', autocomplete: 'off', 'aria-label': 'Amount' });
    const send = h('button', { type: 'button', disabled: true }, 'Send');
    const refresh = () => { send.disabled = !picked; };

    const choose = (m) => {
      picked = m; picks.replaceChildren();
      chosen.replaceChildren(avatar(m.avatar, m.name), h('span', {}, `Sending to ${m.name}`), h('button', { type: 'button', class: 'link', onclick: () => { picked = null; chosen.replaceChildren(); refresh(); search.focus(); } }, 'Change'));
      refresh();
    };
    let t;
    search.addEventListener('input', () => {
      clearTimeout(t);
      const q = search.value.trim();
      if (q.length < 2) { picks.replaceChildren(); return; }
      t = setTimeout(async () => {
        try {
          const list = await api(`members/search?q=${encodeURIComponent(q)}`);
          picks.replaceChildren(...(list.length ? list.map((m) => h('button', { type: 'button', class: 'pick', onclick: () => choose(m) }, avatar(m.avatar, m.name), m.name)) : [h('p', { class: 'meta' }, 'No member found.')]));
        } catch (e) { picks.replaceChildren(h('p', { class: 'meta warn' }, e.message)); }
      }, 300);
    });
    send.addEventListener('click', async () => {
      if (!picked) return;
      send.disabled = true;
      try {
        const r = await post('transfer', { targetId: picked.id, amount: amount.value });
        toast(`Sent to ${picked.name}. New balance: ${num(r.balance)} GDN`);
        route();
      } catch (e) { toast(e.message, true); refresh(); }
    });
    card.append(h('p', { class: 'meta' }, `Your balance: ${num(balance)} GDN. The member gets a DM from the bot.`), search, picks, chosen, amount, h('div', { class: 'card-foot' }, send));
    return card;
  }

  async function me(root) {
    root.append(h('h1', { class: 'page' }, 'My wallet'));
    if (!session.user) {
      loginPrompt(root, 'Log in with Discord to see your GDN balance, seller level, invites and private stores, and to earn and send GDN. The site only reads your name and avatar.');
      return;
    }
    const body = h('div', {}, loading());
    root.append(body);
    let d, w;
    try { [d, w] = await Promise.all([api('me'), api('wallet')]); } catch { body.replaceChildren(failed('your wallet')); return; }

    const badges = h('p', {}, ...['seller', 'staff', 'mediator'].filter((r) => d.roles[r]).map((r) => h('span', { class: 'tag on', style: { marginRight: '8px' } }, r[0].toUpperCase() + r.slice(1))));
    const parts = [
      d.inServer ? badges : h('p', { class: 'warn' }, 'You are not in the server yet, so some details are empty.'),
      h('div', { class: 'wallet-hero' }, coin('lg'), h('div', {}, h('div', { class: 'big' }, num(d.coins.balance)), h('div', { class: 'meta' }, d.coins.rank ? `Rank ${d.coins.rank} of ${d.coins.holders} holders` : 'Not ranked yet. Earn GDN to appear on the board.')))
    ];

    parts.push(h('p', { style: { marginTop: '20px' } }, h('a', { class: 'btn', href: '#/earn' }, 'Earn GDN'), ' ', h('a', { class: 'btn ghost', href: '#/spin' }, 'Spin the wheel')));
    parts.push(transferCard(w, d.coins.balance));

    if (d.xp) {
      const bar = h('span', { style: { width: `${Math.round(d.xp.ratio * 100)}%` } });
      parts.push(h('h2', {}, 'Seller level'), h('p', {}, `Level ${d.xp.level}, ${num(d.xp.xp)} XP in total`),
        h('div', { class: 'bar', role: 'img', 'aria-label': `${Math.round(d.xp.ratio * 100)} percent to next level` }, bar),
        h('p', { class: 'meta' }, `${num(d.xp.current)} of ${num(d.xp.needed)} XP to level ${d.xp.level + 1}. ${num(d.xp.dones)} deals and ${num(d.xp.feedbacks)} feedbacks so far.`));
    }

    const inv = d.invites;
    parts.push(h('h2', {}, 'Invites'),
      h('ul', { class: 'ledger' }, [['Valid invites', inv.totalValid], ['Points available', inv.pointsAvailable], ['Pending claims', inv.pendingClaims], ['Redeemed', inv.redeemed]]
        .map(([l, v]) => h('li', {}, h('span', { class: 'label' }, l), h('span', { class: 'val' }, num(v))))),
      inv.nextTier ? h('p', { class: 'meta', style: { marginTop: '12px' } }, `${inv.nextTier.remaining} more valid ${inv.nextTier.remaining === 1 ? 'invite' : 'invites'} to unlock ${inv.nextTier.reward} credits.`) : h('p', { class: 'meta' }, 'You reached the top invite tier.'));

    parts.push(h('h2', {}, 'Private stores'));
    parts.push(d.stores.length ? h('div', {}, d.stores.map((s) => {
      const days = Math.ceil((s.expiresAt - Date.now()) / 86400000);
      return h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'name' }, s.name), h('div', { class: 'meta' }, s.plan === 'month' ? '1 month plan' : '1 week plan')),
        h('div', { class: `end ${days <= 0 ? 'warn' : ''}` }, days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} left` : 'Expired'));
    })) : h('p', { class: 'empty' }, 'You have no private store. Open a ticket in Discord to get one.'));
    body.replaceChildren(...parts);
  }

  // ---------- shell ----------
  const PAGES = [
    ['/', 'Home', home], ['/earn', 'Earn GDN', earn], ['/spin', 'Spin', spin], ['/leaderboards', 'Leaderboards', leaderboards], ['/scammers', 'Scammer list', scammers],
    ['/team', 'Team', team], ['/store', 'Store prices', store], ['/rules', 'Rules', rules],
    ['/activity', 'Activity', activity], ['/me', 'My wallet', me]
  ];

  function drawNav(path) {
    $('#nav').replaceChildren(...PAGES.map(([p, label]) => h('a', { href: `#${p}`, 'aria-current': p === path ? 'page' : null }, label)));
  }
  function drawAccount() {
    const el = $('#account');
    if (session.user) {
      el.replaceChildren(h('div', { class: 'chip' }, h('img', { src: session.user.avatar, alt: '' }), h('div', {}, session.user.name, h('small', {}, h('a', { href: '/auth/logout' }, 'Log out')))));
    } else if (session.loginEnabled) {
      el.replaceChildren(h('a', { class: 'btn ghost', href: '/auth/login' }, 'Log in'));
    } else {
      el.replaceChildren();
    }
  }

  async function route() {
    const path = location.hash.replace(/^#/, '') || '/';
    const page = PAGES.find(([p]) => p === path) || PAGES[0];
    drawNav(page[0]);
    document.title = page[0] === '/' ? `${overview?.name || 'Golden Store'}` : `${page[1]} | ${overview?.name || 'Golden Store'}`;
    timers.forEach(clearInterval); timers = [];
    main.replaceChildren();
    await page[2](main);
    window.scrollTo(0, 0);
  }

  async function init() {
    try {
      [overview, session] = await Promise.all([api('overview'), api('session')]);
    } catch {
      main.replaceChildren(h('h1', { class: 'page' }, 'The site could not reach the bot'), h('p', { class: 'sub' }, 'Make sure the bot is online, then refresh this page.'));
      return;
    }
    $('#brand-name').textContent = overview.name;
    if (overview.icon) $('#brand-icon').src = overview.icon; else $('#brand-icon').remove();
    drawAccount();
    window.addEventListener('hashchange', route);
    route();
  }
  init();
})();
