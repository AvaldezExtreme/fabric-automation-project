// Site Engine onboarding files - ONE CSV + ONE config template per district.
//
// Flow (Claudio's Site Engine 26.02 workflows, XMC-LudoLib by L. Stevens):
//  - Onboarding site: "Onboard Mgmt CLIP" (L3 rows: mgmt clip) and "Onboard
//    Mgmt VLAN" (L2 rows: mgmt vlanid/isid/ip/mask/gateway) both read this
//    CSV by serial number; each skips the other's rows because its IP column
//    is blank (const_GRACEFUL_EXIT_IF_NO_IP), then re-adds the switch to
//    "site name".
//  - Final site add action: "Apply Config Template" reads the same CSV and
//    this template. It replaces $<column> with the switch's CSV value and
//    evaluates flat #if (...) / #end blocks (no nesting), so every block
//    carries its full condition.
//
// The template holds what a zero-touch L2 needs (its mgmt VLAN/IP come from
// the onboarding workflow). Values that are the same pattern at every site use
// $<SiteID>; anything that differs becomes its own CSV column, so no site ever
// gets a guessed value. L3s get nothing from the template: in siloed districts
// they are configured from their FACE console config before onboarding.

import { stringify } from 'csv-stringify/sync';
import { mgmtAddressFor } from './mgmtAddressing.js';
import { webPasswordLines } from './configGenerator.js';
import { configCreditLine } from './attribution.js';

const pad4 = (n) => String(n).padStart(4, '0');
const siteIdCol = (siteId) => (parseInt(siteId) < 100 ? String(parseInt(siteId)).padStart(2, '0') : String(siteId));
const ROLE_L2 = 'L2_ACCESS';
const ROLE_L3 = 'L3_ACCESS';

// Same management access policy the console configs carry (configGenerator.js)
const MGMT_ACCESS = [
  '# Management access - SSH only (no Telnet), web server HTTPS only (no HTTP)',
  'boot config flags sshd',
  'ssh',
  'no boot config flags telnetd',
  'web-server enable',
  'web-server secure-only'
];

const serialFor = (sw, serialMap) => {
  const raw = serialMap[sw.name];
  const s = raw && typeof raw === 'object' ? (raw.serial || raw.serialNumber) : raw;
  return (s && String(s).trim()) || `TBD-${sw.name}`;
};

// The text before "-<VLAN name>" in this switch's I-SID names (e.g. TLMS)
const isidPrefixFor = (sw) => {
  for (const v of sw.vlans || []) {
    const suffix = `-${v.vlanName}`;
    if (v.isidName && v.isidName.endsWith(suffix) && v.isidName.length > suffix.length) {
      return v.isidName.slice(0, -suffix.length);
    }
  }
  return sw.serviceApp || sw.isidPrefix || '';
};

// The VLANs a switch's L2 console config would create (same SSID rule as
// generateL2Config), split into the mgmt VLAN and the rest
const l2VlansFor = (sw, settings) => {
  const mgmtVlanId = sw.mgmtVlan ? parseInt(sw.mgmtVlan) : 8;
  const skipSsid = settings.extremeWireless === true;
  const picked = new Set(settings.ssidVlanIds || []);
  const isSsid = (v) => v.vlanId !== mgmtVlanId && (!!v.ssid || picked.has(v.vlanId));
  const vlans = (sw.vlans || []).filter(v => !(skipSsid && isSsid(v)));
  return { mgmt: vlans.find(v => v.vlanId === mgmtVlanId) || null, data: vlans.filter(v => v.vlanId !== mgmtVlanId) };
};

const parseAutoSense = (cmd) => {
  let m;
  if ((m = cmd.match(/^auto-sense voice i-sid (\d+) c-vid (\d+)$/))) return { kind: 'voice', isid: m[1], cvid: m[2] };
  if ((m = cmd.match(/^auto-sense (data|fa wap-type1|fa camera) i-sid (\d+)$/))) return { kind: m[1], isid: m[2] };
  return null;
};

export const generateSiteEngineFiles = (switches, settings = {}, districtName = 'District', serialMap = {}) => {
  const district = String(districtName || 'District');
  const fileBase = district.replace(/[^A-Za-z0-9_-]+/g, '') || 'District';

  // A switch row without a Location borrows its site's (the re-add site path
  // must exist in Site Engine); the banner keeps the console's own fallback
  const siteLocation = new Map();
  switches.forEach(sw => { if (sw.location && !siteLocation.has(sw.siteId)) siteLocation.set(sw.siteId, sw.location); });
  const unplaced = switches.filter(sw => !sw.location && !siteLocation.has(sw.siteId)).map(sw => sw.name);

  // ---- one CSV row per switch ----
  const rows = switches.map(sw => {
    const a = mgmtAddressFor(sw);
    const isL3 = sw.type === 'L3';
    const loc = sw.location || siteLocation.get(sw.siteId);
    return {
      sw,
      csv: {
        'serial number': serialFor(sw, serialMap),
        'sysname': sw.name,
        'site name': loc ? `/World/${loc}` : '/World/Unknown',
        'topology role': isL3 ? ROLE_L3 : ROLE_L2,
        'mgmt clip': isL3 ? a.clip : '',
        'mgmt vlanid': isL3 ? '' : String(a.vlanId),
        'mgmt isid': isL3 ? '' : String(a.isid || ''),
        'mgmt ip': isL3 ? '' : (a.ip || ''),
        'mgmt mask': isL3 ? '' : a.mask,
        'mgmt gateway': isL3 ? '' : (a.gateway || ''),
        'SiteID': siteIdCol(sw.siteId),
        'IsidPrefix': isidPrefixFor(sw),
        'location': sw.location || 'Unknown Location'
      }
    };
  });
  const l2Rows = rows.filter(r => r.sw.type !== 'L3');
  const extraCols = new Set();
  const notes = [];

  // A value per L2 row -> one template string if every row agrees, else a
  // CSV column holding each row's value
  const pick = (col, perRow) => {
    const texts = new Set(perRow.map(p => p.text));
    if (texts.size === 1) return [...texts][0];
    extraCols.add(col);
    perRow.forEach(p => { p.row.csv[col] = p.value; });
    return `$<${col}>`;
  };
  const presence = (col, haveRows) => {
    if (haveRows.length === l2Rows.length) return null;
    extraCols.add(col);
    l2Rows.forEach(r => { r.csv[col] = haveRows.includes(r) ? 'yes' : 'no'; });
    return `$<${col}> == "yes"`;
  };
  const isidText = (row, isid, vlanId) =>
    String(isid) === `2${row.csv.SiteID}${pad4(vlanId)}` ? `2$<SiteID>${pad4(vlanId)}` : String(isid);

  // ---- template lines: { cond: [clauses], text } ----
  const lines = [];
  const roleL2 = `$<topology role> == "${ROLE_L2}"`;
  const add = (text, extra = null) => lines.push({ cond: extra ? [roleL2, extra] : [roleL2], text });

  if (l2Rows.length) {
    const views = new Map(l2Rows.map(r => [r, l2VlansFor(r.sw, settings)]));

    // Banner - same text rule as the console configs (settings.motdText)
    const motd = (settings.motdText || '').trim();
    const bannerText = (motd || '{site}')
      .replaceAll('{site}', '$<location>').replaceAll('{switch}', '$<sysname>').replaceAll('{siteId}', '$<SiteID>')
      .replace(/["\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 1516);
    ['banner custom', 'banner displaymotd', `banner motd "${bannerText}"`, ''].forEach(t => add(t));

    if (settings.enableSpbMulticast === true) {
      ['# IP Multicast over Fabric Connect - global enable (SPBM instance 1)', 'router isis', 'spbm 1 multicast enable', 'exit', ''].forEach(t => add(t));
    }

    // Data VLANs (union across the district, ascending)
    const vlanIds = [...new Set(l2Rows.flatMap(r => views.get(r).data.map(v => v.vlanId)))].sort((x, y) => x - y);
    vlanIds.forEach(vid => {
      const have = l2Rows.filter(r => views.get(r).data.some(v => v.vlanId === vid));
      const vOf = (r) => views.get(r).data.find(v => v.vlanId === vid);
      const cond = presence(`has_v${vid}`, have);
      const name = pick(`v${vid}_name`, have.map(r => ({ row: r, value: vOf(r).vlanName, text: vOf(r).vlanName })));
      const isid = pick(`v${vid}_isid`, have.map(r => ({ row: r, value: String(vOf(r).isid), text: isidText(r, vOf(r).isid, vid) })));
      const isidName = pick(`v${vid}_isidname`, have.map(r => {
        const v = vOf(r);
        const text = name.startsWith('$<') || v.isidName !== `${r.csv.IsidPrefix}-${v.vlanName}` ? v.isidName : `$<IsidPrefix>-${name}`;
        return { row: r, value: v.isidName, text };
      }));
      const block = ['#error continue', `vlan create ${vid} name ${name} type port-mstprstp 0`, '#error stop', `vlan i-sid ${vid} ${isid}`, `i-sid name ${isid} ${isidName}`];
      if (settings.enableSpbMulticast === true) block.push(`interface vlan ${vid}`, 'mvpn-isid 0', 'ip spb-multicast enable', 'exit');
      block.concat('').forEach(t => add(t, cond));
    });

    // Mgmt VLAN: created with its I-SID by the onboarding workflow - only name it
    const mgmtHave = l2Rows.filter(r => views.get(r).mgmt);
    if (mgmtHave.length) {
      const mOf = (r) => views.get(r).mgmt;
      const cond = presence('has_mgmt', mgmtHave);
      const mvid = pick('mgmt_vlan', mgmtHave.map(r => ({ row: r, value: String(mOf(r).vlanId), text: String(mOf(r).vlanId) })));
      const mname = pick('mgmt_name', mgmtHave.map(r => ({ row: r, value: mOf(r).vlanName, text: mOf(r).vlanName })));
      const misid = pick('mgmt_isid_tpl', mgmtHave.map(r => ({ row: r, value: String(mOf(r).isid), text: isidText(r, mOf(r).isid, mOf(r).vlanId) })));
      const misidName = pick('mgmt_isidname', mgmtHave.map(r => {
        const m = mOf(r);
        const text = mname.startsWith('$<') || m.isidName !== `${r.csv.IsidPrefix}-${m.vlanName}` ? m.isidName : `$<IsidPrefix>-${mname}`;
        return { row: r, value: m.isidName, text };
      }));
      const mblock = ['# Mgmt VLAN - created with its I-SID by the onboarding workflow; only named here', `vlan name ${mvid} ${mname}`, `i-sid name ${misid} ${misidName}`];
      // multicast config-lite covers the mgmt VLAN too, as on the console configs
      if (settings.enableSpbMulticast === true) mblock.push(`interface vlan ${mvid}`, 'mvpn-isid 0', 'ip spb-multicast enable', 'exit');
      mblock.concat('').forEach(t => add(t, cond));
    }

    // Auto-sense (camera FA line only for FA-capable cameras, as on the console configs)
    const kinds = ['data', 'voice', 'fa wap-type1', 'fa camera'];
    const asOf = (r) => (r.sw.autoSenseCommands || [])
      .filter(c => !(settings.cameraFaCapable === false && c.type === 'camera'))
      .map(c => parseAutoSense(c.command)).filter(Boolean);
    const asLines = [];
    kinds.forEach(kind => {
      const have = l2Rows.filter(r => asOf(r).some(x => x.kind === kind));
      if (!have.length) return;
      const xOf = (r) => asOf(r).find(x => x.kind === kind);
      const vidFor = (r, isid) => ((r.sw.vlans || []).find(v => String(v.isid) === String(isid)) || {}).vlanId;
      const key = kind.replace(/\s+/g, '_').replace('fa_', '');
      const cond = presence(`has_as_${key}`, have);
      const isid = pick(`as_${key}_isid`, have.map(r => {
        const x = xOf(r); const vid = vidFor(r, x.isid);
        return { row: r, value: x.isid, text: vid ? isidText(r, x.isid, vid) : x.isid };
      }));
      let text = `auto-sense ${kind} i-sid ${isid}`;
      if (kind === 'voice') text += ` c-vid ${pick('as_voice_cvid', have.map(r => ({ row: r, value: xOf(r).cvid, text: xOf(r).cvid })))}`;
      asLines.push({ text, cond });
    });
    if (asLines.length) {
      add('#error continue');
      asLines.forEach(l => add(l.text, l.cond));
      add('');
    }
    // Management access last: if the web password prompts misbehave under the
    // workflow, the VLANs, I-SIDs and auto-sense are already in place
    const mgmt = [...MGMT_ACCESS];
    mgmt.splice(mgmt.indexOf('web-server enable') + 1, 0, ...webPasswordLines(settings));
    mgmt.concat('').forEach(t => add(t));
    add('save config');
  } else {
    notes.push('No L2 switches in this project - the template has nothing to push.');
  }

  // ---- render: flat #if blocks, consecutive lines with the same condition grouped ----
  const out = [
    `## FACE Site Engine config template - ${district}`,
    `## Generated ${new Date().toISOString()} - apply with the "Apply Config Template" workflow`,
    configCreditLine('##'),
    `## CSV file: ${fileBase}-SiteEngine.csv (index: Serial Number). Variables $<...> are CSV columns.`,
    '## L2_ACCESS switches only: L3s keep their FACE console config.',
    '## The mgmt VLAN and IP come from the Onboard Mgmt VLAN workflow.',
    ''
  ];
  let open = null;
  lines.forEach(({ cond, text }) => {
    const key = cond.join(' and ');
    if (key !== open) {
      if (open !== null) out.push('#end');
      out.push(`#if (${key})`);
      open = key;
    }
    out.push(text);
  });
  if (open !== null) out.push('#end');

  // ---- CSV ----
  const baseCols = ['serial number', 'sysname', 'site name', 'topology role', 'mgmt clip', 'mgmt vlanid', 'mgmt isid', 'mgmt ip', 'mgmt mask', 'mgmt gateway', 'SiteID', 'IsidPrefix', 'location'];
  const columns = baseCols.concat([...extraCols].sort());
  rows.forEach(r => columns.forEach(c => { if (r.csv[c] === undefined) r.csv[c] = ''; }));
  const csv = stringify(rows.map(r => r.csv), { header: true, columns });

  if (rows.some(r => r.csv['serial number'].startsWith('TBD-'))) {
    notes.push('Some switches have no serial number yet (TBD-<name>) - the workflows look switches up by serial.');
  }
  if (unplaced.length) {
    notes.push(`No Location anywhere in their site, so the site path is /World/Unknown: ${unplaced.slice(0, 5).join(', ')}${unplaced.length > 5 ? '…' : ''}`);
  }
  if (switches.some(sw => parseInt(sw.siteId) >= 100)) {
    notes.push('Site IDs of 100+ do not fit the 2+site+VLAN I-SID pattern - those values were written as CSV columns.');
  }

  return {
    template: { filename: `${fileBase}-Template.cfg`, content: out.join('\n') + '\n' },
    csv: { filename: `${fileBase}-SiteEngine.csv`, content: csv },
    extraColumns: [...extraCols].sort(),
    notes
  };
};
