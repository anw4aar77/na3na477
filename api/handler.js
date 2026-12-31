// Vercel serverless function. Serves the same /api and /auth routes the bot used to serve,
// but reads the data from the private GitHub repo that the bot pushes to.
const crypto = require('crypto');

const GH_API = process.env.GITHUB_API || 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN || '';
const REPO = process.env.DATA_REPO || '';
const FILE = process.env.DATA_PATH || 'snapshot.json';
const CLIENT_ID = process.env.CLIENT_ID || '';
const CLIENT_SECRET = process.env.CLIENT_SECRET || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const LOGIN_ENABLED = Boolean(CLIENT_ID && CLIENT_SECRET && SESSION_SECRET);
const WEBHOOK_URL = process.env.SITE_WEBHOOK_URL || '';   // private channel webhook, read by the bot
const SITE_SECRET = process.env.SITE_SECRET || '';        // same value as SITE_SECRET in the bot
const ACTIONS_ENABLED = Boolean(WEBHOOK_URL && SITE_SECRET && LOGIN_ENABLED);

// ---------- snapshot (cached 60s per warm instance) ----------
let cache = { t: 0, data: null };
async function getSnapshot(fresh) {
    if (!fresh && cache.data && Date.now() - cache.t < 60 * 1000) return cache.data;
    const res = await fetch(`${GH_API}/repos/${REPO}/contents/${FILE}`, {
        headers: {
            Authorization: `Bearer ${TOKEN}`,
            Accept: 'application/vnd.github.raw+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'golden-store-site'
        }
    });
    if (!res.ok) {
        if (cache.data) return cache.data; // serve the last good copy if GitHub hiccups
        throw new Error(`GitHub ${res.status}`);
    }
    cache = { t: Date.now(), data: await res.json() };
    return cache.data;
}

// ---------- helpers ----------
function send(res, status, body, cacheControl) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', cacheControl || 'no-store');
    res.end(JSON.stringify(body));
}
const PUBLIC_CACHE = 'public, s-maxage=60, stale-while-revalidate=300';

function parseCookies(req) {
    const out = {};
    for (const part of String(req.headers.cookie || '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}
function cookie(name, value, maxAgeSec) {
    return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url')}`;
}
function verify(token) {
    if (!token || !token.includes('.') || !SESSION_SECRET) return null;
    const [body, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
        const data = JSON.parse(Buffer.from(body, 'base64url').toString());
        return data.exp > Date.now() ? data : null;
    } catch { return null; }
}
const getSession = (req) => verify(parseCookies(req).gdn_session);

function siteUrl(req) {
    if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return `https://${host}`;
}

function defaultSite(snap) {
    const r = snap.site?.rewards;
    if (!r) return null;
    return {
        daily: { nextAt: 0, available: true, streak: 0, nextAmount: r.daily.base },
        weekly: { nextAt: 0, available: true, amount: r.weekly.amount },
        sponsor: { left: r.sponsor.perDay, perDay: r.sponsor.perDay, amount: r.sponsor.amount },
        earned: 0, last: null
    };
}

function emptyRecord(snap) {
    const first = (snap.pricing?.inviteRewards || [])[0] || null;
    return {
        site: defaultSite(snap),
        inServer: false,
        roles: { seller: false, staff: false, mediator: false },
        coins: { balance: 0, rank: null, holders: snap.holders || 0 },
        xp: null,
        invites: {
            totalValid: 0, pointsAvailable: 0, pendingClaims: 0, redeemed: 0,
            nextTier: first ? { invites: first.invites, reward: first.reward, remaining: first.invites } : null
        },
        stores: []
    };
}

// ---------- Discord login ----------
async function handleAuth(req, res, action, url) {
    if (!LOGIN_ENABLED) {
        res.statusCode = 503;
        return res.end('Login is not configured (CLIENT_ID, CLIENT_SECRET, SESSION_SECRET).');
    }
    const redirectUri = `${siteUrl(req)}/auth/callback`;

    if (action === 'login') {
        const state = crypto.randomBytes(16).toString('hex');
        res.setHeader('Set-Cookie', cookie('gdn_state', state, 600));
        const q = new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirectUri, scope: 'identify', state, prompt: 'none' });
        res.statusCode = 302;
        res.setHeader('Location', `https://discord.com/oauth2/authorize?${q}`);
        return res.end();
    }

    if (action === 'callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code || !state || state !== parseCookies(req).gdn_state) {
            res.statusCode = 400;
            return res.end('Invalid login state. Try again.');
        }
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri })
        });
        if (!tokenRes.ok) { res.statusCode = 400; return res.end('Discord login failed.'); }
        const { access_token } = await tokenRes.json();
        const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
        if (!meRes.ok) { res.statusCode = 400; return res.end('Discord login failed.'); }
        const me = await meRes.json();
        const avatar = me.avatar
            ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=128`
            : 'https://cdn.discordapp.com/embed/avatars/0.png';
        const maxAge = 7 * 86400;
        res.setHeader('Set-Cookie', [
            cookie('gdn_state', '', 0),
            cookie('gdn_session', sign({ id: me.id, name: me.global_name || me.username, avatar, exp: Date.now() + maxAge * 1000 }), maxAge)
        ]);
        res.statusCode = 302;
        res.setHeader('Location', '/#/me');
        return res.end();
    }

    if (action === 'logout') {
        res.setHeader('Set-Cookie', cookie('gdn_session', '', 0));
        res.statusCode = 302;
        res.setHeader('Location', '/');
        return res.end();
    }

    res.statusCode = 404;
    return res.end('Not found');
}


// ---------- actions (rewards, transfer, spin) ----------
// The site never changes GDN itself. It signs a request and posts it to a private Discord channel;
// the bot reads it, checks everything again and applies it.
const recent = new Map(); // best-effort limiter per user (per warm instance)
function tooFast(userId) {
    const now = Date.now();
    const list = (recent.get(userId) || []).filter((t) => now - t < 60 * 1000);
    list.push(now);
    recent.set(userId, list);
    return list.length > 30;
}

async function readBody(req) {
    if (req.body !== undefined && req.body !== null) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 10000) throw new Error('Body too large'); }
    return raw ? JSON.parse(raw) : {};
}

function sponsorToken(userId, sid, nonce, t0) {
    const body = Buffer.from(JSON.stringify({ u: userId, sid, n: nonce, t0 })).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', SESSION_SECRET).update(`sponsor:${body}`).digest('base64url')}`;
}
function readSponsorToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [body, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`sponsor:${body}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
}

async function postToBot(userId, action, params, id) {
    const payload = { v: 1, id, u: userId, a: action, p: params, t: Date.now() };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', SITE_SECRET).update(body).digest('base64url');
    const res = await fetch(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `GDNSITE1.${body}.${sig}`, username: 'GDN Site', allowed_mentions: { parse: [] } })
    });
    if (!res.ok) throw new Error(`Webhook ${res.status}`);
}

async function handleAct(req, res) {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    if (!ACTIONS_ENABLED) return send(res, 503, { error: 'Rewards are not enabled yet.' });
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Login required' });

    // CSRF: custom header + same-site origin
    if (req.headers['x-gdn'] !== '1') return send(res, 400, { error: 'Bad request' });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== new URL(siteUrl(req)).host) return send(res, 403, { error: 'Bad origin' });
    if (tooFast(session.id)) return send(res, 429, { error: 'Slow down a little.' });

    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: 'Bad JSON' }); }
    const action = String(body.action || '');
    const snap = await getSnapshot(false);
    const site = snap.site || {};

    if (action === 'daily' || action === 'weekly') {
        const id = crypto.randomUUID();
        await postToBot(session.id, action, {}, id);
        return send(res, 200, { ok: true, id });
    }

    if (action === 'sponsor_start') {
        const sponsors = site.sponsors || [];
        const sid = String(body.sid || '');
        if (!sponsors.some((s) => s.id === sid)) return send(res, 400, { error: 'Unknown sponsor' });
        const nonce = crypto.randomUUID();
        const t0 = Date.now();
        return send(res, 200, { ok: true, token: sponsorToken(session.id, sid, nonce, t0), minSeconds: site.rewards?.sponsor?.minSeconds || 15 });
    }

    if (action === 'sponsor') {
        const tk = readSponsorToken(body.token);
        if (!tk || tk.u !== session.id) return send(res, 400, { error: 'Invalid sponsor token' });
        const min = (site.rewards?.sponsor?.minSeconds || 15) * 1000;
        if (Date.now() - tk.t0 < min) return send(res, 400, { error: 'Keep watching until the timer ends.' });
        await postToBot(session.id, 'sponsor', { t0: tk.t0, sid: tk.sid }, tk.n);
        return send(res, 200, { ok: true, id: tk.n });
    }

    if (action === 'transfer') {
        const to = String(body.to || '').match(/\d{15,25}/)?.[0];
        const amount = Math.floor(Number(body.amount));
        if (!to || !(amount >= 1) || amount > 1e12) return send(res, 400, { error: 'Check the receiver ID and the amount.' });
        const id = crypto.randomUUID();
        await postToBot(session.id, 'transfer', { to, amount }, id);
        return send(res, 200, { ok: true, id });
    }

    if (action === 'spin') {
        const count = Number(body.count);
        if (!(site.spin?.options || []).some((o) => o.count === count)) return send(res, 400, { error: 'Invalid spin option' });
        const id = crypto.randomUUID();
        await postToBot(session.id, 'spin', { count }, id);
        return send(res, 200, { ok: true, id });
    }

    return send(res, 400, { error: 'Unknown action' });
}

// ---------- receiver lookup (name + avatar before sending GDN) ----------
async function handleUser(req, res, url) {
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Login required' });
    const botToken = process.env.DISCORD_BOT_TOKEN;
    const guildId = process.env.GUILD_ID;
    if (!botToken || !guildId) return send(res, 503, { error: 'Receiver check is not set up yet.' });
    if (tooFast(session.id)) return send(res, 429, { error: 'Slow down a little.' });
    const id = url.searchParams.get('id') || '';
    if (!/^\d{15,25}$/.test(id)) return send(res, 400, { error: 'That is not a Discord user ID.' });
    if (id === session.id) return send(res, 400, { error: 'You cannot send GDN to yourself.' });
    const r = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${id}`, { headers: { Authorization: `Bot ${botToken}` } });
    if (r.status === 404) return send(res, 404, { error: 'No member with this ID in the server.' });
    if (!r.ok) return send(res, 502, { error: 'Could not check this ID. Try again.' });
    const m = await r.json();
    if (m.user.bot) return send(res, 400, { error: 'You cannot send GDN to a bot.' });
    return send(res, 200, {
        id,
        name: m.nick || m.user.global_name || m.user.username,
        username: m.user.username,
        avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${m.user.avatar}.png?size=128` : 'https://cdn.discordapp.com/embed/avatars/0.png'
    });
}

// ---------- server chat (every request is checked against the member's Discord permissions) ----------
const P = { ADMIN: 1n << 3n, VIEW: 1n << 10n, SEND: 1n << 11n, HISTORY: 1n << 16n };
const chatCache = new Map();
const lastSent = new Map();
const chatHits = new Map();
async function discord(path, ttl, options = {}) {
    const hit = chatCache.get(path);
    if (ttl && hit && Date.now() - hit.t < ttl) return hit.v;
    const r = await fetch(`https://discord.com/api/v10${path}`, { ...options, headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' } });
    if (!r.ok) throw Object.assign(new Error(`Discord ${r.status}`), { status: r.status });
    const v = await r.json();
    if (ttl) chatCache.set(path, { t: Date.now(), v });
    return v;
}
function permsFor(guild, member, channel) {
    const uid = member.user.id;
    if (guild.owner_id === uid) return { view: true, send: true };
    let p = 0n;
    for (const role of guild.roles) if (role.id === guild.id || member.roles.includes(role.id)) p |= BigInt(role.permissions);
    if (p & P.ADMIN) return { view: true, send: true };
    const ow = channel.permission_overwrites || [];
    const apply = (list) => {
        let allow = 0n, deny = 0n;
        for (const o of list) { allow |= BigInt(o.allow); deny |= BigInt(o.deny); }
        p = (p & ~deny) | allow;
    };
    apply(ow.filter((o) => o.id === guild.id));
    apply(ow.filter((o) => o.id !== guild.id && member.roles.includes(o.id)));
    apply(ow.filter((o) => o.id === uid));
    const view = Boolean(p & P.VIEW) && Boolean(p & P.HISTORY);
    const muted = member.pending || Date.parse(member.communication_disabled_until || 0) > Date.now();
    return { view, send: view && Boolean(p & P.SEND) && !muted };
}

async function handleChat(req, res, url) {
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Log in to see the server.' });
    const guildId = process.env.GUILD_ID;
    if (!process.env.DISCORD_BOT_TOKEN || !guildId) return send(res, 503, { error: 'The server chat is not set up yet.' });
    const now = Date.now();
    const hits = (chatHits.get(session.id) || []).filter((t) => now - t < 60000);
    chatHits.set(session.id, [...hits, now]);
    if (hits.length >= 40) return send(res, 429, { error: 'Slow down a little.' });
    try {
        const [guild, channels, member] = await Promise.all([
            discord(`/guilds/${guildId}`, 30000),
            discord(`/guilds/${guildId}/channels`, 30000),
            discord(`/guilds/${guildId}/members/${session.id}`, 15000)
        ]);
        const text = channels.filter((c) => (c.type === 0 || c.type === 5) && !c.nsfw);
        const open = (id) => text.find((c) => c.id === id && permsFor(guild, member, c).view);

        if (req.method === 'POST') {
            const origin = req.headers.origin;
            if (req.headers['x-gdn'] !== '1' || (origin && new URL(origin).host !== new URL(siteUrl(req)).host)) return send(res, 403, { error: 'Bad request' });
            const body = await readBody(req);
            const channel = open(String(body.channel));
            if (!channel || !permsFor(guild, member, channel).send) return send(res, 403, { error: 'You cannot write in this channel.' });
            const content = String(body.content || '').trim();
            if (!content || content.length > 1500) return send(res, 400, { error: 'Write between 1 and 1500 characters.' });
            if (/(discord\.gg|discord(app)?\.com\/invite)\//i.test(content)) return send(res, 400, { error: 'Invite links are not allowed.' });
            const wait = Math.max(3, channel.rate_limit_per_user || 0) * 1000;
            const key = `${session.id}:${channel.id}`;
            if (now - (lastSent.get(key) || 0) < wait) return send(res, 429, { error: `Wait ${wait / 1000} seconds between messages.` });
            lastSent.set(key, now);
            // A webhook lets the message carry the member's own name and avatar.
            const hooks = await discord(`/channels/${channel.id}/webhooks`, 0);
            const hook = hooks.find((w) => w.name === 'GDN Web' && w.token)
                || await discord(`/channels/${channel.id}/webhooks`, 0, { method: 'POST', body: JSON.stringify({ name: 'GDN Web' }) });
            const name = (member.nick || session.name).replace(/discord|clyde/gi, '').trim().slice(0, 80) || 'Member';
            const posted = await discord(`/webhooks/${hook.id}/${hook.token}?wait=true`, 0, { method: 'POST', body: JSON.stringify({ content, username: name, avatar_url: session.avatar, allowed_mentions: { parse: [] } }) });
            console.log(`web message ${posted.id} in ${channel.id} by ${session.id}`);
            chatCache.delete(`/channels/${channel.id}/messages?limit=40`);
            return send(res, 200, { ok: true });
        }

        const wanted = url.searchParams.get('channel');
        if (!wanted) {
            const cats = new Map(channels.filter((c) => c.type === 4).map((c) => [c.id, c]));
            const list = text.filter((c) => permsFor(guild, member, c).view)
                .sort((a, b) => (cats.get(a.parent_id)?.position ?? -1) - (cats.get(b.parent_id)?.position ?? -1) || a.position - b.position)
                .map((c) => ({ id: c.id, name: c.name, category: cats.get(c.parent_id)?.name || '' }));
            return send(res, 200, { channels: list });
        }
        const channel = open(wanted);
        if (!channel) return send(res, 403, { error: 'You cannot see this channel.' });
        const raw = await discord(`/channels/${channel.id}/messages?limit=40`, 3000);
        const names = (t, m) => String(t)
            .replace(/<@!?(\d+)>/g, (_, id) => { const u = m.mentions?.find((x) => x.id === id); return `@${u ? u.global_name || u.username : 'member'}`; })
            .replace(/<@&(\d+)>/g, (_, id) => `@${guild.roles.find((r) => r.id === id)?.name || 'role'}`)
            .replace(/<#(\d+)>/g, (_, id) => `#${open(id)?.name || 'private-channel'}`);
        const messages = raw.reverse().map((m) => ({
            id: m.id,
            name: m.author.global_name || m.author.username,
            avatar: m.author.avatar ? `https://cdn.discordapp.com/avatars/${m.author.id}/${m.author.avatar}.png?size=64` : 'https://cdn.discordapp.com/embed/avatars/0.png',
            time: m.timestamp,
            link: `https://discord.com/channels/${guildId}/${channel.id}/${m.id}`,
            text: names(m.content || '', m),
            panel: toPanel(m.embeds, m.components, (t) => names(t, m)),
            files: (m.attachments || []).map((a) => ({ name: a.filename, url: a.url }))
        }));
        return send(res, 200, { canSend: permsFor(guild, member, channel).send, messages });
    } catch (err) {
        if (err.status === 404) return send(res, 403, { error: 'Join the Discord server first.' });
        console.error('chat error:', err.message);
        return send(res, 502, { error: 'Discord did not answer. Try again.' });
    }
}

// Turns a bot message (embeds and components) into simple blocks the page can draw.
function toPanel(embeds, components, names, fileUrl = (u) => u) {
    const blocks = (list) => (list || []).flatMap((c) => {
        if (c.type === 10) return [{ t: 'text', text: names(c.content) }];
        if (c.type === 14) return [{ t: 'sep' }];
        if (c.type === 12) return (c.items || []).map((x) => ({ t: 'image', url: fileUrl(x.media.url) }));
        if (c.type === 2) return [{ t: 'button', label: c.label || c.emoji?.name || 'Button', url: c.url || null, id: c.custom_id || null, disabled: Boolean(c.disabled) }];
        if (c.type === 3) return [{ t: 'select', id: c.custom_id, placeholder: c.placeholder || 'Choose an option', disabled: Boolean(c.disabled), options: (c.options || []).map((o) => ({ label: o.label, value: o.value })) }];
        return [...blocks(c.components), ...(c.accessory ? blocks([c.accessory]) : [])];
    });
    return [
        ...(embeds || []).flatMap((e) => [
            ...[e.title && `**${e.title}**`, e.description, ...(e.fields || []).map((x) => `**${x.name}**\n${x.value}`)].filter(Boolean).map((t) => ({ t: 'text', text: names(t) })),
            ...(e.image?.url ? [{ t: 'image', url: fileUrl(e.image.url) }] : [])
        ]),
        ...blocks(components)
    ];
}

// ---------- panel clicks: sent to the bot, which answers in the private actions channel ----------
const uiHits = new Map();
let actionsChannel = null;
async function handleUi(req, res, url) {
    const session = getSession(req);
    if (!session) return send(res, 401, { error: 'Login required' });
    if (!process.env.DISCORD_BOT_TOKEN || !WEBHOOK_URL || !SITE_SECRET) return send(res, 503, { error: 'Panels are not set up yet.' });
    try {
        if (req.method === 'POST') {
            const origin = req.headers.origin;
            if (req.headers['x-gdn'] !== '1' || (origin && new URL(origin).host !== new URL(siteUrl(req)).host)) return send(res, 403, { error: 'Bad request' });
            const now = Date.now();
            const hits = (uiHits.get(session.id) || []).filter((t) => now - t < 60000);
            if (hits.length >= 20) return send(res, 429, { error: 'Slow down a little.' });
            uiHits.set(session.id, [...hits, now]);
            const b = await readBody(req);
            if (!['button', 'select', 'modal'].includes(b.k)) return send(res, 400, { error: 'Bad request' });
            const id = crypto.randomUUID();
            const q = { id, t: now, u: session.id, c: String(b.c), m: String(b.m || ''), k: b.k, cid: String(b.cid), values: b.values, fields: b.fields };
            const body = Buffer.from(JSON.stringify(q)).toString('base64url');
            const content = `GDNUI1.${body}.${crypto.createHmac('sha256', SITE_SECRET).update(`ui:${body}`).digest('base64url')}`;
            if (content.length > 2000) return send(res, 400, { error: 'Your text is too long. Make it shorter.' });
            const r = await fetch(WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) });
            if (!r.ok) throw new Error(`Webhook ${r.status}`);
            return send(res, 200, { id });
        }
        const id = url.searchParams.get('id') || '';
        actionsChannel = actionsChannel || (await (await fetch(WEBHOOK_URL)).json()).channel_id;
        const list = await discord(`/channels/${actionsChannel}/messages?limit=30`, 700);
        const msg = list.find((m) => m.content === `GDNUIR1.${id}` && m.author.bot && !m.webhook_id);
        if (!msg) return send(res, 200, { pending: true });
        const data = await (await fetch(msg.attachments.find((a) => a.filename === 'r.json').url)).json();
        if (data.u !== session.id) return send(res, 403, { error: 'Not yours' });
        if (data.error) return send(res, 200, { error: data.error });
        const names = (t) => String(t || '').replace(/<@!?\d+>/g, '@member').replace(/<@&\d+>/g, '@role');
        const replies = data.replies.map((r) => {
            const sent = (r.files || []).map((f) => ({ ...f, url: msg.attachments.find((a) => a.filename === f.name.replace(/[^\w.-]/g, '_'))?.url }));
            const fileUrl = (u) => sent.find((f) => u === `attachment://${f.from}`)?.url || u;
            const panel = toPanel(r.embeds, r.components, names, fileUrl);
            for (const f of sent) if (f.url && !panel.some((p) => p.url === f.url)) panel.push({ t: 'image', url: f.url });
            return { id: r.key, text: names(r.content), panel };
        });
        const modal = data.modal && {
            id: data.modal.custom_id, title: data.modal.title,
            fields: data.modal.components.map((row) => {
                const x = row.component || row.components[0];
                return { id: x.custom_id, label: row.label || x.label, long: x.style === 2, placeholder: x.placeholder || '', required: x.required !== false, value: x.value || '', max: x.max_length || 1000 };
            })
        };
        return send(res, 200, { replies, modal });
    } catch (err) {
        console.error('ui error:', err.message);
        return send(res, 502, { error: 'Could not reach the bot. Try again.' });
    }
}

// ---------- entry ----------
module.exports = async function handler(req, res) {
    try {
        const url = new URL(req.url, 'http://localhost');
        let route = url.searchParams.get('route');
        let action = url.searchParams.get('action');
        if (!route) { // fall back to the real path if Vercel did not keep the rewrite query
            const parts = url.pathname.split('/').filter(Boolean);
            if (parts[0] === 'api') route = parts[1];
            else if (parts[0] === 'auth') { route = 'auth'; action = parts[1]; }
        }

        if (route === 'auth') return await handleAuth(req, res, action, url);

        if (route === 'session') {
            const s = getSession(req);
            return send(res, 200, { loginEnabled: LOGIN_ENABLED, actionsEnabled: ACTIONS_ENABLED, user: s ? { id: s.id, name: s.name, avatar: s.avatar } : null });
        }

        if (route === 'ui') return await handleUi(req, res, url);

        if (route === 'chat') return await handleChat(req, res, url);

        if (route === 'user') return await handleUser(req, res, url);

        if (!TOKEN || !REPO) return send(res, 503, { error: 'Site is not connected to the data repo yet' });
        let snap = await getSnapshot(false);

        if (route === 'act') return await handleAct(req, res);

        if (route === 'me') {
            const s = getSession(req);
            if (!s) return send(res, 401, { error: 'Login required' });
            if (url.searchParams.get('fresh') === '1') snap = await getSnapshot(true);
            return send(res, 200, { user: { id: s.id, name: s.name, avatar: s.avatar }, ...(snap.users?.[s.id] || emptyRecord(snap)) });
        }

        const publicRoutes = {
            overview: snap.overview, leaderboards: snap.leaderboards, scammers: snap.scammers,
            activity: snap.activity, team: snap.team, pricing: snap.pricing, rules: snap.rules,
            rewards: snap.site ? { ...snap.site.rewards, sponsors: snap.site.sponsors } : null,
            spin: snap.site?.spin || null
        };
        if (route in publicRoutes) return send(res, 200, publicRoutes[route], PUBLIC_CACHE);

        return send(res, 404, { error: 'Not found' });
    } catch (err) {
        console.error('handler error:', err);
        return send(res, 500, { error: 'Server error' });
    }
};
