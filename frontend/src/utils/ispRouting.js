// Routing toward the ISP on siloed sites (one setting for the whole district).
// The config generator (backend/services/configGenerator.js, ispRoutingBlock)
// reads settings.ispRouting for every core whose uplink faces the ISP.
//
// Claudio's rules (2026-12-02):
//   none   -> static default route via the uplink gateway (as before)
//   static -> static default + the routes typed in the table
//   ospf / rip / bgp -> every route comes from the protocol, no static default
// The VLAN subnets ticked under "Advertise" are injected into the protocol.
//
// shape: { protocol, ospfArea, md5, md5KeyId, md5Key, localAs, asPerSite,
//          remoteAs, bgpNeighbor, staticRoutes: [{ prefix, nextHop }],
//          advertise: { [vlanId]: false } }   (missing vlanId = advertised)

export const ROUTING_PROTOCOLS = [
  { key: 'none', title: 'None', desc: 'Static default route to the ISP gateway only' },
  { key: 'static', title: 'Static', desc: 'Static default route plus the routes you list' },
  { key: 'ospf', title: 'OSPF', desc: 'Routes learned from the ISP over OSPF - no static default' },
  { key: 'rip', title: 'RIP', desc: 'Routes learned from the ISP over RIPv2 - no static default' },
  { key: 'bgp', title: 'BGP', desc: 'Routes learned from the ISP over eBGP - no static default' }
];

export const DYNAMIC = ['ospf', 'rip', 'bgp'];

export const defaultIspRouting = () => ({
  protocol: 'none', ospfArea: '', md5: false, md5KeyId: '1', md5Key: '',
  localAs: '', asPerSite: false, remoteAs: '', bgpNeighbor: '',
  staticRoutes: [], advertise: {}
});

const IP_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const ipToInt = (ip) => ip.split('.').reduce((n, o) => (n << 8) + parseInt(o), 0) >>> 0;
const asOk = (v) => /^\d{1,10}$/.test(String(v).trim()) && Number(v) >= 1 && Number(v) <= 4294967295;

// Returns an error string or null. siteIds: the sites that get the setting.
export const validateIspRouting = (r, siteIds = []) => {
  if (!r || r.protocol === 'none') return null;
  if (r.protocol === 'static') {
    for (const [i, row] of (r.staticRoutes || []).entries()) {
      if (!String(row.prefix || '').trim() && !String(row.nextHop || '').trim()) continue;
      const [ip, len] = String(row.prefix || '').trim().split('/');
      const n = parseInt(len);
      if (!IP_RE.test(ip || '') || !(n >= 0 && n <= 32) || String(n) !== len) return `Static route ${i + 1}: destination must look like 10.0.0.0/8`;
      const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
      if (((ipToInt(ip) & mask) >>> 0) !== ipToInt(ip)) return `Static route ${i + 1}: ${row.prefix} is not a network address`;
      if (String(row.nextHop || '').trim() && !IP_RE.test(String(row.nextHop).trim())) return `Static route ${i + 1}: next hop must be an IP address (or blank for the site's uplink gateway)`;
    }
    return null;
  }
  if (r.protocol === 'ospf') {
    const area = String(r.ospfArea || '').trim();
    if (area && !IP_RE.test(area)) return 'OSPF area must look like 0.0.0.0';
  }
  if (r.md5 && (r.protocol === 'ospf' || r.protocol === 'bgp')) {
    const key = String(r.md5Key || '');
    if (r.protocol === 'ospf') {
      const id = parseInt(r.md5KeyId);
      if (!(id >= 1 && id <= 255) || String(id) !== String(r.md5KeyId).trim()) return 'OSPF MD5 key ID must be 1-255';
      if (!/^[A-Za-z0-9!@#$%^&*_+=.-]{1,16}$/.test(key)) return 'OSPF MD5 key: 1-16 characters, no spaces';
    } else if (!/^[A-Za-z0-9!@#$%^&*_+=.-]{1,80}$/.test(key)) return 'BGP MD5 password: 1-80 characters, no spaces';
  }
  if (r.protocol === 'bgp') {
    if (!asOk(r.localAs)) return 'BGP local AS must be a number 1-4294967295';
    if (!asOk(r.remoteAs)) return 'BGP ISP (remote) AS must be a number 1-4294967295';
    if (r.asPerSite) {
      const top = Math.max(0, ...siteIds.map(Number).filter(Number.isFinite));
      if (Number(r.localAs) + top > 4294967295) return 'BGP local AS + site ID goes past 4294967295';
    }
    const nb = String(r.bgpNeighbor || '').trim();
    if (nb && !IP_RE.test(nb)) return 'BGP neighbor must be an IP address (or blank for each site\'s uplink gateway)';
  }
  return null;
};

// What gets saved in settings: only the fields the chosen protocol uses, so a
// stale MD5 key from another protocol never leaks into a config.
export const cleanIspRouting = (r) => {
  if (!r || r.protocol === 'none') return { protocol: 'none' };
  const advertise = Object.fromEntries(Object.entries(r.advertise || {}).filter(([, v]) => v === false));
  if (r.protocol === 'static') {
    return {
      protocol: 'static',
      staticRoutes: (r.staticRoutes || [])
        .map(x => ({ prefix: String(x.prefix || '').trim(), nextHop: String(x.nextHop || '').trim() }))
        .filter(x => x.prefix)
    };
  }
  const md5 = !!r.md5 && r.protocol !== 'rip';
  const out = { protocol: r.protocol, advertise, md5 };
  if (r.protocol === 'ospf') {
    out.ospfArea = String(r.ospfArea || '').trim() || '0.0.0.0';
    if (md5) { out.md5KeyId = String(parseInt(r.md5KeyId)); out.md5Key = String(r.md5Key); }
  }
  if (r.protocol === 'bgp') {
    out.localAs = String(r.localAs).trim();
    out.asPerSite = !!r.asPerSite;
    out.remoteAs = String(r.remoteAs).trim();
    out.bgpNeighbor = String(r.bgpNeighbor || '').trim();
    if (md5) out.md5Key = String(r.md5Key);
  }
  return out;
};
