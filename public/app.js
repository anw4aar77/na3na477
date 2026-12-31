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
  function ago(ts) {
    const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
    const hrs = Math.round(m / 60);
    return hrs < 48 ? `${hrs} hour${hrs === 1 ? '' : 's'} ago` : `${Math.round(hrs / 24)} days ago`;
  }
  const loading = () => h('p', { class: 'empty' }, 'Loading…');
  const failed = (what) => h('p', { class: 'empty warn' }, `Could not load ${what}. Refresh the page to try again.`);

  async function api(path) {
    const res = await fetch(`/api/${path}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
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
      ['Scammers listed', num(s.scammers)], ['Private stores active', num(s.activeStores)], ['Mediator deals', num(s.mediatorDeals)]
    ];
    const supply = h('li', {}, h('span', { class: 'label' }, 'GDN in circulation'), h('span', { class: 'val' }, coin(), num(s.gdnSupply)));

    const apps = h('ul', { class: 'ledger' },
      h('li', {}, h('span', { class: 'label' }, 'Seller applications'), h('span', { class: `tag ${o.applications.seller ? 'on' : 'off'}`, style: { marginLeft: 'auto' } }, o.applications.seller ? 'Open' : 'Closed')),
      h('li', {}, h('span', { class: 'label' }, 'Staff applications'), h('span', { class: `tag ${o.applications.staff ? 'on' : 'off'}`, style: { marginLeft: 'auto' } }, o.applications.staff ? 'Open' : 'Closed')));

    root.append(
      h('h1', { class: 'hero' }, 'Check before you pay.'),
      h('p', { class: 'lede' }, `${o.name} keeps a public list of scammers. Look up any Discord ID before you send credits.`),
      form, result,
      h('h2', {}, 'The server in numbers'),
      h('ul', { class: 'ledger' }, rows.map(([l, v]) => h('li', {}, h('span', { class: 'label' }, l), h('span', { class: 'val' }, v))), supply),
      h('h2', {}, 'Applications'), apps,
      o.generatedAt ? h('p', { class: 'meta', style: { marginTop: '28px' } }, `Server data refreshed ${ago(o.generatedAt)}.`) : null,
      h('p', { style: { marginTop: '32px' } }, h('a', { class: 'btn', href: '#/rewards' }, 'Claim free GDN'), ' ', o.inviteUrl ? h('a', { class: 'btn ghost', href: o.inviteUrl }, 'Join the Discord server') : null)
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

  async function me(root) {
    root.append(h('h1', { class: 'page' }, 'My wallet'));
    if (!session.user) {
      root.append(h('p', { class: 'sub' }, 'Log in with Discord to see your GDN balance, seller level, invites and private stores. The site only reads your name and avatar.'),
        session.loginEnabled ? h('a', { class: 'btn', href: '/auth/login' }, 'Log in with Discord') : h('p', { class: 'warn' }, 'Login is not set up yet. The server owner needs to add CLIENT_SECRET to the bot settings.'));
      return;
    }
    const body = h('div', {}, loading());
    root.append(body);
    let d;
    try { d = await api('me'); } catch { body.replaceChildren(failed('your wallet')); return; }

    const badges = h('p', {}, ...['seller', 'staff', 'mediator'].filter((r) => d.roles[r]).map((r) => h('span', { class: 'tag on', style: { marginRight: '8px' } }, r[0].toUpperCase() + r.slice(1))));
    const parts = [
      d.inServer ? badges : h('p', { class: 'warn' }, 'You are not in the server yet, so some details are empty.'),
      h('div', { class: 'wallet-hero' }, coin('lg'), h('div', {}, h('div', { class: 'big' }, num(d.coins.balance)), h('div', { class: 'meta' }, d.coins.rank ? `Rank ${d.coins.rank} of ${d.coins.holders} holders` : 'Not ranked yet. Earn GDN to appear on the board.')))
    ];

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

    if (session.actionsEnabled) {
      parts.push(h('h2', {}, 'Send GDN'), transferForm(d));
      if (d.site) parts.push(h('p', { class: 'meta', style: { marginTop: '14px' } }, `Earned from site rewards: ${num(d.site.earned)} GDN. `, h('a', { href: '#/rewards' }, 'Claim more')));
    }
    parts.push(h('h2', {}, 'Private stores'));
    parts.push(d.stores.length ? h('div', {}, d.stores.map((s) => {
      const days = Math.ceil((s.expiresAt - Date.now()) / 86400000);
      return h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'name' }, s.name), h('div', { class: 'meta' }, s.plan === 'month' ? '1 month plan' : '1 week plan')),
        h('div', { class: `end ${days <= 0 ? 'warn' : ''}` }, days > 0 ? `${days} ${days === 1 ? 'day' : 'days'} left` : 'Expired'));
    })) : h('p', { class: 'empty' }, 'You have no private store. Open a ticket in Discord to get one.'));
    body.replaceChildren(...parts);
  }


  // ---------- actions (talk to the bot through the site's API) ----------
  const cleanups = [];
  const later = (fn) => cleanups.push(fn);
  const reduceMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  async function postAct(action, extra = {}) {
    const res = await fetch('/api/act', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-GDN': '1' },
      body: JSON.stringify({ action, ...extra })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Something went wrong. Try again.');
    return body;
  }
  const loadMe = (fresh) => api(`me${fresh ? '?fresh=1' : ''}`);

  // The bot applies the action and saves the answer in my record. Wait until it shows up.
  async function waitFor(id, ms = 45000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const m = await loadMe(true);
        if (m.site?.last?.id === id) return m;
      } catch { /* keep trying */ }
    }
    return null;
  }
  async function runAction(action, extra) {
    const { id } = await postAct(action, extra);
    return waitFor(id);
  }

  function inTime(ts) {
    const m = Math.max(1, Math.ceil((ts - Date.now()) / 60000));
    if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
    const hrs = Math.ceil(m / 60);
    return hrs < 48 ? `${hrs} hour${hrs === 1 ? '' : 's'}` : `${Math.ceil(hrs / 24)} days`;
  }

  function loginPrompt(text) {
    return h('div', {},
      h('p', { class: 'sub' }, text),
      session.loginEnabled ? h('a', { class: 'btn', href: '/auth/login' }, 'Log in with Discord') : h('p', { class: 'warn' }, 'Login is not set up yet.'));
  }

  // ---------- free GDN page ----------
  async function rewards(root) {
    root.append(h('h1', { class: 'page' }, 'Free GDN'),
      h('p', { class: 'sub' }, 'Claim your daily and weekly reward, watch sponsors and keep your streak going. The bot checks every claim.'));
    if (!session.user) { root.append(loginPrompt('Log in with Discord to claim free GDN.')); return; }
    const body = h('div', {}, loading());
    root.append(body);

    let cfg, me0;
    try { [cfg, me0] = await Promise.all([api('rewards'), loadMe(true)]); } catch { body.replaceChildren(failed('rewards')); return; }
    if (!cfg || !session.actionsEnabled) { body.replaceChildren(h('p', { class: 'empty' }, 'Rewards are not switched on yet. Come back soon.')); return; }

    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const setStatus = (text, ok = true) => { status.textContent = text; status.className = `status ${ok ? 'ok' : 'bad'}`; };
    let busy = false;
    let active = null; // running sponsor task

    const claim = async (action, extra) => {
      if (busy) return;
      busy = true;
      setStatus('Sent. The bot is checking your claim...');
      try {
        const m = await runAction(action, extra);
        if (!m) setStatus('The bot is slower than usual. Refresh this page in a minute to see your balance.', false);
        else { const l = m.site.last; setStatus(l.msg, l.ok); me0 = m; }
      } catch (e) { setStatus(e.message, false); }
      busy = false; active = null; render();
    };

    const render = () => {
      const site = me0.site || {};
      const d = site.daily || {};
      const w = site.weekly || {};
      const sp = site.sponsor || {};
      const bal = h('p', { class: 'meta' }, coin(), ` Balance: ${num(me0.coins.balance)} GDN`);

      const streak = Math.min(7, d.streak || 0);
      const pips = h('div', { class: 'pips', role: 'img', 'aria-label': `Streak ${d.streak || 0} days` }, Array.from({ length: 7 }, (_, i) => h('span', { class: `pip ${i < streak ? 'on' : ''}` })));
      const card = (title, amount, note, extra, available, label, onClick) => h('section', { class: 'card' },
        h('h2', {}, title), h('p', { class: 'amount' }, coin(), `+${num(amount)}`), extra, h('p', { class: 'meta' }, note),
        h('button', { type: 'button', disabled: !available || busy, onclick: onClick }, label));

      const dailyCard = card('Daily reward', d.nextAmount || cfg.daily.base,
        d.available ? `Ready. Streak bonus +${cfg.daily.streakBonus} per day, up to +${cfg.daily.maxBonus}.` : `Come back in ${inTime(d.nextAt)}.`,
        pips, d.available, d.available ? 'Claim daily' : 'Claimed', () => claim('daily'));
      const weeklyCard = card('Weekly reward', w.amount || cfg.weekly.amount,
        w.available ? 'Ready. Once every 7 days.' : `Come back in ${inTime(w.nextAt)}.`,
        null, w.available, w.available ? 'Claim weekly' : 'Claimed', () => claim('weekly'));

      const sponsorRows = (cfg.sponsors || []).length ? cfg.sponsors.map((spn) => {
        const isActive = active && active.sid === spn.id;
        const btn = h('button', { type: 'button', disabled: busy || sp.left <= 0 || Boolean(active && !isActive) });
        btn.textContent = isActive ? (active.ready ? `Claim +${sp.amount} GDN` : `Wait ${active.left}s`) : 'Start task';
        if (isActive && !active.ready) btn.disabled = true;
        btn.addEventListener('click', async () => {
          if (isActive && active.ready) { claim('sponsor', { token: active.token }); return; }
          try {
            const r = await postAct('sponsor_start', { sid: spn.id });
            active = { sid: spn.id, token: r.token, left: r.minSeconds, ready: false };
            const timer = setInterval(() => {
              active.left -= 1;
              if (active.left <= 0) { active.ready = true; clearInterval(timer); }
              render();
            }, 1000);
            later(() => clearInterval(timer));
            render();
          } catch (e) { setStatus(e.message, false); }
        });
        return h('div', { class: 'row' },
          spn.image ? h('img', { class: 'avatar', src: spn.image, alt: '', width: 42, height: 42, loading: 'lazy' }) : null,
          h('div', { class: 'grow' }, h('div', { class: 'name' }, spn.name), h('div', { class: 'meta' }, spn.text),
            spn.url ? h('div', { class: 'meta' }, h('a', { href: spn.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open sponsor page')) : null),
          btn);
      }) : [h('p', { class: 'empty' }, 'No sponsors right now. Check back later.')];

      const sponsorCard = h('section', { class: 'card wide' },
        h('h2', {}, 'Sponsor tasks'),
        h('p', { class: 'meta' }, `Look at a sponsor for ${cfg.sponsor.minSeconds} seconds, then claim +${cfg.sponsor.amount} GDN. ${sp.left} of ${sp.perDay} left today.`),
        h('div', {}, sponsorRows));

      body.replaceChildren(bal, status, h('div', { class: 'cards' }, dailyCard, weeklyCard), sponsorCard,
        h('p', { class: 'meta', style: { marginTop: '18px' } },
          `You need a Discord account older than ${cfg.minAccountDays} days and at least ${cfg.minJoinHours} hours in the server. `,
          h('a', { href: '#/spin' }, 'Spend your GDN on the wheel')));
    };
    render();
  }

  // ---------- wheel ----------
  function drawWheel(ctx, size, wheel, angle, hi) {
    const c = size / 2;
    const R = size / 2 - 24;
    const n = wheel.length;
    const seg = (Math.PI * 2) / n;
    ctx.clearRect(0, 0, size, size);

    ctx.beginPath(); ctx.arc(c, c, R + 18, 0, Math.PI * 2); ctx.fillStyle = '#c4922f'; ctx.fill();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(c + Math.cos(a) * (R + 9), c + Math.sin(a) * (R + 9), 3.2, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 ? '#fff7cc' : '#7a5a17'; ctx.fill();
    }

    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    wheel.forEach((s, i) => {
      const a0 = i * seg - Math.PI / 2;
      const a1 = (i + 1) * seg - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, a0, a1); ctx.closePath();
      ctx.fillStyle = s.fill; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#081c17'; ctx.stroke();
      ctx.save();
      ctx.rotate((i + 0.5) * seg - Math.PI / 2);
      ctx.fillStyle = s.text; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.round(s.label.length > 5 ? size * 0.039 : size * 0.052)}px system-ui, sans-serif`;
      ctx.fillText(s.label, R - 14, 1);
      ctx.restore();
    });
    if (hi != null) {
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, hi * seg - Math.PI / 2, (hi + 1) * seg - Math.PI / 2); ctx.closePath();
      ctx.lineWidth = 6; ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath(); ctx.arc(c, c, 34, 0, Math.PI * 2); ctx.fillStyle = '#facc15'; ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#78350f'; ctx.stroke();
    ctx.fillStyle = '#451a03'; ctx.font = `bold ${Math.round(size * 0.042)}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('GDN', c, c + 1);

    ctx.beginPath(); ctx.moveTo(c - 16, 4); ctx.lineTo(c + 16, 4); ctx.lineTo(c, 44); ctx.closePath();
    ctx.fillStyle = '#f8fafc'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#b8862f'; ctx.stroke();
  }

  async function spin(root) {
    root.append(h('h1', { class: 'page' }, 'Spin the wheel'),
      h('p', { class: 'sub' }, 'Pay GDN, spin, and win GDN, credits, ads and roles. Prizes that need staff come with a Claim ID.'));
    if (!session.user) { root.append(loginPrompt('Log in with Discord to spin.')); }
    const body = h('div', {}, loading());
    root.append(body);

    let info, me0 = null;
    try {
      info = await api('spin');
      if (session.user) me0 = await loadMe(true);
    } catch { body.replaceChildren(failed('the wheel')); return; }
    if (!info || !session.actionsEnabled) { body.replaceChildren(h('p', { class: 'empty' }, 'The wheel is not switched on yet. Come back soon.')); return; }

    const SIZE = 420;
    const canvas = h('canvas', { width: SIZE, height: SIZE, class: 'wheel', role: 'img', 'aria-label': 'Prize wheel' });
    const ctx = canvas.getContext('2d');
    const anim = { angle: 0, mode: 'idle', hi: null, last: 0, land: null, raf: 0, onDone: null };
    const draw = () => { if (ctx) drawWheel(ctx, SIZE, info.wheel, anim.angle, anim.hi); };
    const tick = (now) => {
      const dt = Math.min(0.05, (now - anim.last) / 1000 || 0.016);
      anim.last = now;
      if (anim.mode === 'waiting') anim.angle += 7 * dt;
      else if (anim.mode === 'landing') {
        const k = Math.min(1, (now - anim.land.t0) / anim.land.dur);
        anim.angle = anim.land.from + (anim.land.to - anim.land.from) * (1 - Math.pow(1 - k, 3));
        if (k >= 1) { anim.mode = 'done'; anim.hi = anim.land.index; }
      }
      draw();
      if (anim.mode === 'waiting' || anim.mode === 'landing') anim.raf = requestAnimationFrame(tick);
      else if (anim.onDone) { const f = anim.onDone; anim.onDone = null; f(); }
    };
    const begin = () => { anim.mode = 'waiting'; anim.hi = null; anim.last = performance.now(); cancelAnimationFrame(anim.raf); anim.raf = requestAnimationFrame(tick); };
    const land = (index, onDone) => {
      const seg = (Math.PI * 2) / info.wheel.length;
      const centre = (index + 0.5) * seg + (Math.random() - 0.5) * seg * 0.5;
      const base = -centre;
      const turns = Math.ceil((anim.angle + Math.PI * 6 - base) / (Math.PI * 2));
      const to = base + turns * Math.PI * 2;
      anim.onDone = onDone;
      if (reduceMotion()) { anim.angle = to; anim.hi = index; anim.mode = 'done'; draw(); anim.onDone = null; onDone(); return; }
      anim.land = { from: anim.angle, to, t0: performance.now(), dur: 3400, index };
      anim.mode = 'landing';
    };
    later(() => { cancelAnimationFrame(anim.raf); anim.mode = 'idle'; anim.onDone = null; });

    const result = h('div', { 'aria-live': 'polite' });
    const balanceEl = h('p', { class: 'meta' });
    const optionBox = h('div', { class: 'tabs' });
    let busy = false;

    const refreshBalance = () => {
      if (!me0) return;
      balanceEl.replaceChildren(coin(), ` Balance: ${num(me0.coins.balance)} GDN`);
      optionBox.replaceChildren(...info.options.map((o) => h('button', {
        type: 'button', disabled: busy || me0.coins.balance < o.cost,
        onclick: () => play(o)
      }, `${o.count} spin${o.count > 1 ? 's' : ''} · ${num(o.cost)} GDN`)));
    };

    const showResult = (last, m) => {
      const sp = last.spin;
      const lines = [h('h2', { style: { marginTop: '0' } }, last.ok ? 'Your result' : 'Spin not done')];
      if (!last.ok) lines.push(h('p', { class: 'warn' }, last.msg));
      else {
        lines.push(h('ul', { class: 'ledger' }, sp.prizes.map((p) => h('li', {}, h('span', { class: 'label' }, p.name), h('span', { class: 'val' }, p.n > 1 ? `×${p.n}` : '')))));
        if (sp.freeSpins) lines.push(h('p', { class: 'meta' }, `${sp.freeSpins} free extra spin${sp.freeSpins > 1 ? 's' : ''} came from Again.`));
        if (sp.gdnWon) lines.push(h('p', {}, coin(), ` +${num(sp.gdnWon)} GDN added to your wallet.`));
        if (sp.claimId) lines.push(h('p', { class: 'status ok' }, `Claim ID #${sp.claimId}. Open a ticket in Discord and show this ID to get your prize.`));
        if (sp.autoGranted?.length) lines.push(h('p', { class: 'meta' }, `${sp.autoGranted.join(', ')} added automatically.`));
      }
      result.replaceChildren(h('div', { class: 'card wide' }, ...lines));
    };

    async function play(option) {
      if (busy || !me0) return;
      busy = true; refreshBalance(); result.replaceChildren();
      begin();
      let m = null;
      try { m = await runAction('spin', { count: option.count }); } catch (e) { m = { error: e.message }; }
      if (!m || m.error) {
        anim.mode = 'idle'; draw(); busy = false; refreshBalance();
        result.replaceChildren(h('p', { class: 'warn' }, m?.error || 'The bot is slower than usual. Refresh in a minute to see your result.'));
        return;
      }
      me0 = m;
      const last = m.site.last;
      if (!last.ok) { anim.mode = 'idle'; draw(); busy = false; refreshBalance(); showResult(last, m); return; }
      const indexes = info.wheel.map((s, i) => (s.key === last.spin.bestKey ? i : -1)).filter((i) => i >= 0);
      land(indexes[Math.floor(Math.random() * indexes.length)] ?? 0, () => { busy = false; refreshBalance(); showResult(last, m); });
    }

    const prizeList = h('ul', { class: 'ledger' }, info.prizes.map((p) => h('li', {}, h('span', { class: 'label' }, p.name),
      p.key === 'again' ? h('span', { class: 'tag', style: { marginLeft: 'auto' } }, 'free spin') : null)));
    const winners = info.winners.length ? info.winners.map((w) => h('div', { class: 'row' }, w.avatar ? avatar(w.avatar, w.name) : null,
      h('div', { class: 'grow' }, h('div', { class: 'name' }, w.name), h('div', { class: 'meta' }, w.text)), h('div', { class: 'end' }, h('small', {}, date(w.at)))))
      : [h('p', { class: 'empty' }, 'No winners yet. Be the first.')];

    body.replaceChildren(
      h('div', { class: 'wheelbox' },
        h('div', { class: 'wheelcol' }, canvas),
        h('div', { class: 'wheelside' }, me0 ? balanceEl : null, me0 ? optionBox : null,
          me0 ? null : loginPrompt('Log in with Discord to spin.'), result)),
      h('div', { class: 'cols', style: { marginTop: '32px' } },
        h('section', {}, h('h2', {}, 'Prizes'), prizeList),
        h('section', {}, h('h2', {}, 'Recent winners'), winners)));
    draw();
    refreshBalance();
  }

  // ---------- tools ----------
  async function tools(root) {
    root.append(h('h1', { class: 'page' }, 'Tax calculator'),
      h('p', { class: 'sub' }, 'ProBot takes a 5% tax on credit transfers. Enter what the receiver must get and see what you have to send.'));
    const out = h('div', { 'aria-live': 'polite' });
    const input = h('input', { class: 'search', type: 'text', inputMode: 'decimal', placeholder: 'Amount, for example 10m, 2.5m, 500k', 'aria-label': 'Amount', autocomplete: 'off' });
    const calc = () => {
      const m = input.value.trim().toLowerCase().replace(/[,_\s]/g, '').match(/^(\d+(?:\.\d+)?)([kmbt])?$/);
      if (!m) { out.replaceChildren(input.value ? h('p', { class: 'warn' }, 'Write a number like 10m or 500k.') : ''); return; }
      const n = Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]] || 1));
      if (!(n >= 1) || n > 1e15) { out.replaceChildren(h('p', { class: 'warn' }, 'That amount is out of range.')); return; }
      const send = Math.floor((n * 20) / 19) + 1;
      out.replaceChildren(h('ul', { class: 'ledger' },
        h('li', {}, h('span', { class: 'label' }, 'Receiver gets'), h('span', { class: 'val' }, num(n))),
        h('li', {}, h('span', { class: 'label' }, 'You send'), h('span', { class: 'val' }, num(send))),
        h('li', {}, h('span', { class: 'label' }, 'Tax'), h('span', { class: 'val' }, num(send - n)))));
    };
    input.addEventListener('input', calc);
    root.append(input, out);
  }

  // ---------- welcome pop-up ----------
  function openDialog(children) {
    const dlg = h('dialog', { class: 'welcome', 'aria-label': 'Welcome' }, ...children);
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    return dlg;
  }
  async function welcome() {
    try { if (sessionStorage.getItem('gdn_welcome')) return; sessionStorage.setItem('gdn_welcome', '1'); } catch { /* storage can be blocked */ }
    if (!session.user) {
      if (!session.loginEnabled || !session.actionsEnabled) return;
      const dlg = openDialog([h('h2', {}, 'Free GDN every day'), h('p', { class: 'sub' }, 'Log in with Discord to claim your daily and weekly reward, watch sponsors and spin the wheel.'),
        h('p', {}, h('a', { class: 'btn', href: '/auth/login' }, 'Log in with Discord'), ' ', h('button', { type: 'button', class: 'ghostbtn', onclick: () => dlg.close() }, 'Later'))]);
      return;
    }
    if (!session.actionsEnabled) return;
    let me;
    try { me = await loadMe(false); } catch { return; }
    const d = me.site?.daily;
    const w = me.site?.weekly;
    if (!d?.available && !w?.available) return;
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const dlg = openDialog([h('h2', {}, 'Your rewards are ready'), h('p', { class: 'sub' }, 'Claim them now. It takes a few seconds.'), status]);
    const rows = [];
    const add = (label, amount, action) => {
      const btn = h('button', { type: 'button' }, `${label} +${num(amount)} GDN`);
      btn.addEventListener('click', async () => {
        btn.disabled = true; status.textContent = 'Sent. The bot is checking your claim...'; status.className = 'status ok';
        try {
          const m = await runAction(action);
          const l = m?.site?.last;
          status.textContent = l ? l.msg : 'The bot is slower than usual. Check My wallet in a minute.';
          status.className = `status ${l?.ok ? 'ok' : 'bad'}`;
        } catch (e) { status.textContent = e.message; status.className = 'status bad'; btn.disabled = false; }
      });
      rows.push(h('p', {}, btn));
    };
    if (d?.available) add('Claim daily', d.nextAmount, 'daily');
    if (w?.available) add('Claim weekly', w.amount, 'weekly');
    dlg.append(...rows, h('p', {}, h('a', { href: '#/rewards', onclick: () => dlg.close() }, 'More ways to earn GDN'), ' ', h('button', { type: 'button', class: 'ghostbtn', onclick: () => dlg.close() }, 'Close')));
  }

  // ---------- wallet: send GDN ----------
  function transferForm(d) {
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const to = h('input', { class: 'search', type: 'text', inputMode: 'numeric', placeholder: 'Receiver Discord ID', 'aria-label': 'Receiver Discord ID', autocomplete: 'off' });
    const amount = h('input', { class: 'search', type: 'text', inputMode: 'numeric', placeholder: 'Amount in GDN', 'aria-label': 'Amount', autocomplete: 'off' });
    const btn = h('button', { type: 'button' }, 'Send GDN');
    const say = (text, ok) => { status.textContent = text; status.className = `status ${ok ? 'ok' : 'bad'}`; };
    const send = async (id, n) => {
      btn.disabled = true; say('Sent. The bot is checking your transfer...', true);
      try {
        const m = await runAction('transfer', { to: id, amount: n });
        const l = m?.site?.last;
        say(l ? l.msg : 'The bot is slower than usual. Check your balance before sending again.', l?.ok);
        if (l?.ok) { amount.value = ''; to.value = ''; }
      } catch (e) { say(e.message, false); }
      btn.disabled = false;
    };
    btn.addEventListener('click', async () => {
      const id = to.value.trim();
      const n = Math.floor(Number(amount.value.replace(/[,\s]/g, '')));
      if (!/^\d{15,25}$/.test(id) || !(n >= 1)) { say('Check the receiver ID and the amount.', false); return; }
      if (n > d.coins.balance) { say('You do not have enough GDN.', false); return; }
      btn.disabled = true; say('Looking for this member...', true);
      let who;
      try {
        const res = await fetch(`/api/user?id=${id}`, { credentials: 'same-origin' });
        who = await res.json();
        if (!res.ok) throw new Error(who.error);
      } catch (e) { say(e.message || 'Could not check this ID. Try again.', false); btn.disabled = false; return; }
      say('', true);
      const dlg = openDialog([
        h('h2', {}, 'Send GDN to this member?'),
        h('img', { class: 'receiver-avatar', src: who.avatar, alt: '' }),
        h('p', { class: 'receiver-name' }, who.name),
        h('p', { class: 'meta' }, `@${who.username}, ID ${who.id}`),
        h('p', { class: 'receiver-amount' }, coin('lg'), num(n)),
        h('div', { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'ghostbtn', onclick: () => dlg.close() }, 'Cancel'),
          h('button', { type: 'button', onclick: () => { dlg.close('yes'); } }, `Send ${num(n)} GDN`))
      ]);
      dlg.setAttribute('aria-label', 'Confirm transfer');
      dlg.addEventListener('close', () => { if (dlg.returnValue === 'yes') send(who.id, n); else btn.disabled = false; });
      later(() => { if (dlg.open) dlg.close(); });
    });
    return h('div', {}, h('p', { class: 'meta' }, 'Right-click a member in Discord and choose Copy User ID. They must be in the server.'),
      h('div', { class: 'formrow' }, to, amount, btn), status);
  }

  // ---------- server chat ----------
  function markdown(text) {
    return String(text).split('\n').map((line) => {
      const head = /^#{1,3} /.test(line);
      const p = h('p', { class: head ? 'md-head' : null });
      line.replace(/^#{1,3} |^-# /, '').replace(/^[-*] /, '• ').split(/(\*\*[^*]+\*\*|<a?:\w+:\d+>)/).forEach((part) => {
        const e = part.match(/^<(a?):(\w+):(\d+)>$/);
        if (e) p.append(h('img', { class: 'coin', src: `https://cdn.discordapp.com/emojis/${e[3]}.${e[1] ? 'gif' : 'png'}?size=48`, alt: `:${e[2]}:` }));
        else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) p.append(h('strong', {}, part.slice(2, -2)));
        else p.append(part);
      });
      return p;
    });
  }
  // Panel clicks go to the bot, which runs them like a click in Discord.
  async function runPanel(ctx, k, cid, extra) {
    const wait = openDialog([h('p', { role: 'status' }, 'The bot is working...')]);
    const call = async (query, options) => {
      const res = await fetch(`/api/ui${query}`, { credentials: 'same-origin', ...options });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) throw new Error(data.error || 'Could not reach the bot.');
      return data;
    };
    try {
      const { id } = await call('', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GDN': '1' }, body: JSON.stringify({ c: ctx.channel, m: ctx.message, k, cid, ...extra }) });
      let data = { pending: true };
      for (let n = 0; n < 30 && data.pending; n++) { await new Promise((r) => setTimeout(r, 1200)); data = await call(`?id=${id}`); }
      if (data.pending) throw new Error('No answer yet. Check the channel before trying again.');
      wait.close();
      ctx.done();
      if (data.modal) showForm(ctx, data.modal);
      else if (data.replies.length) showReplies(ctx, data.replies);
    } catch (e) {
      wait.replaceChildren(h('p', { class: 'status bad' }, e.message), h('button', { type: 'button', onclick: () => wait.close() }, 'Close'));
    }
  }
  function showForm(ctx, modal) {
    const inputs = modal.fields.map((f) => ({ f, el: h(f.long ? 'textarea' : 'input', { class: 'search', placeholder: f.placeholder, maxLength: f.max, value: f.value, 'aria-label': f.label }) }));
    const status = h('p', { class: 'status bad', role: 'status' });
    const submit = () => {
      if (inputs.some(({ f, el }) => f.required && !el.value.trim())) { status.textContent = 'Fill in every required field.'; return; }
      dlg.close();
      runPanel(ctx, 'modal', modal.id, { fields: Object.fromEntries(inputs.map(({ f, el }) => [f.id, el.value])) });
    };
    const dlg = openDialog([h('h2', {}, modal.title), ...inputs.map(({ f, el }) => h('label', { class: 'field' }, f.label, el)), status,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'ghostbtn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'button', onclick: submit }, 'Submit'))]);
    dlg.setAttribute('aria-label', modal.title);
  }
  function showReplies(ctx, replies) {
    const dlg = openDialog([
      ...replies.map((r) => h('div', {}, markdown(r.text), panel(r, { ...ctx, message: r.id, close: () => dlg.close() }))),
      h('button', { type: 'button', class: 'ghostbtn', onclick: () => dlg.close() }, 'Close')
    ]);
    dlg.setAttribute('aria-label', 'Bot reply');
  }
  function panel(m, ctx) {
    if (!m.panel.length) return null;
    const act = (k, cid, extra) => { ctx.close?.(); runPanel({ ...ctx, close: null }, k, cid, extra); };
    return h('div', { class: 'panel' }, m.panel.map((b) => {
      if (b.t === 'sep') return h('hr', {});
      if (b.t === 'text') return h('div', {}, markdown(b.text));
      if (b.t === 'image') return h('img', { class: 'panel-image', src: b.url, alt: '' });
      if (b.t === 'select') {
        const select = h('select', { class: 'search', disabled: b.disabled, 'aria-label': b.placeholder },
          h('option', { value: '' }, b.placeholder), b.options.map((o) => h('option', { value: o.value }, o.label)));
        select.addEventListener('change', () => { const v = select.value; select.value = ''; if (v) act('select', b.id, { values: [v] }); });
        return select;
      }
      if (b.url) return h('a', { class: 'btn ghost', href: b.url, target: '_blank', rel: 'noopener' }, b.label);
      return h('button', { type: 'button', disabled: b.disabled, onclick: () => act('button', b.id) }, b.label);
    }));
  }

  async function server(root) {
    root.append(h('h1', { class: 'page' }, 'Server'));
    if (!session.user) { root.append(h('p', { class: 'sub' }, 'Log in with Discord to see your channels.'), h('a', { class: 'btn', href: '/auth/login' }, 'Log in')); return; }
    const call = async (query, options) => {
      const res = await fetch(`/api/chat${query}`, { credentials: 'same-origin', ...options });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not reach the server.');
      return data;
    };
    const side = h('nav', { class: 'channels', 'aria-label': 'Channels' }, loading());
    const title = h('h2', {}, 'Pick a channel');
    const log = h('div', { class: 'messages' });
    const status = h('p', { class: 'status', role: 'status' });
    const input = h('input', { class: 'search', maxLength: 1500, placeholder: 'Write a message', 'aria-label': 'Message', disabled: true });
    const btn = h('button', { type: 'button', disabled: true }, 'Send');
    const expand = h('button', { type: 'button', class: 'ghostbtn', 'aria-pressed': 'false' }, 'Full screen');
    const chat = h('div', { class: 'chat' }, side, h('section', { class: 'chatmain' }, h('div', { class: 'chathead' }, title, expand), log, h('div', { class: 'formrow' }, input, btn), status));
    const setFull = (on) => {
      chat.classList.toggle('full', on);
      document.body.classList.toggle('chat-open', on);
      expand.textContent = on ? 'Exit full screen' : 'Full screen';
      expand.setAttribute('aria-pressed', String(on));
    };
    expand.addEventListener('click', () => setFull(!chat.classList.contains('full')));
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setFull(false); };
    document.addEventListener('keydown', onKey);
    later(() => { document.removeEventListener('keydown', onKey); document.body.classList.remove('chat-open'); });
    root.append(chat);
    let current = null; let timer = null; let alive = true; let seen = '';
    later(() => { alive = false; clearTimeout(timer); });

    const refresh = async () => {
      clearTimeout(timer);
      const id = current;
      try {
        if (!document.hidden) {
          const d = await call(`?channel=${id}`);
          if (!alive || id !== current) return;
          input.disabled = btn.disabled = !d.canSend;
          input.placeholder = d.canSend ? 'Write a message' : 'You can only read this channel';
          const key = JSON.stringify(d.messages.map((m) => [m.id, m.text, m.panel]));
          if (key !== seen) {
            const bottom = !seen || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
            seen = key;
            log.replaceChildren(...(d.messages.length ? d.messages.map((m) => h('div', { class: 'msg' }, avatar(m.avatar),
              h('div', { class: 'grow' }, h('strong', {}, m.name), h('small', {}, ago(Date.parse(m.time))), markdown(m.text), panel(m, { channel: id, message: m.id, done: () => { refresh(); loadChannels(); } }),
                m.files.map((f) => h('a', { href: f.url, target: '_blank', rel: 'noopener' }, f.name))))) : [h('p', { class: 'empty' }, 'No messages yet.')]));
            if (bottom) log.scrollTop = log.scrollHeight;
          }
          status.textContent = '';
        }
      } catch (e) { status.textContent = e.message; status.className = 'status bad'; }
      if (alive && id === current) timer = setTimeout(refresh, 5000);
    };
    const submit = async () => {
      const content = input.value.trim();
      if (!content || btn.disabled) return;
      btn.disabled = true;
      try {
        await call('', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GDN': '1' }, body: JSON.stringify({ channel: current, content }) });
        input.value = '';
        refresh();
      } catch (e) { status.textContent = e.message; status.className = 'status bad'; }
      btn.disabled = false;
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) submit(); });

    async function loadChannels() {
    try {
      const { channels } = await call('');
      let category = null;
      side.replaceChildren();
      for (const c of channels) {
        if (c.category !== category) { category = c.category; if (category) side.append(h('h3', {}, category)); }
        const item = h('button', { type: 'button', onclick: () => {
          current = c.id; seen = '';
          side.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === item)));
          title.textContent = `# ${c.name}`; input.disabled = btn.disabled = true;
          log.replaceChildren(loading()); refresh();
        } }, `# ${c.name}`);
        side.append(item);
      }
      side.querySelectorAll('button').forEach((b, n) => b.setAttribute('aria-pressed', String(channels[n].id === current)));
    } catch (e) { side.replaceChildren(h('p', { class: 'empty warn' }, e.message)); }
    }
    await loadChannels();
  }

  // ---------- shell ----------
  const PAGES = [
    ['/', 'Home', home], ['/server', 'Server', server], ['/rewards', 'Free GDN', rewards], ['/spin', 'Spin', spin], ['/leaderboards', 'Leaderboards', leaderboards],
    ['/scammers', 'Scammer list', scammers], ['/team', 'Team', team], ['/store', 'Store prices', store], ['/tools', 'Tax calculator', tools],
    ['/rules', 'Rules', rules], ['/activity', 'Activity', activity], ['/me', 'My wallet', me]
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
    while (cleanups.length) { try { cleanups.pop()(); } catch { /* ignore */ } }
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
    welcome();
  }
  init();
})();
