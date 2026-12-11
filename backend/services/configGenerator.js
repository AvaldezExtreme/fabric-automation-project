import { mgmtAddressFor } from './mgmtAddressing.js';
import { configCreditLine } from './attribution.js';

// Management access policy (Claudio, 2026-11-05): SSH only - no Telnet;
// web management HTTPS only - never HTTP. FE 9.4 CmdRef p.395 (sshd flag),
// p.396 (telnetd flag), p.685 (ssh), p.750 (web-server), p.753 (secure-only).
// The district web password (settings.webPassword, set on the Configure step)
// answers the switch's prompts right after web-server enable - four entries,
// Claudio's tested format; FE 9.4 has no hashed/hex form (CmdRef p.752-753).
export const webPasswordLines = (settings = {}) => {
  const pw = String(settings.webPassword || '').trim();
  return /^[A-Za-z0-9@#*]{8,20}$/.test(pw) ? [pw, pw, pw, pw, ''] : [];
};

const mgmtAccessBlock = (settings) => [
  '# Management access - SSH only (no Telnet), web server HTTPS only (no HTTP)',
  'boot config flags sshd',
  'ssh',
  'no boot config flags telnetd',
  'web-server enable',
  ...webPasswordLines(settings),
  'web-server secure-only',
  '',
  ''
].join('\n');

// Login banner (MOTD) - FE 9.4 CmdRef p.379: banner custom / banner
// displaymotd / banner motd WORD<1-1516>. Text comes from the Configure step
// (settings.motdText, tokens {site} {switch} {siteId}); without it the banner
// is the site name, which is what L2 configs have always carried.
const bannerBlock = (switchData, settings) => {
  const location = switchData.location || 'Unknown Location';
  const template = (settings.motdText || '').trim();
  const text = template
    ? template.replaceAll('{site}', location).replaceAll('{switch}', switchData.name || '').replaceAll('{siteId}', String(switchData.siteId ?? ''))
    : location;
  const clean = text.replace(/["\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 1516) || location;
  return `banner custom
banner displaymotd
banner motd "${clean}"
`;
};

// Uplink out of the fabric (switchData.uplink, attached by the Configure
// step): the ISP hand-off on a siloed site, or the firewall link on the core
// site. Local VLAN, no I-SID. Auto-sense must be off before the port takes a
// static VLAN (UG p.23); port syntax CmdRef p.133/345/739. No VLAN 1
// removal needed - the switch moves the port out on its own (Claudio,
// tested on hardware).
//
// v2.19: the uplink can be partial (switchData.uplink with some of ip / port /
// nextHop blank) or left out entirely (switchData.uplinkSkipped = { role }).
// Whatever is left out is listed in a comment with the commands to add later,
// so nothing silently disappears. A complete uplink renders exactly as before.
const has = (v) => String(v ?? '').trim() !== '';
const uplinkTowards = (role) => role === 'isp' ? 'the ISP / WAN (siloed site)' : 'the firewall (core site)';
const uplinkMissing = (u) => [
  !has(u.vlanId) && 'VLAN ID',
  !has(u.name) && !has(u.vlanId) && 'name',
  !has(u.ip) && 'IP/prefix',
  !has(u.port) && 'port',
  !has(u.nextHop) && 'gateway (default route)'
].filter(Boolean);
const todo = (lines) => lines.map(l => `#   ${l}`).join('\n');

// DHCP relay servers for one switch (v2.21). settings.dhcpMode 'site' gives
// each site its own pair (settings.dhcpSites[siteId]); anything else is one
// pair for the whole district (dhcpServer1/2 - saved projects keep working).
// Only the servers entered are written; none = relay left out and commented.
export const dhcpServersFor = (switchData, settings = {}) => {
  const pair = settings.dhcpMode === 'site'
    ? ((settings.dhcpSites || {})[String(switchData.siteId)] || {})
    : { server1: settings.dhcpServer1, server2: settings.dhcpServer2 };
  return [pair.server1, pair.server2].map(v => String(v ?? '').trim()).filter(Boolean);
};

// Relay lines for one routed interface (same FE 9.4 commands as before)
const dhcpRelayCmds = (servers) => servers.length
  ? ['ip dhcp-relay', 'enable', ...servers.map(ip => `ip dhcp-relay fwd-path ${ip} enable`)].join('\n')
  : `# DHCP relay LEFT OUT in FACE (no DHCP server entered) - add later:\n${todo(['ip dhcp-relay', 'enable', 'ip dhcp-relay fwd-path <DHCP-SERVER> enable'])}`;
const uplinkIpCmds = (vlan, ip) => {
  const [a, len] = has(ip) ? ip.split('/') : [];
  return [`interface vlan ${vlan}`, `ip address ${has(ip) ? `${a} ${cidrToNetmask(len)}` : '<IP> <MASK>'}`, 'exit'];
};
const uplinkPortCmds = (vlan, port) => [
  `interface gigabitEthernet ${port}`, 'no auto-sense enable', 'exit',
  `vlan members add ${vlan} ${port}`,
  `interface gigabitEthernet ${port}`, 'encapsulation dot1q', `default-vlan-id ${vlan}`,
  'untag-port-default-vlan enable', 'no shutdown', 'exit'
];

const uplinkSkippedBlock = (s) => `
# ============================================
# Uplink to ${uplinkTowards(s.role)} - LEFT OUT in FACE
# Missing: VLAN ID, name, IP/prefix, port, gateway (default route)
# Add before going live:
${todo([`vlan create <VLAN> name <NAME> type port-mstprstp 0`, ...uplinkIpCmds('<VLAN>', ''), ...uplinkPortCmds('<VLAN>', '<PORT>'), 'ip route 0.0.0.0 0.0.0.0 <GATEWAY> weight 1'])}
# ============================================
`;

const uplinkBlock = (u) => {
  const missing = uplinkMissing(u);
  if (missing.length) return partialUplinkBlock(u, missing);
  const [ip, len] = u.ip.split('/');
  const towards = uplinkTowards(u.role);
  return `
# ============================================
# Uplink to ${towards}
# PLEASE VERIFY THE ACTUAL IP ADDRESS AND PORT BEFORE LOADING
# ============================================
vlan create ${u.vlanId} name ${u.name} type port-mstprstp 0
interface vlan ${u.vlanId}
ip address ${ip} ${cidrToNetmask(len)}
exit

interface gigabitEthernet ${u.port}
no auto-sense enable
exit
vlan members add ${u.vlanId} ${u.port}
interface gigabitEthernet ${u.port}
encapsulation dot1q
default-vlan-id ${u.vlanId}
untag-port-default-vlan enable
no shutdown
exit
`;
};

// Partial uplink: configure what's known, comment the rest (VLAN ID is
// always present here - without it the Configure step marks it skipped)
const partialUplinkBlock = (u, missing) => {
  const v = u.vlanId;
  let out = `
# ============================================
# Uplink to ${uplinkTowards(u.role)}
# PLEASE VERIFY THE ACTUAL IP ADDRESS AND PORT BEFORE LOADING
# LEFT OUT in FACE - add before going live: ${missing.join(', ')}
# ============================================
vlan create ${v} name ${u.name || (u.role === 'isp' ? 'ISP-WAN' : 'FW-Uplink')} type port-mstprstp 0
`;
  if (has(u.ip)) out += uplinkIpCmds(v, u.ip).join('\n') + '\n';
  else out += `# Uplink IP/prefix left out - add later:\n${todo(uplinkIpCmds(v, ''))}\n`;
  out += '\n';
  if (has(u.port)) out += uplinkPortCmds(v, u.port).join('\n') + '\n';
  else out += `# Uplink port left out - add later:\n${todo(uplinkPortCmds(v, '<PORT>'))}\n`;
  return out;
};

// Onboarding gateway (switchData.onboarding): rebuilds onboarding private
// VLAN 4048/4049 on I-SID 15999999 with an IP so new switches get DHCP and
// find Site Engine (FE 9.4 UG p.23, p.101-102; CmdRef p.375, p.580, p.733,
// p.736, p.1944). One per fabric - the Configure step decides which cores.
const onboardingBlock = (o, servers) => {
  const [ip, len] = o.ip.split('/');
  const mask = cidrToNetmask(len);
  const network = ip.split('.').map((oct, i) => parseInt(oct) & parseInt(mask.split('.')[i])).join('.');
  return `
# ============================================
# Onboarding gateway (VLAN 4048 / I-SID 15999999)
# New switches get DHCP here, reach Site Engine, and Site Engine pushes
# their final IP configuration. One onboarding gateway per fabric.
# DHCP server: add a scope for ${network}/${len}
# ============================================
no mgmt dhcp-client
no mgmt vlan
no auto-sense onboarding i-sid
no vlan 4048
vlan create 4048 name onboarding-vlan type pvlan-mstprstp 0 secondary 4049
vlan i-sid 4048 15999999
interface vlan 4048
ip address ${ip} ${mask}
${dhcpRelayCmds(servers)}
mgmt enable
exit

auto-sense onboarding i-sid 15999999
`;
};

// Routing toward the ISP on a siloed site (settings.ispRouting, one setting
// per district, chosen on the Configure step). Only for a core whose uplink
// faces the ISP. Claudio's rules (2026-12-02): None -> static default only;
// Static -> static default + listed routes; OSPF/RIP/BGP -> everything comes
// from the protocol, no static default. Ticked VLAN subnets are injected into
// the protocol; the management CLIP is redistributed (route-map limited to
// the /32) so Site Engine can reach the switch across the ISP.
// FE 9.4 sources:
//   OSPF  CmdRef p.643 (router ospf), p.891 (router-id), p.863 (area),
//         p.867 (as-boundary-router), p.890 (redistribute direct),
//         p.1877-1883 (ip ospf area/enable/network/digest-key/primary-digest-key/
//         authentication-type), UG p.2786-2788 (order, digest key first)
//   RIP   CmdRef p.644 (router rip enable), p.1893-1898 (ip rip enable,
//         default-listen, supply, send/receive version), UG p.3158-3159
//   BGP   CmdRef p.640 (router bgp <as> enable), p.38-53 (neighbor, remote-as,
//         MD5-authentication, password, enable, network), p.67 (router-id),
//         p.55 (redistribute direct), UG p.574-589
//   CLIP  UG p.154 (redistribute CLIP Management Instance), CmdRef p.1154
//         (route-map / match network), ip prefix-list, p.1182-1190 (apply)
const routedVlansFor = (switchData, settings) => {
  if (settings.segmentedVrf && settings.segmentedVrf.enabled) return []; // VLANs live in the VRF, not the GRT
  return (switchData.vlans || []).flatMap(vlan => {
    if (switchData.routedAccess && !vlan.closet) return [];
    const subnet = vlan.subnet;
    if (!subnet || String(subnet).toLowerCase() === 'nan') return [];
    const [network, cidr] = String(subnet).split('/');
    if (!network || !cidr) return [];
    const mask = cidrToNetmask(cidr);
    const net = network.split('.').map((o, i) => parseInt(o) & parseInt(mask.split('.')[i])).join('.');
    return [{ vlanId: vlan.vlanId, name: vlan.vlanName, network: net, prefix: cidr, mask }];
  });
};

const ispFacing = (switchData) =>
  (switchData.uplink && switchData.uplink.role === 'isp') || (switchData.uplinkSkipped && switchData.uplinkSkipped.role === 'isp');

export const usesDynamicIspRouting = (switchData, settings = {}) =>
  !!(ispFacing(switchData) && settings.ispRouting
    && ['ospf', 'rip', 'bgp'].includes(settings.ispRouting.protocol));

// What the chosen protocol still needs from a partial / left-out uplink
const ispRoutingBlockedBy = (u, r) => {
  if (!u) return 'the uplink was left out';
  const need = [!has(u.ip) && 'IP/prefix'];
  if (r.protocol === 'bgp' && !has(r.bgpNeighbor)) need.push(!has(u.nextHop) && 'gateway (the BGP neighbor)');
  const miss = need.filter(Boolean);
  return miss.length ? `the uplink ${miss.join(' and ')} ${miss.length > 1 ? 'were' : 'was'} left out` : null;
};

const ispRoutingBlock = (switchData, settings, clipIp) => {
  const r = settings.ispRouting;
  const u = switchData.uplink;
  if (!r || !ispFacing(switchData)) return '';
  if (r.protocol === 'static') {
    const rows = (r.staticRoutes || []).filter(x => x.prefix);
    if (!rows.length) return '';
    return `
# ============================================
# Static routes toward the ISP
# ============================================
${rows.map(x => {
  const [net, len] = x.prefix.split('/');
  const nh = x.nextHop || (u && u.nextHop);
  return nh ? `ip route ${net} ${cidrToNetmask(len)} ${nh} weight 1` : `# ip route ${net} ${cidrToNetmask(len)} <GATEWAY> weight 1   (uplink gateway left out in FACE)`;
}).join('\n')}

`;
  }
  if (!['ospf', 'rip', 'bgp'].includes(r.protocol)) return '';

  const blocked = ispRoutingBlockedBy(u, r);
  if (blocked) {
    return `
# ============================================
# Routing toward the ISP - ${r.protocol.toUpperCase()} - LEFT OUT: ${blocked}
# Add the uplink first, then regenerate this switch in FACE to get the
# ${r.protocol.toUpperCase()} configuration (or add it by hand).
# ============================================

`;
  }

  const adv = routedVlansFor(switchData, settings).filter(v => !(r.advertise && r.advertise[v.vlanId] === false));
  const notAdv = routedVlansFor(switchData, settings).filter(v => r.advertise && r.advertise[v.vlanId] === false);
  const advNote = `# Advertised VLAN subnets: ${adv.length ? adv.map(v => `${v.vlanId} (${v.network}/${v.prefix})`).join(', ') : 'none'}`
    + (notAdv.length ? `\n# Not advertised: VLAN ${notAdv.map(v => v.vlanId).join(', ')}` : '');
  const clipPolicy = `
# Management CLIP ${clipIp}/32 - redistributed so Site Engine can reach it
# across the ISP (the route-map keeps every other direct route out)
ip prefix-list MGMT-CLIP ${clipIp}/32
route-map MGMT-CLIP 1
permit
match network MGMT-CLIP
enable
exit
`;
  let out = `
# ============================================
# Routing toward the ISP - ${r.protocol.toUpperCase()} (no static default route; the ISP supplies the routes)
# PLEASE CONFIRM THE PROTOCOL SETTINGS WITH THE ISP BEFORE LOADING
${advNote}
# ============================================
`;

  if (r.protocol === 'ospf') {
    const area = r.ospfArea || '0.0.0.0';
    out += clipPolicy + `
router ospf
router-id ${clipIp}
as-boundary-router enable
${area !== '0.0.0.0' ? `area ${area}\n` : ''}redistribute direct
redistribute direct route-map MGMT-CLIP
redistribute direct enable
exit
router ospf enable

# Uplink to the ISP - OSPF neighbor${r.md5 ? ', MD5 authentication' : ''}
interface vlan ${u.vlanId}
ip ospf area ${area}
${r.md5 ? `ip ospf digest-key ${r.md5KeyId} key ${r.md5Key}
ip ospf primary-digest-key ${r.md5KeyId}
ip ospf authentication-type message-digest
` : ''}ip ospf enable
exit
`;
    adv.forEach(v => {
      out += `
interface vlan ${v.vlanId}
ip ospf area ${area}
ip ospf network passive
ip ospf enable
exit
`;
    });
    out += '\nip ospf apply redistribute direct\n\n';
  }

  if (r.protocol === 'rip') {
    out += clipPolicy + `
router rip
redistribute direct
redistribute direct route-map MGMT-CLIP
redistribute direct enable
exit
router rip enable

# Uplink to the ISP - RIPv2, accept the ISP default route
interface vlan ${u.vlanId}
ip rip send version rip2
ip rip receive version rip2
ip rip default-listen enable
ip rip enable
exit
`;
    // RIP on the VLAN puts its subnet in RIP; no supply = no updates sent
    // toward the users (the passive-interface equivalent)
    adv.forEach(v => {
      out += `
interface vlan ${v.vlanId}
no ip rip supply enable
ip rip enable
exit
`;
    });
    out += '\nip rip apply redistribute direct\n\n';
  }

  if (r.protocol === 'bgp') {
    const localAs = r.asPerSite ? String(Number(r.localAs) + Number(switchData.siteId || 0)) : String(r.localAs);
    const nbr = r.bgpNeighbor || u.nextHop;
    const fourByte = Number(localAs) > 65535 || Number(r.remoteAs) > 65535;
    out += clipPolicy + `
${fourByte ? 'router bgp as-4-byte enable\n' : ''}router bgp ${localAs} enable
router bgp
router-id ${clipIp}
neighbor ${nbr}
neighbor ${nbr} remote-as ${r.remoteAs}
${r.md5 ? `neighbor ${nbr} MD5-authentication enable
neighbor password ${nbr} ${r.md5Key}
` : ''}neighbor ${nbr} enable
${adv.map(v => `network ${v.network}/${v.prefix}`).join('\n')}${adv.length ? '\n' : ''}redistribute direct
redistribute direct route-map MGMT-CLIP
redistribute direct enable
exit

ip bgp apply redistribute direct

`;
  }
  return out;
};

export const generateL3Config = (switchData, settings = {}) => {
  const siteId = switchData.siteId;
  const switchName = switchData.name;
  const isidPrefix = switchData.isidPrefix;
  // Routed-closet designs carry a real per-switch loopback (from the Ports
  // column); it becomes the CLIP. Site-wide designs keep the legacy scheme.
  const mgmtClipIp = switchData.loopback
    ? `${switchData.loopback}/32`
    : `${siteId}.1.1.1/32`;
  
  // Use user input or default to 0.0.0.0
  const defaultGateway = settings.l3DefaultGateway || '0.0.0.0';
  const gatewayEnabled = settings.l3DefaultGateway ? 'yes' : 'no';
  
  let config = `# ============================================
# Switch: ${switchName}
# SiteID: ${siteId}
# Layer 3 Distribution Switch
# Generated: ${new Date().toISOString()}
${configCreditLine()}
# ============================================

enable
configure terminal

prompt ${switchName}
${bannerBlock(switchData, settings)}
`;
  config += mgmtAccessBlock(settings);

  // Build VLAN creation commands
  const vlansToConfig = switchData.vlans || [];
  
  config += '# Create VLANs\n';
  vlansToConfig.forEach(vlan => {
    const vlanId = vlan.vlanId;
    const vlanName = vlan.vlanName;
    config += `vlan create ${vlanId} name ${vlanName} type port-mstprstp 0\n`;
  });
  
  // I-SID mappings
  config += '\n# Map VLANs to I-SIDs\n';
  vlansToConfig.forEach(vlan => {
    config += `vlan i-sid ${vlan.vlanId} ${vlan.isid}\n`;
  });
  
 // I-SID names
  config += '\n# I-SID Names\n';
  vlansToConfig.forEach(vlan => {
    config += `i-sid name ${vlan.isid} ${vlan.isidName}\n`;
  });
  
  // Segmented VRF (Fabric Engine 9.4+, from the intake wizard).
  // Member interfaces get a trust class: trusted (default), untrusted, or
  // unrestricted (the FW link). Syntax per the Segmented VRF reference decks.
  const segVrf = settings.segmentedVrf && settings.segmentedVrf.enabled ? settings.segmentedVrf : null;
  const vrfClassFor = (vlan) => {
    if (!segVrf) return null;
    const cls = (segVrf.classes || {})[vlan.vlanId];
    return cls === 'untrusted' ? 'untrusted' : 'trusted';
  };

  if (segVrf) {
    const isidBase = 3000000 + (parseInt(segVrf.vrfId) || 10) * 10;
    config += `# Segmented VRF (Fabric Engine 9.4+) - Premier license required
ip vrf ${segVrf.vrfName} vrfid ${segVrf.vrfId}
router vrf ${segVrf.vrfName}
segmented
ipvpn
i-sid ${isidBase}
i-sid ${isidBase + 1} untrusted
i-sid ${isidBase + 2} unrestricted
ipvpn enable
isis redistribute direct
isis redistribute direct enable
exit
isis apply redistribute direct vrf ${segVrf.vrfName}

`;
  }

  // VLAN interfaces with DHCP relay.
  // Routed-access switches (York-style closet routing) only route their own
  // closet's VLANs - site-wide VLANs (e.g. wireless L2 VSNs) stay L2-only
  // here, because their gateway lives elsewhere. Giving every closet an IP
  // on a shared subnet would create district-wide duplicate addresses.
  const l2OnlyVlans = [];
  const dhcpServers = dhcpServersFor(switchData, settings);
  config += '\n# Configure VLAN Interfaces\n';
  if (!dhcpServers.length) {
    config += `# ============================================
# DHCP relay LEFT OUT in FACE - no DHCP server was entered${settings.dhcpMode === 'site' ? ` for site ${siteId}` : ''}.
# Each VLAN interface below carries the commented relay commands: add the
# server IP(s) before clients need DHCP.
# ============================================
`;
  }
  vlansToConfig.forEach(vlan => {
    if (switchData.routedAccess && !vlan.closet) {
      l2OnlyVlans.push(vlan.vlanId);
      return;
    }
    const subnet = vlan.subnet;
    if (subnet && subnet !== 'NaN' && subnet.toLowerCase() !== 'nan') {
      const [network, cidr] = subnet.split('/');
      if (network && cidr) {
        const octets = network.split('.');
        const netmask = cidrToNetmask(cidr);
        const gatewayIp = `${octets[0]}.${octets[1]}.${octets[2]}.1`;
        
        const vrfLine = segVrf ? `vrf ${segVrf.vrfName}${vrfClassFor(vlan) === 'untrusted' ? ' untrusted' : ''}\n` : '';
        config += `
interface vlan ${vlan.vlanId}
${vrfLine}ip address ${gatewayIp} ${netmask}
${settings.enableSpbMulticast === false ? '' : 'ip spb-multicast enable\n'}ip igmp upnp-filter
${dhcpRelayCmds(dhcpServers)}
exit
`;
      }
    }
  });

  if (l2OnlyVlans.length > 0) {
    config += `\n# Site-wide L2 VSNs carried without IP on this switch: VLAN ${l2OnlyVlans.join(', ')}\n`;
  }

  // IP Multicast over Fabric Connect requires the global SPBM enable
  // (default is disabled - FE 9.4 Cmd Ref: spbm <1-100> multicast enable).
  // Only emitted when the user explicitly enabled multicast; legacy
  // projects (flag absent) keep their historical output untouched.
  if (settings.enableSpbMulticast === true) {
    config += `
# IP Multicast over Fabric Connect - global enable (SPBM instance 1)
router isis
spbm 1 multicast enable
exit
`;
  }

  // Segmented VRF firewall link: the UNRESTRICTED path (L3 core <-> FW).
  // All inter-VLAN traffic the fabric denies is hairpinned through here.
  if (segVrf && segVrf.fwVlanId) {
    const fwPrefix = (segVrf.fwSubnet || '').split('/')[1] || '24';
    const fwIsid = parseInt(`2${String(siteId).padStart(2, "0")}${String(segVrf.fwVlanId).padStart(4, "0")}`);
    config += `
# Firewall link (Segmented VRF unrestricted path)
vlan create ${segVrf.fwVlanId} name FW-Link type port-mstprstp 0
vlan i-sid ${segVrf.fwVlanId} ${fwIsid}
interface vlan ${segVrf.fwVlanId}
vrf ${segVrf.vrfName} unrestricted
ip address ${segVrf.switchIp} ${cidrToNetmask(fwPrefix)}
exit

# Default route inside the VRF - towards the firewall
router vrf ${segVrf.vrfName}
ip route 0.0.0.0 0.0.0.0 ${segVrf.fwIp} weight 1
exit

`;
  }

  // Fabric Extend (FE-IP over an ISP) - FE 9.4 UG p.1316-1319, CmdRef
  // p.135/572/765. Joins this site's core into ONE SPB fabric with the other
  // sites; migrating to dark fiber later = Auto-sense forms the fiber NNI by
  // itself (UG p.72), then remove the logical-intf. Tunnel source is the ISP brouter port IP on
  // the GRT, kept separate from any IP-Shortcuts ip-source-address (UG p.1316).
  // Host routes (not a default) steer only tunnel endpoints to the ISP.
  const fe = switchData.fabricExtend;
  if (fe && Array.isArray(fe.tunnels) && fe.tunnels.length > 0) {
    const tunnelSrc = fe.wanIp.split('/')[0];
    config += `
# ============================================
# Fabric Extend (FE-IP) - ${fe.hub ? 'HUB' : 'remote site'}, ${fe.tunnels.length} tunnel${fe.tunnels.length === 1 ? '' : 's'} across the ISP
# MTU: confirm the end-to-end path MTU with the ISP before cutover - the
# tunnel adds overhead on top of customer frames (system MTU default 1950).
# Have the ISP raise the path MTU to fit; the logical-intf IS-IS MTU
# (default 1600, range 750-1600) only covers IS-IS packets (UG p.1312).
# Dark fiber later: Auto-sense brings the fiber up as a fabric link on its
# own; then retire the tunnel: ${fe.tunnels.map(t => `no logical-intf isis ${t.id}`).join(' / ')} (CmdRef p.573)
# ============================================
# ISP hand-off (tunnel underlay)
interface gigabitEthernet ${fe.wanPort}
brouter port ${fe.wanPort} vlan ${fe.brouterVlan} subnet ${fe.wanIp} name ISP-WAN
no shutdown
exit

# Reach remote tunnel endpoints through the ISP
${fe.tunnels.map(t => `ip route ${t.destIp} 255.255.255.255 ${fe.ispGw} weight 1`).join('\n')}

# FE tunnel source
router isis
ip-tunnel-source-address ${tunnelSrc}
exit

# FE-IP logical IS-IS interfaces
${fe.tunnels.map(t => `logical-intf isis ${t.id} dest-ip ${t.destIp} name ${t.name}
isis
isis spbm 1
isis enable
exit`).join('\n')}

`;
  }

  if (switchData.uplink) config += uplinkBlock(switchData.uplink);
  else if (switchData.uplinkSkipped) config += uplinkSkippedBlock(switchData.uplinkSkipped);
  if (switchData.onboarding) config += onboardingBlock(switchData.onboarding, dhcpServers);

  // Management clip
  config += `
# Management CLIP
no mgmt clip
mgmt clip
ip add ${mgmtClipIp}
enable
exit

`;

  config += ispRoutingBlock(switchData, settings, mgmtClipIp.split('/')[0]);

  // Default route (only if provided). OSPF/RIP/BGP toward the ISP means the
  // ISP supplies every route, so no static default (Claudio, 2026-12-02).
  if (usesDynamicIspRouting(switchData, settings)) {
    const proto = settings.ispRouting.protocol.toUpperCase();
    config += ispRoutingBlockedBy(switchData.uplink, settings.ispRouting)
      ? `# Default Route - none yet: ${proto} supplies it once the uplink and ${proto} are added (no static default)

`
      : `# Default Route - learned from ${proto} (no static default)

`;
  } else if (gatewayEnabled === 'yes') {
    config += `# Default Route
ip route 0.0.0.0 0.0.0.0 ${defaultGateway} weight 1

`;
  } else if (switchData.uplinkSkipped && !switchData.uplink) {
    config += `# Default Route - NOT CONFIGURED: the uplink was left out in FACE
# ip route 0.0.0.0 0.0.0.0 <GATEWAY> weight 1

`;
  } else if (switchData.uplink && !has(switchData.uplink.nextHop)) {
    config += `# Default Route - NOT CONFIGURED: the uplink gateway was left out in FACE
# ip route 0.0.0.0 0.0.0.0 <GATEWAY> weight 1

`;
  } else if (switchData.uplink) {
    config += `# Default Route - via the ${switchData.uplink.role === 'isp' ? 'ISP' : 'firewall'} uplink
ip route 0.0.0.0 0.0.0.0 ${switchData.uplink.nextHop} weight 1

`;
  } else {
    config += `# Default Route - NOT CONFIGURED (bypass enabled)
# ip route 0.0.0.0 0.0.0.0 <ISP_GATEWAY> weight 1

`;
  }

  // Auto-sense commands (only once!)
  if (switchData.autoSenseCommands && switchData.autoSenseCommands.length > 0) {
    // Camera FA line only when the camera vendor supports Fabric Attach
    // (Verkada, Axis >=12.0, i-PRO). Absent flag keeps legacy behavior.
    const asCmds = switchData.autoSenseCommands.filter(
      cmd => !(settings.cameraFaCapable === false && cmd.type === 'camera')
    );
    if (asCmds.length > 0) {
      config += '# Auto-Sense Device Type Handling\n';
      asCmds.forEach(cmd => {
        config += cmd.command + '\n';
      });
    }
  }
  
  config += `
save config
`;
  
  return config;
};

export const generateL2Config = (switchData, settings = {}) => {
  const switchName = switchData.name;
  const siteId = switchData.siteId;
  const isidPrefix = switchData.isidPrefix;
  const location = switchData.location || 'Unknown Location';
  
  // Use M3 default gateway from Excel
  const l2DefaultGateway = switchData.l2DefaultGateway || '10.0.0.254';
  
  let config = `# ============================================
# Switch: ${switchName}
# SiteID: ${siteId}
# Layer 2 Access Switch
# Generated: ${new Date().toISOString()}
${configCreditLine()}
# ============================================

enable
configure terminal

prompt ${switchName}
${bannerBlock(switchData, settings)}
`;
  config += mgmtAccessBlock(settings);

  // Get management VLAN info - use MgmtVLAN column (Column Q) directly
  const vlansToConfig = switchData.vlans || [];
  // Extreme wireless: SSID VLANs ride Fabric Attach — the APs signal them,
  // so they are NOT configured statically on L2 access switches. A VLAN is
  // an SSID VLAN via the wizard flag (v.ssid) or the Configure-step picker
  // (settings.ssidVlanIds), so Excel/template projects get this too.
  const skipSsid = settings.extremeWireless === true;
  const mgmtVlanId = switchData.mgmtVlan ? parseInt(switchData.mgmtVlan) : 8; // Default to 8 if not specified
  const pickedSsid = new Set(settings.ssidVlanIds || []);
  // The mgmt VLAN can never be an SSID VLAN - the switch needs it to exist
  const isSsid = (v) => v.vlanId !== mgmtVlanId && (!!v.ssid || pickedSsid.has(v.vlanId));
  const l2Vlans = vlansToConfig.filter(v => !(skipSsid && isSsid(v)));
  const ssidSkipped = vlansToConfig.filter(v => skipSsid && isSsid(v));
  
  // Mgmt IP / prefix / gateway - shared with mgmt.csv, the Site Engine CSV
  // and the validator (mgmtAddressing.js) so they always agree. Gateway =
  // the mgmt VLAN's SVI on the L3 core (first three octets + .1).
  const addr = mgmtAddressFor({ ...switchData, mgmtVlan: mgmtVlanId });
  const mgmtIp = addr.ip || '10.0.0.1';
  const mgmtGateway = addr.gateway;
  const mgmtPrefix = addr.prefix;
  if (!addr.ip) console.log(`DEBUG L2 ${switchData.name}: Using default mgmt config for VLAN ${mgmtVlanId}`);
  
  // Create VLANs
  config += '# Create VLANs\n';
  if (ssidSkipped.length > 0) {
    config += `# SSID VLANs ${ssidSkipped.map(v => v.vlanId).join(', ')} omitted - delivered by Fabric Attach (Extreme wireless)\n`;
  }
  l2Vlans.forEach(vlan => {
    config += `vlan create ${vlan.vlanId} name ${vlan.vlanName} type port-mstprstp 0\n`;
  });

  // I-SID mappings
  config += '\n# Map VLANs to I-SIDs\n';
  l2Vlans.forEach(vlan => {
    config += `vlan i-sid ${vlan.vlanId} ${vlan.isid}\n`;
  });

 // I-SID names
  config += '\n# I-SID Names\n';
  l2Vlans.forEach(vlan => {
    config += `i-sid name ${vlan.isid} ${vlan.isidName}\n`;
  });

  // IP Multicast config-lite (FE 9.4 User Guide p.1953/1964): the L2 edge
  // joins ROUTED SPB multicast - the same mode as the L3 core's SVIs - with
  // no IP address on the VLAN. mvpn-isid 0 = GRT scope (FACE designs route
  // in the GRT; an L3VSN design would use that VSN's I-SID instead). This
  // replaces per-VLAN igmp snooping, which is bridged-mode and whose 0.0.0.0
  // querier would fight the L3 core's querier. No routed-spb-querier-addr
  // per design decision. The global SPBM enable is still required.
  if (settings.enableSpbMulticast === true) {
    config += `
# IP Multicast over Fabric Connect - global enable (SPBM instance 1)
router isis
spbm 1 multicast enable
exit

# IP Multicast config-lite per C-VLAN (routed SPB multicast, GRT scope)
`;
    l2Vlans.forEach(vlan => {
      config += `interface vlan ${vlan.vlanId}
mvpn-isid 0
ip spb-multicast enable
exit
`;
    });
  }

 // Next hop: the mgmt subnet's gateway. Only without a mgmt subnet fall
  // back to the legacy 10.{SiteID}.{MgmtVLAN}.1 scheme - which only forms an
  // address when the VLAN ID fits in an octet (VLAN 1024 -> 10.24.1024.1
  // was the bug), else the sheet's DefaultGateway.
  const dynamicL2Gateway = mgmtGateway
    || (mgmtVlanId <= 255 ? `10.${siteId}.${mgmtVlanId}.1` : l2DefaultGateway);
  
  // Management configuration (using dynamic gateway based on site and mgmt vlan)
  config += `
# Management Configuration
no mgmt vlan
mgmt vlan ${mgmtVlanId}
ip add ${mgmtIp}/${mgmtPrefix}
ip route 0.0.0.0 0.0.0.0 next-hop ${dynamicL2Gateway} weight 1
enable
exit

`;

  // Auto-sense commands (only once!)
  if (switchData.autoSenseCommands && switchData.autoSenseCommands.length > 0) {
    // Camera FA line only when the camera vendor supports Fabric Attach
    // (Verkada, Axis >=12.0, i-PRO). Absent flag keeps legacy behavior.
    const asCmds = switchData.autoSenseCommands.filter(
      cmd => !(settings.cameraFaCapable === false && cmd.type === 'camera')
    );
    if (asCmds.length > 0) {
      config += '# Auto-Sense Device Type Handling\n';
      asCmds.forEach(cmd => {
        config += cmd.command + '\n';
      });
    }
  }
  
  config += `
save config
`;
  
  return config;
};

const cidrToNetmask = (cidr) => {
  const num = parseInt(cidr);
  if (num === 0) return '0.0.0.0'; // JS shifts mod 32: << 32 would give /32
  const mask = (0xffffffff << (32 - num)) >>> 0;
  return [
    (mask >>> 24) & 0xff,
    (mask >>> 16) & 0xff,
    (mask >>> 8) & 0xff,
    mask & 0xff
  ].join('.');
};