// SheetJS 0.20 (official build from cdn.sheetjs.com - the npm copy stopped at
// the vulnerable 0.18.5). Its ESM build needs the fs module handed in for readFile.
import * as XLSX from 'xlsx';
import * as fs from 'fs';
XLSX.set_fs(fs);
import { sanitizeInput } from '../middleware/validation.js';

const workbookToSheets = (workbook) => {
  const sheets = {};

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
    sheets[sheetName] = data;
  }

  return sheets;
};

export const parseExcelFile = (filePath) => {
  try {
    return workbookToSheets(XLSX.readFile(filePath));
  } catch (error) {
    throw new Error(`Failed to parse Excel file: ${error.message}`);
  }
};

export const parseExcelBuffer = (buffer) => {
  try {
    return workbookToSheets(XLSX.read(buffer, { type: 'buffer' }));
  } catch (error) {
    throw new Error(`Failed to parse Excel file: ${error.message}`);
  }
};

// Detect leftover example rows from the FACE template and blank them out
// so they never reach parsing or validation. Fingerprint: the template's
// example rows carry Location "LINCOLN HIGH SCHOOL" + DistrictName
// "DEMO DISTRICT" in locked cells, so no real customer data can match.
// Rows are replaced with {} (not removed) so Excel row numbers stay
// accurate in issue messages. Returns how many rows were ignored.
export const stripTemplateExampleRows = (excelSheets) => {
  let stripped = 0;

  for (const [sheetName, rows] of Object.entries(excelSheets)) {
    excelSheets[sheetName] = rows.map(row => {
      const location = row['Location']?.toString().trim().toUpperCase();
      const district = row['DistrictName']?.toString().trim().toUpperCase();
      if (location === 'LINCOLN HIGH SCHOOL' && district === 'DEMO DISTRICT') {
        stripped++;
        return {};
      }
      return row;
    });
  }

  return stripped;
};

// Trimmed string value of a column ('' when absent)
const cell = (row, key) => (row[key] ?? '').toString().trim();

// "DHCP Mode" column: Central / Per site (forgiving about spelling)
const dhcpModeOf = (v) => {
  const t = String(v || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (['central', 'centralized', 'district'].includes(t)) return 'central';
  if (['persite', 'site', 'local'].includes(t)) return 'site';
  return '';
};

// Scan raw rows and report precise, human-readable data problems.
// Row numbers are Excel row numbers (header is row 1, data starts at row 2).
export const collectRowIssues = (excelSheets) => {
  const issues = [];
  const cidrPattern = /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/;
  const ipPattern = /^\d{1,3}(\.\d{1,3}){3}$/;
  const seenIsids = new Map(); // isid -> first "sheet row" reference

  for (const [sheetName, rows] of Object.entries(excelSheets)) {
    rows.forEach((row, index) => {
      const excelRow = index + 2;
      const where = `${sheetName} row ${excelRow}`;

      const edgeVlan = row['Edge Vlans'];
      const vlanName = row['Name']?.toString().trim();
      const subnet = row['Subnet']?.toString().trim();
      const isid = row['Layer 2 VSN I-SID'] || row['Layer 3 VSN I-SID (VRF)'];
      const switchName = row['SwitchName']?.toString().trim();
      const switchType = row['SwitchType']?.toString().trim().toUpperCase();
      const gateway = row['DefaultGateway']?.toString().trim();

      // VLAN row checks
      if (edgeVlan) {
        const vlanId = parseInt(edgeVlan);
        if (isNaN(vlanId) || vlanId < 1 || vlanId > 4094) {
          issues.push(`${where}: VLAN ID "${edgeVlan}" is not valid (must be 1-4094)`);
        }
        if (!vlanName) {
          issues.push(`${where}: VLAN ${edgeVlan} skipped — missing Name`);
        }
        if (!isid) {
          issues.push(`${where}: VLAN ${edgeVlan} skipped — missing I-SID`);
        } else {
          const isidNum = parseInt(isid);
          if (isNaN(isidNum) || isidNum < 4096 || isidNum > 16777215) {
            issues.push(`${where}: I-SID "${isid}" is out of range (must be 4096-16777215)`);
          } else if (seenIsids.has(isidNum)) {
            issues.push(`${where}: I-SID ${isidNum} already used at ${seenIsids.get(isidNum)} — I-SIDs must be unique across the fabric`);
          } else {
            seenIsids.set(isidNum, where);
          }
        }
        if (subnet && !cidrPattern.test(subnet)) {
          issues.push(`${where}: Subnet "${subnet}" is not CIDR format (e.g. 10.1.8.0/24)`);
        }
      }

      // Switch row checks
      if (switchName && !switchName.includes('SwitchName')) {
        if (!switchType) {
          issues.push(`${where}: Switch "${switchName}" is missing SwitchType (L2 or L3)`);
        } else if (!['L2', 'L3'].includes(switchType)) {
          issues.push(`${where}: Switch "${switchName}" has SwitchType "${switchType}" — must be L2 or L3`);
        }
        if (!row['SiteID']) {
          issues.push(`${where}: Switch "${switchName}" is missing SiteID`);
        }
        if (gateway && !ipPattern.test(gateway)) {
          issues.push(`${where}: DefaultGateway "${gateway}" is not a valid IP address`);
        }
        const upVlan = cell(row, 'Uplink VLAN');
        const upAny = ['Uplink VLAN', 'Uplink Name', 'Uplink IP', 'Uplink Port', 'Uplink Gateway'].some(c => cell(row, c));
        if (upAny) {
          const upIp = cell(row, 'Uplink IP');
          const upGw = cell(row, 'Uplink Gateway');
          if (switchType && switchType !== 'L3') {
            issues.push(`${where}: Uplink columns are only used on the L3 core's row - ignored on "${switchName}"`);
          } else {
            // Partly filled rows are fine: the Configure step shows what's
            // missing and the config comments whatever is left out
            if (upVlan && (isNaN(parseInt(upVlan)) || parseInt(upVlan) < 2 || parseInt(upVlan) > 4059)) {
              issues.push(`${where}: Uplink VLAN "${upVlan}" is not valid (must be 2-4059)`);
            }
            if (upIp && !cidrPattern.test(upIp)) {
              issues.push(`${where}: Uplink IP "${upIp}" is not CIDR format (e.g. 10.254.253.42/24)`);
            }
            if (upGw && !ipPattern.test(upGw)) {
              issues.push(`${where}: Uplink Gateway "${upGw}" is not a valid IP address`);
            }
          }
        }
        // DHCP columns (v2.21, optional, on the L3 core's row)
        const dMode = cell(row, 'DHCP Mode');
        const dhcpAny = dMode || cell(row, 'DHCP Server 1') || cell(row, 'DHCP Server 2');
        if (dhcpAny) {
          if (switchType && switchType !== 'L3') {
            issues.push(`${where}: DHCP columns are only used on the L3 core's row - ignored on "${switchName}"`);
          } else {
            if (dMode && !dhcpModeOf(dMode)) {
              issues.push(`${where}: DHCP Mode "${dMode}" is not valid (Central or Per site)`);
            }
            ['DHCP Server 1', 'DHCP Server 2'].forEach(c => {
              const v = cell(row, c);
              if (v && !ipPattern.test(v)) issues.push(`${where}: ${c} "${v}" is not a valid IP address`);
            });
          }
        }
      }
    });
  }

  return issues;
};

const normalizeDeviceType = (deviceType) => {
  if (!deviceType) return null;
  
  const normalized = deviceType.toLowerCase().trim();
  
  if (['data', 'wire', 'wired', 'users', 'workstations', 'computers'].includes(normalized)) {
    return 'data';
  }
  
  if (['voice', 'voip', 'phone', 'ipphone', 'telephone'].includes(normalized)) {
    return 'voice';
  }
  
  if (['ap', 'wap', 'wifi', 'wireless', 'apmgmt', 'ap-mgmt', 'apmanagement'].includes(normalized)) {
    return 'ap';
  }
  
  if (['camera', 'security', 'cctv', 'cameras', 'surveillance'].includes(normalized)) {
    return 'camera';
  }
  
  return null;
};

export const extractNetworkData = (excelSheets) => {
  const switches = new Map();
  const siteVlans = new Map();
  const siteDeviceTypes = new Map();
  let l2DefaultGateway = '10.0.0.254';
  let rowCounter = 0;
  
  const allRows = [];
  for (const [sheetName, rows] of Object.entries(excelSheets)) {
    if (rows.length > 2 && rows[2]['DefaultGateway']) {
      const m3Gateway = rows[2]['DefaultGateway'].toString().trim();
      if (m3Gateway && m3Gateway !== '' && m3Gateway.toLowerCase() !== 'nan') {
        l2DefaultGateway = m3Gateway;
      }
    }
    
    rows.forEach((row, index) => {
      allRows.push({ row, sheetName, rowIndex: index });
    });
  }
  
  // ===== FIRST PASS: Collect ALL VLAN entries from Column E (Edge Vlans) =====
  // No dedupe yet - routed-access detection below decides how to dedupe.
let lastKnownSiteId = null;
const siteVlanEntries = new Map();

allRows.forEach(({ row }) => {
  // Direct VLAN extraction from Column E
  const edgeVlan = row['Edge Vlans'];  // Column E
  const vlanName = sanitizeInput(row['Name']?.toString() || '');  // Column F
  const subnet = sanitizeInput(row['Subnet']?.toString() || '');  // Column G
  let siteId = row['SiteID'];  // Column P
  const layerISID = row['Layer 2 VSN I-SID'] || row['Layer 3 VSN I-SID (VRF)'];  // Column I or K
  const isidName = sanitizeInput(row['I-SID Name']?.toString() || '');  // Column J
  const deviceType = row['DeviceType'];  // Column H
  const normalizedType = normalizeDeviceType(deviceType);
  const rowCloset = sanitizeInput(row['Closet']?.toString() || '').trim();  // Column S

  // If siteId is missing, inherit from previous row
  if (!siteId && lastKnownSiteId) {
    siteId = lastKnownSiteId;
  }

  // Track siteId for next row
  if (siteId) {
    lastKnownSiteId = siteId;
  }

  // Simple check: if Column E (Edge Vlans) has data, it's a VLAN row
  if (edgeVlan && vlanName && siteId && layerISID) {
    if (!siteVlanEntries.has(siteId)) {
      siteVlanEntries.set(siteId, []);
    }

    const vlanId = parseInt(edgeVlan);
    siteVlanEntries.get(siteId).push({
      vlanId: vlanId,
      vlanName: vlanName,
      subnet: subnet,
      isid: parseInt(layerISID),
      isidName: isidName,
      deviceType: normalizedType,
      closet: rowCloset
    });

    // Track device types (site-wide auto-sense; first per type wins)
    if (normalizedType) {
      if (!siteDeviceTypes.has(siteId)) {
        siteDeviceTypes.set(siteId, {});
      }

      const typeMap = siteDeviceTypes.get(siteId);
      if (!typeMap[normalizedType]) {
        typeMap[normalizedType] = {
          isid: parseInt(layerISID),
          vlanId: vlanId,
          vlanName: vlanName
        };
      }
    }
  }
});

// ===== ROUTED-ACCESS DETECTION + DEDUPE =====
// The common case (site-wide VLANs, e.g. Franklin) never repeats a VLAN ID
// within a site, and dedupes by VLAN ID exactly as before. A site switches
// to "routed access" (York-style closet-level routing) ONLY when the same
// VLAN ID appears with 2+ different closets AND 2+ different subnets -
// then VLANs are kept per (vlanId, closet) pair instead.
const siteRouted = new Map();
siteVlanEntries.forEach((entries, siteId) => {
  const byVlan = new Map();
  entries.forEach(e => {
    if (!byVlan.has(e.vlanId)) byVlan.set(e.vlanId, { closets: new Set(), subnets: new Set() });
    const rec = byVlan.get(e.vlanId);
    if (e.closet) rec.closets.add(e.closet.toUpperCase());
    if (e.subnet) rec.subnets.add(e.subnet);
  });
  const routed = [...byVlan.values()].some(rec => rec.closets.size >= 2 && rec.subnets.size >= 2);
  siteRouted.set(siteId, routed);

  const seen = new Set();
  const kept = [];
  entries.forEach(e => {
    const key = routed ? `${e.vlanId}|${(e.closet || '').toUpperCase()}` : `${e.vlanId}`;
    if (!seen.has(key)) {
      seen.add(key);
      kept.push(e);
    }
  });
  siteVlans.set(siteId, kept);
});

console.log(`\nDEBUG: Total VLAN sites parsed: ${siteVlans.size}`);
siteVlans.forEach((vlans, siteId) => {
  console.log(`  Site ${siteId}: ${vlans.length} VLANs${siteRouted.get(siteId) ? ' [ROUTED ACCESS - closet-scoped]' : ''}`);
});
  
  // ===== SECOND PASS: Extract SWITCHES (only rows with SwitchName) =====
const siteOctetCounters = new Map();  // Track octet per site

allRows.forEach(({ row }) => {
  // Only extract if row has SwitchName
  if (!row['SwitchName'] || row['SwitchName'].toString().includes('SwitchName')) return;
  
  const switchName = sanitizeInput(row['SwitchName']?.toString() || '');
  const switchType = sanitizeInput(row['SwitchType']?.toString() || '').toUpperCase();
  const siteId = row['SiteID'];
  const location = sanitizeInput(row['Location']?.toString() || '');
  const serviceApp = sanitizeInput(row['Service Application']?.toString() || '');
  const defaultGw = sanitizeInput(row['DefaultGateway']?.toString() || '');
  const closet = sanitizeInput(row['Closet']?.toString() || '');
  const mgmtVlan = row['MgmtVLAN'];

  // Optional per-switch loopback carried in the Ports column as
  // "Loopback x.x.x.x" (routed-closet designs like York 1) - becomes the
  // switch's CLIP address in generated configs
  const portsField = sanitizeInput(row['Ports']?.toString() || '');
  const loopbackMatch = portsField.match(/loopback\s+((?:\d{1,3}\.){3}\d{1,3})/i);
  const loopback = loopbackMatch ? loopbackMatch[1] : null;

  // Optional uplink out of the fabric (columns U-Y, on the L3 core's row):
  // the ISP hand-off on a siloed site or the firewall link on the core site.
  // The Configure step decides which sites actually get it.
  // Any filled column counts (partial rows pre-fill what's known); the
  // Configure step validates and decides what gets configured.
  const uplinkVlan = parseInt(cell(row, 'Uplink VLAN'));
  const uplinkAny = ['Uplink VLAN', 'Uplink Name', 'Uplink IP', 'Uplink Port', 'Uplink Gateway'].some(c => cell(row, c));
  const uplink = switchType === 'L3' && uplinkAny
    ? {
        vlanId: Number.isInteger(uplinkVlan) ? uplinkVlan : '',
        name: sanitizeInput(cell(row, 'Uplink Name')),
        ip: sanitizeInput(cell(row, 'Uplink IP')),
        port: sanitizeInput(cell(row, 'Uplink Port')),
        nextHop: sanitizeInput(cell(row, 'Uplink Gateway'))
      }
    : null;

  // Optional DHCP columns (v2.21, on the L3 core's row): Design reads them
  // to pre-fill System settings (Central = one pair, Per site = each site's)
  const dhcpCols = ['DHCP Mode', 'DHCP Server 1', 'DHCP Server 2'].map(c => cell(row, c));
  const dhcp = switchType === 'L3' && dhcpCols.some(Boolean)
    ? { mode: dhcpModeOf(dhcpCols[0]), server1: sanitizeInput(dhcpCols[1]), server2: sanitizeInput(dhcpCols[2]) }
    : null;

  const switchKey = `${switchName}|${siteId}|${switchType}`;
  
  if (!switches.has(switchKey)) {
    // Initialize counter for this site if not exists
    if (!siteOctetCounters.has(siteId)) {
      siteOctetCounters.set(siteId, 0);
    }
    
    // Increment counter for this site
    const currentOctet = siteOctetCounters.get(siteId) + 1;
    siteOctetCounters.set(siteId, currentOctet);
    
    switches.set(switchKey, {
      name: switchName,
      type: switchType,
      siteId: siteId,
      location: location,
      serviceApp: serviceApp,
      mgmtVlan: mgmtVlan,
      defaultGateway: defaultGw,
      closet: closet,
      loopback: loopback,
      mgmtIpOctet: currentOctet,  // Per-site sequential!
      vlans: [],
      isidPrefix: extractIsidPrefix(serviceApp),
      autoSenseCommands: [],
      l2DefaultGateway: l2DefaultGateway,
      ...(uplink ? { uplink } : {}),
      ...(dhcp ? { dhcp } : {})
    });

    console.log(`DEBUG SWITCH: Site ${siteId}, Octet .${currentOctet}, ${switchName} (${switchType})`);
  } else if (dhcp && !switches.get(switchKey).dhcp) {
    switches.get(switchKey).dhcp = dhcp; // DHCP filled on a later row of the same core
  }
});

console.log(`\nDEBUG: Total switches parsed: ${switches.size}`);
siteOctetCounters.forEach((octet, siteId) => {
  console.log(`  Site ${siteId}: ${octet} switches`);
});
  
  // ===== THIRD PASS: Assign VLANs to switches =====
  const switchesArray = Array.from(switches.values());

  switchesArray.forEach(sw => {
    const siteId = sw.siteId;
    const allSiteVlans = siteVlans.get(siteId) || [];

    if (siteRouted.get(siteId) === true) {
      // Routed access (York-style): closet-scoped VLANs go only to their
      // closet's switches; closet-less VLANs (e.g. site-wide wireless L2
      // VSNs) go to every switch in the site.
      const swCloset = (sw.closet || '').toString().trim().toUpperCase();
      sw.vlans = allSiteVlans.filter(v => !v.closet || v.closet.toUpperCase() === swCloset);
      sw.routedAccess = true;

      // Auto-sense derives from this switch's own VLANs (per-closet I-SIDs)
      const typeMap = {};
      sw.vlans.forEach(v => {
        if (v.deviceType && !typeMap[v.deviceType]) {
          typeMap[v.deviceType] = { isid: v.isid, vlanId: v.vlanId, vlanName: v.vlanName };
        }
      });
      sw.autoSenseCommands = generateAutoSenseCommands(typeMap);
    } else {
      // Site-wide (the common case): every switch carries all site VLANs
      sw.vlans = [...allSiteVlans];
      sw.autoSenseCommands = generateAutoSenseCommands(siteDeviceTypes.get(siteId) || {});
    }

    if (sw.type === 'L2') {
      sw.l2DefaultGateway = l2DefaultGateway;
    }
  });

  return switchesArray;
};

const generateAutoSenseCommands = (deviceTypeMap) => {
  const commands = [];
  
  if (deviceTypeMap.data) {
    commands.push({
      type: 'data',
      command: `auto-sense data i-sid ${deviceTypeMap.data.isid}`
    });
  }
  
  if (deviceTypeMap.voice) {
    // c-vid = the VOICE VLAN ID (FE 9.4 User Guide p.83-85: LLDP-MED
    // advertises the voice VLAN; the phone tags voice traffic with it)
    const cVid = deviceTypeMap.voice.vlanId;
    commands.push({
      type: 'voice',
      command: `auto-sense voice i-sid ${deviceTypeMap.voice.isid} c-vid ${cVid}`
    });
  }
  
  if (deviceTypeMap.ap) {
    commands.push({
      type: 'ap',
      command: `auto-sense fa wap-type1 i-sid ${deviceTypeMap.ap.isid}`
    });
  }
  
  if (deviceTypeMap.camera) {
    commands.push({
      type: 'camera',
      command: `auto-sense fa camera i-sid ${deviceTypeMap.camera.isid}`
    });
  }
  
  return commands;
};

export const extractIsidPrefix = (serviceApp) => {
  if (!serviceApp) return 'UNK';
  const parts = serviceApp.split(/[\s\-]/);
  return parts[0].substring(0, 4).toUpperCase();
};

export const getMgmtVlanSubnet = (switches) => {
  for (const sw of switches) {
    if (sw.vlans && sw.vlans.length > 0) {
      const netmgmt = sw.vlans.find(v => v.vlanName.toLowerCase().includes('netmgmt'));
      if (netmgmt && netmgmt.subnet) {
        return netmgmt.subnet;
      }
    }
  }
  return '10.0.0.0/24';
};

export const buildTopology = (switches) => {
  const topology = {
    l3Switches: [],
    l2Switches: [],
    connections: []
  };
  
  switches.forEach(sw => {
    const node = {
      id: sw.name,
      label: sw.name,
      type: sw.type,
      siteId: sw.siteId,
      location: sw.location,
      closet: sw.closet,
      vlans: sw.vlans.length
    };
    
    if (sw.type === 'L3') {
      topology.l3Switches.push(node);
    } else {
      topology.l2Switches.push(node);
    }
  });
  
  // Closet-based connections per site: the MDF closet's first switch is the
  // root; each access closet's first switch (-1) uplinks to it, and switches
  // within a closet chain to the previous one (-2 -> -1, -3 -> -2).
  const suffixNum = (name) => {
    const m = (name || '').toString().match(/-(\d+)$/);
    return m ? parseInt(m[1]) : 0;
  };

  const sites = new Map();
  switches.forEach(sw => {
    if (!sites.has(sw.siteId)) sites.set(sw.siteId, []);
    sites.get(sw.siteId).push(sw);
  });

  sites.forEach(siteSwitches => {
    const closets = new Map();
    siteSwitches.forEach(sw => {
      const key = (sw.closet && sw.closet.toString().trim()) || sw.name;
      if (!closets.has(key)) closets.set(key, []);
      closets.get(key).push(sw);
    });
    closets.forEach(list => list.sort((a, b) => suffixNum(a.name) - suffixNum(b.name)));

    let mdfKey = [...closets.keys()].find(k => k.toUpperCase().includes('MDF'));
    if (!mdfKey) {
      const withL3 = [...closets.entries()].find(([, list]) => list.some(s => s.type === 'L3'));
      mdfKey = withL3 ? withL3[0] : [...closets.keys()][0];
    }
    const root = closets.get(mdfKey)[0];

    closets.forEach((list, key) => {
      for (let i = 1; i < list.length; i++) {
        topology.connections.push({ source: list[i - 1].name, target: list[i].name, type: 'chain' });
      }
      if (key !== mdfKey && list.length > 0) {
        topology.connections.push({ source: root.name, target: list[0].name, type: 'uplink' });
      }
    });
  });

  return topology;
};