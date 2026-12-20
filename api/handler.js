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

// ---------- snapshot (cached 60s per warm instance) ----------
let cache = { t: 0, data: null };
async function getSnapshot() {
    if (cache.data && Date.now() - cache.t < 60 * 1000) return cache.data;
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

function emptyRecord(snap) {
    const first = (snap.pricing?.inviteRewards || [])[0] || null;
    return {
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
            return send(res, 200, { loginEnabled: LOGIN_ENABLED, user: s ? { id: s.id, name: s.name, avatar: s.avatar } : null });
        }

        if (!TOKEN || !REPO) return send(res, 503, { error: 'Site is not connected to the data repo yet' });
        const snap = await getSnapshot();

        if (route === 'me') {
            const s = getSession(req);
            if (!s) return send(res, 401, { error: 'Login required' });
            return send(res, 200, { user: { id: s.id, name: s.name, avatar: s.avatar }, ...(snap.users?.[s.id] || emptyRecord(snap)) });
        }

        const publicRoutes = {
            overview: snap.overview, leaderboards: snap.leaderboards, scammers: snap.scammers,
            activity: snap.activity, team: snap.team, pricing: snap.pricing, rules: snap.rules
        };
        if (route in publicRoutes) return send(res, 200, publicRoutes[route], PUBLIC_CACHE);

        return send(res, 404, { error: 'Not found' });
    } catch (err) {
        console.error('handler error:', err);
        return send(res, 500, { error: 'Server error' });
    }
};
