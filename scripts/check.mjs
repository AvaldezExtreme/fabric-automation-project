#!/usr/bin/env node
// ============================================
// FACE release check - run before every push (the git pre-push hook does).
// Version: V2612091
//
//   npm run check                     everything, compared against origin/main
//   npm run check -- --against=<ref>  compare against another commit or tag
//   npm run check -- --configs        only the config regression
//   npm run check -- --server         only the build + live server checks
//
// 1. CONFIG REGRESSION - rebuilds the engine (backend/) from <ref> with git and
//    generates every config, Site Engine file, CSV, parse result and validator
//    result for the sample and your real customer files with BOTH engines, then
//    compares them byte for byte. Nothing is stored: customer data never leaves
//    this PC and never goes into git. Real files are listed in
//    scripts/check.local.json (gitignored) - see check.local.example.json.
// 2. BUILD - the frontend must build.
// 3. LIVE SERVER - starts FACE in production mode on a spare port and checks:
//    every outside script / font / API the frontend uses is allowed by the
//    Content-Security-Policy (the v2.20.1 bug), page files are not rate
//    limited, sign-in -> sample -> validate -> generate package works, and the
//    login limiter counts login attempts only.
//
// Exit code 0 = all good. Config differences fail the check unless
// FACE_CONFIG_CHANGE_OK=1 is set (use it only for an approved output change).
// ============================================
import { execFileSync, execSync, spawn } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, '.check-tmp');
const args = process.argv.slice(2);
const opt = (name) => { const a = args.find(x => x === `--${name}` || x.startsWith(`--${name}=`)); return a ? (a.includes('=') ? a.split('=').slice(1).join('=') : true) : undefined; };
const AGAINST = opt('against') || 'origin/main';
const ONLY_CONFIGS = !!opt('configs'), ONLY_SERVER = !!opt('server');
const CONFIG_CHANGE_OK = process.env.FACE_CONFIG_CHANGE_OK === '1';

const C = { red: s => `\x1b[31m${s}\x1b[0m`, green: s => `\x1b[32m${s}\x1b[0m`, yellow: s => `\x1b[33m${s}\x1b[0m`, bold: s => `\x1b[1m${s}\x1b[0m`, dim: s => `\x1b[2m${s}\x1b[0m` };
const failures = [], warnings = [];
const pass = (m) => console.log(`  ${C.green('✓')} ${m}`);
const fail = (m) => { failures.push(m); console.log(`  ${C.red('✗')} ${m}`); };
const warn = (m) => { warnings.push(m); console.log(`  ${C.yellow('!')} ${m}`); };
const sh = (cmd, o = {}) => execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...o });
// git without a shell (cmd.exe eats ^ in rev^{commit})
const git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 1 << 28 });
const quiet = async (fn) => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = l; console.warn = w; } };

// ---------- engine loading ----------
async function loadEngine(ref) {
  let dir;
  if (!ref) dir = path.join(ROOT, 'backend');
  else {
    const sha = git('rev-parse', '--verify', `${ref}^{commit}`).toString().trim();
    dir = path.join(TMP, `engine-${sha.slice(0, 12)}`, 'backend');
    if (!fs.existsSync(path.join(dir, '.complete'))) {
      // Inside the repo so the old code resolves the same node_modules
      for (const f of git('ls-tree', '-r', '--name-only', sha, 'backend').toString().split('\n').filter(Boolean)) {
        const out = path.join(TMP, `engine-${sha.slice(0, 12)}`, f);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, git('show', `${sha}:${f}`));
      }
      fs.writeFileSync(path.join(dir, '.complete'), sha);
    }
  }
  const imp = async (p) => { try { return await import(pathToFileURL(path.join(dir, p)).href); } catch (e) { return { __error: e.message }; } };
  return {
    dir,
    P: await imp('services/excelParser.js'),
    G: await imp('services/configGenerator.js'),
    V: await imp('services/fabricValidator.js'),
    SE: await imp('services/siteEngineTemplate.js'),
    CSV: await imp('services/csvGenerator.js'),
    M: await imp('services/Mgmtcsvgenerator.js')
  };
}

// ---------- datasets ----------
function sampleRows() {
  // Same rows as GET /api/template/sample, read from the route source so the
  // check follows the sample if it changes
  const src = fs.readFileSync(path.join(ROOT, 'backend/routes/template.js'), 'utf8');
  const m = src.match(/router\.get\('\/sample'[\s\S]*?const rows = (\[[\s\S]*?\n\s*\]);/);
  if (!m) throw new Error('could not find the sample rows in backend/routes/template.js');
  return Function(`"use strict"; return (${m[1].replace(/\/\/.*$/gm, '')});`)();
}
function datasets() {
  const list = [{ name: 'sample', sheets: () => ({ 'Fabric Data': sampleRows() }) }];
  const cfg = path.join(ROOT, 'scripts/check.local.json');
  if (fs.existsSync(cfg)) {
    const files = JSON.parse(fs.readFileSync(cfg, 'utf8')).files || {};
    for (const [name, file] of Object.entries(files)) list.push({ name, file });
  }
  return list;
}

// ---------- the settings matrix ----------
const ISP = [null,
  { protocol: 'static', staticRoutes: [{ prefix: '10.0.0.0/8', nextHop: '' }, { prefix: '192.168.0.0/16', nextHop: '172.16.1.9' }] },
  { protocol: 'ospf', ospfArea: '0.0.0.0', md5: true, md5KeyId: '1', md5Key: 'Chk0spfKey', advertise: {} },
  { protocol: 'rip', advertise: {} },
  { protocol: 'bgp', localAs: '65000', remoteAs: '7018', md5: true, md5Key: 'x', advertise: {} }];
const SETS = [
  {},
  { enableSpbMulticast: true, extremeWireless: true, cameraFaCapable: false, webPassword: 'Chk4821@*', dhcpServer1: '10.1.1.10', dhcpServer2: '10.1.1.11' },
  { cameraFaCapable: true, motdText: 'Authorized use only - {site} {switch} ({siteId})', l3DefaultGateway: '10.0.0.1', ssidVlanIds: [16, 24],
    segmentedVrf: { enabled: true, vrfName: 'segvrf', vrfId: 10, fwVlanId: 192, fwSubnet: '192.168.254.0/24', switchIp: '192.168.254.2', fwIp: '192.168.254.1', classes: { 16: 'untrusted', 24: 'untrusted', 40: 'untrusted' } } }
];
function perSiteDhcpSet(switches) {
  // DHCP per site: every L3 site gets its own servers (alternating one / two),
  // the last site is left empty so the "left out" path and warning are exercised.
  const ids = [...new Set(switches.filter(s => s.type === 'L3').map(s => String(s.siteId)))].sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0));
  const dhcpSites = {};
  ids.forEach((id, i) => {
    if (ids.length > 1 && i === ids.length - 1) return;
    const n = (parseInt(id) || i + 1) % 250;
    dhcpSites[id] = { server1: `10.${n}.1.10`, server2: i % 2 ? '' : `10.${n}.1.11` };
  });
  return { dhcpMode: 'site', dhcpSites };
}
function uplinkVariants(base) {
  // complete uplink, partial uplink (no gateway), uplink left out - one L3 per site
  const vary = (mk) => { const done = new Set(); return base.map(s => { if (s.type !== 'L3' || done.has(s.siteId)) return s; done.add(s.siteId); return mk(s, parseInt(s.siteId) || 1); }); };
  return [
    ['no-uplink', base],
    ['uplink', vary((s, n) => ({ ...s, uplink: { role: 'isp', vlanId: 5, name: 'ISP-WAN', ip: `172.16.${n}.2/30`, port: '1/48', nextHop: `172.16.${n}.1` }, onboarding: { ip: `10.48.${n}.1/24` } }))],
    ['partial', vary((s, n) => ({ ...s, uplink: { role: 'isp', vlanId: 5, name: 'ISP-WAN', ip: `172.16.${n}.2/30`, port: '', nextHop: '' } }))],
    ['skipped', vary((s) => ({ ...s, uplinkSkipped: { role: 'isp' } }))]
  ];
}
// Mask timestamps rather than dropping their lines: the Site Engine template is
// one JSON line that also carries a "Generated <time>" - dropping it hid every
// template change from the check.
const normalize = (s) => String(s ?? '').split(/\r?\n/).map(l => l.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?/g, '<time>')).join('\n');
const sha = (s) => createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex');

async function outputs(E, switches, sheetsForParse) {
  // Every generated artefact, keyed - values normalised text
  const out = new Map();
  const put = (k, fn) => { try { out.set(k, normalize(fn())); } catch (e) { out.set(k, `<<ERROR ${e.message}>>`); } };
  if (sheetsForParse && E.P.extractNetworkData) put('parse', () => JSON.stringify(E.P.extractNetworkData(JSON.parse(JSON.stringify(sheetsForParse))), null, 1));
  const sets = [...SETS, perSiteDhcpSet(switches)];
  if (E.V.validateFabricConfiguration) put('validator', () => JSON.stringify(E.V.validateFabricConfiguration(switches, {}).checks.map(c => [c.type, c.check, c.message]), null, 1));
  if (E.V.validateFabricConfiguration) put('validator/dhcp-site', () => JSON.stringify(E.V.validateFabricConfiguration(switches, sets[3]).checks.map(c => [c.type, c.check, c.message]), null, 1));
  for (const [uv, sw] of uplinkVariants(switches)) {
    for (const [si, st] of sets.entries()) {
      for (const [ri, r] of ISP.entries()) {
        const settings = { ...st, ispRouting: r };
        for (const s of sw) put(`${uv}/s${si}/r${ri}/${s.name}`, () => s.type === 'L3' ? E.G.generateL3Config(s, settings) : E.G.generateL2Config(s, settings));
      }
      const serialMap = {}; sw.slice(0, 2).forEach((s, i) => { serialMap[s.name] = { serial: `CHK${i}SERIAL`, siteId: s.siteId, type: s.type }; });
      if (E.SE.generateSiteEngineFiles) put(`${uv}/s${si}/siteEngine`, () => JSON.stringify(E.SE.generateSiteEngineFiles(sw, st, 'Check District', serialMap), null, 1));
      if (E.CSV.generateSiteEngineCsv) put(`${uv}/s${si}/serials.csv`, () => E.CSV.generateSiteEngineCsv(sw, serialMap));
      if (E.M.generateMgmtCsv) put(`${uv}/s${si}/mgmt.csv`, () => E.M.generateMgmtCsv(sw, Object.entries(serialMap).map(([switchName, d]) => ({ serialNumber: d.serial, switchName, siteId: d.siteId, switchType: d.type }))));
    }
  }
  return out;
}

function firstDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) return `line ${i + 1}:\n      live: ${C.dim(A[i] ?? '<end>')}\n      new : ${B[i] ?? '<end>'}`;
  return '';
}

async function configRegression() {
  console.log(C.bold(`\n1. Config regression - this code vs ${AGAINST}`));
  try { git('fetch', '-q', 'origin'); } catch { warn('git fetch failed - comparing against the local copy of ' + AGAINST); }
  const OLD = await loadEngine(AGAINST), NEW = await loadEngine(null);
  for (const [k, m] of Object.entries(NEW)) if (m && m.__error) { fail(`current engine: ${k} failed to load - ${m.__error}`); return; }
  const diffDir = path.join(TMP, 'diff');
  fs.rmSync(diffDir, { recursive: true, force: true });
  let totalChanged = 0;
  for (const ds of datasets()) {
    if (ds.file && !fs.existsSync(ds.file)) { warn(`${ds.name}: file not found, skipped (${ds.file})`); continue; }
    let sheets;
    try {
      sheets = await quiet(() => { const s = ds.file ? NEW.P.parseExcelFile(ds.file) : ds.sheets(); NEW.P.stripTemplateExampleRows?.(s); return s; });
    } catch (e) { fail(`${ds.name}: could not read - ${e.message}`); continue; }
    // Same parsed switches into both generators isolates generator changes;
    // the parse itself is compared separately (old parser vs new parser)
    const switches = await quiet(() => NEW.P.extractNetworkData(JSON.parse(JSON.stringify(sheets))));
    const [a, b] = await quiet(async () => [await outputs(OLD, switches, sheets), await outputs(NEW, switches, sheets)]);
    const keys = [...new Set([...a.keys(), ...b.keys()])];
    const changed = keys.filter(k => a.get(k) !== b.get(k));
    const errors = [...b.entries()].filter(([, v]) => v.startsWith('<<ERROR'));
    if (errors.length) fail(`${ds.name}: ${errors.length} output(s) threw an error, e.g. ${errors[0][0]}: ${errors[0][1].slice(8, 120)}`);
    if (!changed.length) { pass(`${ds.name}: ${keys.length} outputs identical (${switches.length} switches)`); continue; }
    totalChanged += changed.length;
    const msg = `${ds.name}: ${changed.length} of ${keys.length} outputs changed`;
    (CONFIG_CHANGE_OK ? warn : fail)(msg);
    for (const k of changed.slice(0, 3)) console.log(`    ${k} - ${firstDiff(a.get(k) ?? '', b.get(k) ?? '')}`);
    for (const k of changed) {
      for (const [side, m] of [['live', a], ['new', b]]) {
        const f = path.join(diffDir, ds.name, side, k.replace(/[^A-Za-z0-9_.-]+/g, '_') + '.txt');
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, m.get(k) ?? '');
      }
    }
  }
  if (totalChanged) console.log(C.dim(`    Full before/after files: ${diffDir} (gitignored; delete when done)`));
  if (totalChanged && !CONFIG_CHANGE_OK) console.log(C.yellow('    If this change is intended and approved, re-run with FACE_CONFIG_CHANGE_OK=1'));
}

// ---------- build ----------
function build() {
  console.log(C.bold('\n2. Frontend build'));
  try { sh('npm run build', { cwd: path.join(ROOT, 'frontend') }); pass('frontend builds'); return true; }
  catch (e) { fail('frontend build failed:\n' + String(e.stdout || '').split('\n').filter(l => /error/i.test(l)).slice(0, 8).join('\n')); return false; }
}

// ---------- live server ----------
function cspAllows(csp, directive, url) {
  const dirs = Object.fromEntries(csp.split(';').map(d => d.trim().split(/\s+/)).filter(p => p[0]).map(([k, ...v]) => [k, v]));
  const list = dirs[directive] || dirs['default-src'] || [];
  const u = new URL(url);
  return list.some(src => {
    if (src === '*') return true;
    if (src === 'https:' && u.protocol === 'https:') return true;
    if (!/^https?:\/\//.test(src)) return false;
    const s = new URL(src);
    if (s.origin !== u.origin) return false;
    if (s.pathname === '/' && !src.endsWith('/')) return true;   // host-only source
    return src.endsWith('/') ? u.pathname.startsWith(s.pathname) : u.pathname === s.pathname;
  });
}
function externalResources() {
  // Absolute URLs the frontend LOADS (not links people click)
  const found = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(jsx?|css|html)$/.test(f.name)) scan(p); } };
  const rules = [
    ['script-src', /\.src\s*=\s*['"`](https?:\/\/[^'"`]+)/g], ['script-src', /<script[^>]*\ssrc=["'](https?:\/\/[^"']+)/g], ['script-src', /import\(\s*['"`](https?:\/\/[^'"`]+)/g],
    ['style-src', /@import\s+url\(\s*['"]?(https?:\/\/[^'")]+)/g], ['style-src', /<link[^>]*rel=["']stylesheet["'][^>]*href=["'](https?:\/\/[^"']+)/g],
    ['connect-src', /fetch\(\s*['"`](https?:\/\/[^'"`]+)/g], ['connect-src', /baseURL\s*:\s*['"`](https?:\/\/[^'"`]+)/g]
  ];
  const scan = (p) => { const t = fs.readFileSync(p, 'utf8'); for (const [dir, re] of rules) for (const m of t.matchAll(re)) found.push({ dir, url: m[1].replace(/\$\{.*$/, ''), file: path.relative(ROOT, p) }); };
  walk(path.join(ROOT, 'frontend/src')); scan(path.join(ROOT, 'frontend/index.html'));
  // Google Fonts CSS pulls the font files from fonts.gstatic.com
  if (found.some(f => f.url.includes('fonts.googleapis.com'))) found.push({ dir: 'font-src', url: 'https://fonts.gstatic.com/s/', file: '(fonts.googleapis.com CSS)' });
  return found;
}

async function serverChecks() {
  console.log(C.bold('\n3. Live server (production mode)'));
  const port = 3099, base = `http://localhost:${port}`;
  const user = 'facecheck', password = randomBytes(12).toString('hex');
  const proc = spawn(process.execPath, ['backend/server.js'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port), FACE_DB_MEMORY: '1', DATABASE_URL: '', VALID_USERS: `${user}:${password}`, JWT_SECRET: randomBytes(32).toString('hex'), CORS_ORIGIN: base, RATE_LIMIT_MAX_REQUESTS: '100' }
  });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  const req = (p, o = {}) => fetch(base + p, o);
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { await new Promise(r => setTimeout(r, 250)); try { up = (await req('/health')).ok; } catch { /* starting */ } }
    if (!up) { fail('server did not start:\n' + log.split('\n').slice(-12).join('\n')); return; }
    pass('server starts, /health 200');

    const home = await req('/');
    const csp = home.headers.get('content-security-policy') || '';
    if (!csp) fail('no Content-Security-Policy header on /'); else {
      const res = externalResources();
      const blocked = res.filter(r => !cspAllows(csp, r.dir, r.url));
      if (blocked.length) blocked.forEach(b => fail(`CSP ${b.dir} blocks ${b.url} (used in ${b.file})`));
      else pass(`CSP allows all ${res.length} outside resource(s) the frontend loads${res.length ? ': ' + [...new Set(res.map(r => new URL(r.url).host))].join(', ') : ''}`);
    }

    let limited = 0, notOk = 0;
    const statics = ['/', '/icons/fabric.svg', '/icons/switch.svg'];
    for (let i = 0; i < 150; i++) { const r = await req(statics[i % statics.length]); if (r.headers.get('ratelimit-limit')) limited++; if (!r.ok) notOk++; }
    if (limited || notOk) fail(`page files: ${limited} rate-limited, ${notOk} not 200 (of 150)`); else pass('150 page-file requests: none rate-limited');

    const login = await req('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password }) });
    const token = login.ok ? (await login.json()).token : null;
    if (!token) { fail(`sign-in failed (${login.status})`); return; }
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const sample = await (await req('/api/template/sample', { headers: auth })).json();
    const switches = sample?.data?.switches || [];
    if (!switches.length) { fail('sample returned no switches'); return; }
    const val = await (await req('/api/validate/fabric', { method: 'POST', headers: auth, body: JSON.stringify({ switches, settings: {} }) })).json();
    const errs = (val?.data?.checks || []).filter(c => c.type === 'error');
    if (!val?.data?.summary) fail('validate returned no summary'); else if (errs.length) fail(`sample has ${errs.length} validation error(s)`); else pass(`sign-in, sample (${switches.length} switches), validate (${val.data.summary.passed}/${val.data.summary.total} passed)`);
    const serialMap = { [switches[0].name]: { serial: 'CHKSERIAL0', siteId: switches[0].siteId, type: switches[0].type } };
    const pkg = await (await req('/api/generate/all', { method: 'POST', headers: auth, body: JSON.stringify({ switches, serialMap, settings: {}, districtName: 'Check District' }) })).json();
    const nCfg = Object.keys(pkg?.configs || {}).length;
    if (nCfg !== switches.length || !pkg.siteEngine || !pkg.csv?.content || !pkg.mgmtCsv?.content) fail(`package incomplete: ${nCfg}/${switches.length} configs, siteEngine ${!!pkg?.siteEngine}, serials csv ${!!pkg?.csv?.content}, mgmt.csv ${!!pkg?.mgmtCsv?.content}`);
    else pass(`package: ${nCfg} configs + Site Engine files + serials CSV + mgmt.csv`);

    const bogus = await req('/api/auth/verify', { method: 'POST', headers: { Authorization: 'Bearer x.y.z' } });
    if (bogus.status !== 401) fail(`a forged token got ${bogus.status}, expected 401`); else pass('forged token rejected (401)');
    let logout429 = 0;
    for (let i = 0; i < 8; i++) if ((await req('/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer stale' } })).status === 429) logout429++;
    if (logout429) fail(`stale-token logouts hit the login limiter (${logout429}/8)`); else pass('stale-token logouts never lock sign-in');
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await req('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'nobody', password: 'wrong' }) })).status);
    if (codes.slice(0, 5).every(c => c === 401) && codes[5] === 429) pass('login limiter: 5 wrong passwords, then 429');
    else fail(`login limiter: got ${codes.join(' ')} (expected 401 x5 then 429)`);
  } catch (e) {
    fail(`server checks crashed: ${e.message}`);
  } finally {
    proc.kill();
  }
}

// ---------- run ----------
const t0 = Date.now();
console.log(C.bold('FACE release check'));
if (!ONLY_SERVER) await configRegression();
if (!ONLY_CONFIGS) { if (build()) await serverChecks(); }
const secs = ((Date.now() - t0) / 1000).toFixed(0);
console.log('');
if (failures.length) { console.log(C.red(C.bold(`✗ ${failures.length} problem(s) - do not push (${secs}s)`))); process.exit(1); }
console.log(C.green(C.bold(`✓ All checks passed${warnings.length ? ` (${warnings.length} warning(s))` : ''} - ${secs}s`)));
