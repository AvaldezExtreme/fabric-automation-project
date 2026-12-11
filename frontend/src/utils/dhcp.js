// DHCP relay servers (v2.21).
// settings.dhcpMode:  'central' - one pair for the whole district
//                               (settings.dhcpServer1 / dhcpServer2)
//                     'site'    - each site has its own pair
//                               (settings.dhcpSites[siteId] = { server1, server2 })
// Saved projects without a mode are central, so their servers keep working.
// New projects start empty (no made-up defaults) or pre-filled from the Excel
// DHCP columns (Z-AB, parsed onto the L3 core as switch.dhcp). With no server
// entered, the configs leave DHCP relay out and comment the commands.

const has = (v) => String(v ?? '').trim() !== '';
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
export const isIpv4 = (v) => IPV4_RE.test(String(v ?? '').trim());

// Sites that get DHCP relay: those with an L3 switch (only L3 configs route
// VLANs). siteRows are the Configure step's site list ({ siteId, label }).
export const dhcpSiteRows = (siteRows, switches = []) => {
  const l3 = new Set(switches.filter(sw => sw.type === 'L3').map(sw => String(sw.siteId)));
  const rows = siteRows.filter(s => l3.has(String(s.siteId)));
  return rows.length ? rows : siteRows;
};

// Pre-fill from the Excel DHCP columns. Mode column wins; with no mode, the
// same servers everywhere mean central and different ones mean per site.
export const dhcpFromExcel = (switches = []) => {
  const cores = switches.filter(sw => sw.type === 'L3' && sw.dhcp)
    .sort((a, b) => Number(a.siteId) - Number(b.siteId));
  if (!cores.length) return null;
  const sites = {};
  cores.forEach(sw => {
    const k = String(sw.siteId);
    if (!sites[k] && (has(sw.dhcp.server1) || has(sw.dhcp.server2))) {
      sites[k] = { server1: String(sw.dhcp.server1 || '').trim(), server2: String(sw.dhcp.server2 || '').trim() };
    }
  });
  const modes = cores.map(sw => sw.dhcp.mode).filter(Boolean);
  let mode = modes.includes('site') ? 'site' : modes.includes('central') ? 'central' : null;
  if (!mode) mode = new Set(Object.values(sites).map(p => `${p.server1}|${p.server2}`)).size > 1 ? 'site' : 'central';
  const first = Object.values(sites)[0] || { server1: '', server2: '' };
  return { dhcpMode: mode, dhcpServer1: first.server1, dhcpServer2: first.server2, dhcpSites: sites };
};

// Starting DHCP settings for the Configure step
export const initialDhcp = (data) => {
  const s = data.settings || {};
  const decided = s.dhcpMode !== undefined || has(s.dhcpServer1) || has(s.dhcpServer2);
  if (decided) {
    return {
      dhcpMode: s.dhcpMode === 'site' ? 'site' : 'central',
      dhcpServer1: s.dhcpServer1 || '', dhcpServer2: s.dhcpServer2 || '',
      dhcpSites: s.dhcpSites || {}
    };
  }
  return dhcpFromExcel(data.switches) || { dhcpMode: 'central', dhcpServer1: '', dhcpServer2: '', dhcpSites: {} };
};

const pairFor = (settings, siteId) => settings.dhcpMode === 'site'
  ? ((settings.dhcpSites || {})[String(siteId)] || {})
  : { server1: settings.dhcpServer1, server2: settings.dhcpServer2 };

// First invalid entry as a message, or null
export const dhcpError = (settings, rows) => {
  const check = (pair, where) => {
    for (const [k, n] of [['server1', 1], ['server2', 2]]) {
      if (has(pair[k]) && !isIpv4(pair[k])) return `DHCP server ${n}${where}: "${String(pair[k]).trim()}" is not a valid IPv4 address`;
    }
    return null;
  };
  if (settings.dhcpMode !== 'site') return check(pairFor(settings), '');
  for (const r of rows) {
    const e = check(pairFor(settings, r.siteId), ` for ${r.label} (site ${r.siteId})`);
    if (e) return e;
  }
  return null;
};

// Sites left without any DHCP server (central mode: all of them or none)
export const dhcpMissing = (settings, rows) => {
  const empty = (p) => !has(p.server1) && !has(p.server2);
  if (settings.dhcpMode !== 'site') return empty(pairFor(settings)) ? rows : [];
  return rows.filter(r => empty(pairFor(settings, r.siteId)));
};

// The servers entered for one site, in order
export const dhcpServersOf = (settings, siteId) => {
  const p = pairFor(settings, siteId);
  return [p.server1, p.server2].filter(has).map(v => String(v).trim());
};
