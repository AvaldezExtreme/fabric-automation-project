// ============================================
// Template & Sample Data Routes
// Version: V2611055
// Purpose: Generate the fillable Excel template in-app. Matches Claudio's
//          proven column layout (A-T) with his auto-population formulas:
//          I-SID, I-SID Name, SwitchName, SiteID compute themselves.
//          Formula columns are locked; helper column T is hidden.
// ============================================

import express from 'express';
import ExcelJS from 'exceljs';
import { extractNetworkData, buildTopology } from '../services/excelParser.js';
import { CREATOR, copyrightText } from '../services/attribution.js';

const router = express.Router();

const TEMPLATE_VERSION = 'V2612093';
const BANNER_ROW = 6;        // visual separator between examples and data entry
const FIRST_DATA_ROW = 7;    // customers start typing here
const DATA_ROWS = 1000; // formulas + unlocked input cells prepared through this row

// Column layout A-T matches the original FabricVlanIsidTemplate exactly;
// U-Y (optional uplink on the L3 core's row) were added in V2611055,
// Z-AB (optional DHCP mode and servers, same row) in V2612093.
// Header names MUST match what excelParser expects.
const COLUMNS = [
  { header: 'Location', key: 'Location', width: 26 },                        // A input
  { header: 'Service Application', key: 'Service Application', width: 17 },  // B input
  { header: 'Layer', key: 'Layer', width: 8 },                               // C input (2=L2 VSN, 3=L3 VSN)
  { header: 'Site', key: 'Site', width: 8 },                                 // D input
  { header: 'Edge Vlans', key: 'Edge Vlans', width: 11 },                    // E input
  { header: 'Name', key: 'Name', width: 15 },                                // F input
  { header: 'Subnet', key: 'Subnet', width: 17 },                            // G input (manual by design)
  { header: 'DeviceType', key: 'DeviceType', width: 12 },                    // H input (dropdown)
  { header: 'Layer 2 VSN I-SID', key: 'Layer 2 VSN I-SID', width: 16 },      // I AUTO
  { header: 'I-SID Name', key: 'I-SID Name', width: 17 },                    // J AUTO
  { header: 'Layer 3 VSN I-SID (VRF)', key: 'Layer 3 VSN I-SID (VRF)', width: 19 }, // K input
  { header: 'DistrictName', key: 'DistrictName', width: 18 },                // L input
  { header: 'DefaultGateway', key: 'DefaultGateway', width: 15 },            // M input
  { header: 'SwitchName', key: 'SwitchName', width: 16 },                    // N AUTO
  { header: 'SwitchType', key: 'SwitchType', width: 11 },                    // O input (dropdown)
  { header: 'SiteID', key: 'SiteID', width: 9 },                             // P AUTO (mirrors D)
  { header: 'MgmtVLAN', key: 'MgmtVLAN', width: 10 },                        // Q input
  { header: 'Ports', key: 'Ports', width: 8 },                               // R input
  { header: 'Closet', key: 'Closet', width: 9 },                             // S input
  { header: 'Text Formula For Site', key: 'Text Formula For Site', width: 12 }, // T AUTO (hidden helper)
  { header: 'Uplink VLAN', key: 'Uplink VLAN', width: 12 },                  // U input (optional, L3 row)
  { header: 'Uplink Name', key: 'Uplink Name', width: 14 },                  // V input
  { header: 'Uplink IP', key: 'Uplink IP', width: 17 },                      // W input (CIDR)
  { header: 'Uplink Port', key: 'Uplink Port', width: 11 },                  // X input
  { header: 'Uplink Gateway', key: 'Uplink Gateway', width: 15 },            // Y input
  { header: 'DHCP Mode', key: 'DHCP Mode', width: 12 },                      // Z input (dropdown, optional, L3 row)
  { header: 'DHCP Server 1', key: 'DHCP Server 1', width: 15 },              // AA input
  { header: 'DHCP Server 2', key: 'DHCP Server 2', width: 15 }               // AB input
];

const AUTO_COLS = ['I', 'J', 'N', 'P', 'T'];
const INPUT_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'K', 'L', 'M', 'O', 'Q', 'R', 'S', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB'];

// Example rows (plain values so a freshly downloaded template still parses).
// Demo site: Lincoln High School, Site 10, Layer 2 (L2 VSN).
const EXAMPLE_ROWS = [
  ['LINCOLN HIGH SCHOOL', 'LHS', 2, 10, 8, 'Netmgmt', '10.110.8.0/24', 'ap', 2100008, 'LHS-Netmgmt', '', 'DEMO DISTRICT', '10.110.8.1', 'LHS-MDF1-1', 'L3', 10, 8, '', 'MDF1', '0008', 5, 'ISP-WAN', '10.254.253.10/24', '1/48', '10.254.253.1', 'Central', '10.1.1.10', '10.1.1.11'],
  ['LINCOLN HIGH SCHOOL', 'LHS', 2, 10, 16, 'VoIP', '10.110.16.0/24', 'voice', 2100016, 'LHS-VoIP', '', 'DEMO DISTRICT', '10.110.8.1', 'LHS-IDF1-1', 'L2', 10, 8, '', 'IDF1', '0016'],
  ['LINCOLN HIGH SCHOOL', 'LHS', 2, 10, 24, 'Data', '10.110.24.0/24', 'data', 2100024, 'LHS-Data', '', 'DEMO DISTRICT', '10.110.8.1', 'LHS-IDF2-1', 'L2', 10, 8, '', 'IDF2', '0024'],
  ['LINCOLN HIGH SCHOOL', 'LHS', 2, 10, 32, 'Cameras', '10.110.32.0/24', 'camera', 2100032, 'LHS-Cameras', '', 'DEMO DISTRICT', '10.110.8.1', '', '', 10, '', '', '', '0032']
];

// ===== GET /api/template - generate the fillable Excel template =====
router.get('/', async (req, res) => {
  try {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'FACE - Fabric Auto Configuration Engine';
    wb.created = new Date();

    // --- Instructions sheet ---
    const info = wb.addWorksheet('Instructions', {
      properties: { tabColor: { argb: 'FF5B059C' } }
    });
    info.columns = [{ width: 4 }, { width: 115 }];

    const lines = [
      ['', ''],
      ['', 'FACE — Fabric Auto Configuration Engine — Data Template ' + TEMPLATE_VERSION],
      ['', ''],
      ['', 'THE MAGIC: SEVERAL COLUMNS FILL THEMSELVES'],
      ['', 'These columns are AUTO-CALCULATED and locked — do not type in them:'],
      ['', '   • Layer 2 VSN I-SID (I) — builds itself from Layer + Site + VLAN (e.g. 2 + 10 + 0008 = 2100008)'],
      ['', '   • I-SID Name (J) — Service Application + VLAN Name (e.g. LHS-Netmgmt)'],
      ['', '   • SwitchName (N) — Service Application + Closet + auto-number (e.g. LHS-MDF1-1; type MDF1 again on another row and you get LHS-MDF1-2). Closets with spaces work too: "MDF A115" becomes LHS-MDF-A115-1.'],
      ['', '   • SiteID (P) — mirrors the Site column'],
      ['', '   • MgmtVLAN (Q) — finds the VLAN on this site whose Name contains "mgmt" (e.g. Netmgmt). You can type over it if needed.'],
      ['', ''],
      ['', 'HOW TO FILL IT OUT'],
      ['', '1. The GRAY rows (2-5) are a working example — try editing them and watch the green columns react. The ORANGE banner (row 6) marks where the example ends. (The example\'s Location and DistrictName are locked: they let FACE recognize and auto-ignore example rows if you forget to delete them.)'],
      ['', '2. Enter your real data STARTING AT ROW 7, below the orange banner. One row per switch: Location, Service Application (short site code like LHS), Layer (2), Site (a number), Edge Vlans, Name, Subnet, DeviceType, DefaultGateway, SwitchType (L2/L3), Closet.'],
      ['', '3. Watch SwitchName, I-SID, I-SID Name, and MgmtVLAN build themselves as you type.'],
      ['', '4. Extra VLANs for a site go on their own rows: fill Service Application, Layer, Site, Edge Vlans, Name, Subnet, DeviceType — leave Closet/SwitchType blank (no switch on that row). If a VLAN row is missing something the formulas need, the empty cells turn RED.'],
      ['', '5. When your data is in, DELETE the example and banner: select rows 2-6, right-click, Delete Rows.'],
      ['', '6. Save and upload at the FACE portal.'],
      ['', ''],
      ['', 'COLUMN NOTES'],
      ['', 'Layer — 2 for Layer 2 VSN (most common), 3 for Layer 3 VSN.'],
      ['', 'Site — unique number per site/school (e.g. 10, 20, 43). Drives the I-SID, so keep it unique.'],
      ['', 'Edge Vlans — VLAN ID, 1-4094.'],
      ['', 'Subnet — CIDR, e.g. 10.110.8.0/24. Tip: many districts use 10.(Site+100).(VLAN).0/24 — but enter whatever matches your addressing plan.'],
      ['', 'DeviceType — data, voice, ap, or camera (dropdown). Drives auto-sense port configuration.'],
      ['', 'DefaultGateway — gateway IP for the site management network.'],
      ['', 'SwitchType — L3 for core/routing (usually the MDF), L2 for access (IDFs).'],
      ['', 'MgmtVLAN — management VLAN ID (usually your Netmgmt VLAN).'],
      ['', 'Closet — MDF1, IDF1, IDF2... This is what generates the switch names.'],
      ['', 'Layer 3 VSN I-SID (VRF) — only when using L3 VSNs, otherwise leave blank.'],
      ['', 'Uplink VLAN / Name / IP / Port / Gateway (U-Y) — OPTIONAL, only on the L3 core row. The routed hand-off out of the fabric: on a siloed site, the VLAN facing the ISP; on the core site (one fabric or Fabric Extend), the VLAN facing the firewall. Customer-specific (e.g. VLAN 5, 10.254.253.42/24, port 2/1, gateway 10.254.253.1). The gateway becomes the default route. Leave blank if not needed. Partly filled is fine (e.g. VLAN, name and port now, IP and gateway once the ISP assigns them): whatever is left out is commented in the config with the commands to add later. Usually the VLAN and name are the same at every site.'],
      ['', "DHCP Mode / DHCP Server 1 / DHCP Server 2 (Z-AB) — OPTIONAL, only on the L3 core row. The DHCP servers the VLAN interfaces relay to. Central = one DHCP server (or pair) for the whole district: fill it once, on the first site's core row. Per site = each site has its own DHCP server: fill the mode and servers on every site's core row. Server 2 is optional. Leave all three blank to decide in FACE (Design > System settings); with no server at all, the configs leave DHCP relay out and comment the commands to add later."],
      ['', ''],
      ['', 'The sheet is protected so the formulas can\'t be broken by accident. Every input column is editable.'],
      ['', `FACE — created by ${CREATOR}, built with Claude (Anthropic) · ${copyrightText} · Template ${TEMPLATE_VERSION}`]
    ];
    lines.forEach(l => info.addRow(l));
    info.getRow(2).font = { bold: true, size: 16, color: { argb: 'FF5B059C' } };
    // Bold the section headers wherever they land in the lines array
    lines.forEach((l, idx) => {
      if (['THE MAGIC', 'HOW TO FILL', 'COLUMN NOTES'].some(h => (l[1] || '').startsWith(h))) {
        info.getRow(idx + 1).font = { bold: true, size: 12, color: { argb: l[1].startsWith('THE MAGIC') ? 'FF00926B' : 'FF333333' } };
      }
    });

    // --- Data sheet ---
    const ws = wb.addWorksheet('Fabric Data', {
      views: [{ state: 'frozen', ySplit: 1 }],
      properties: { tabColor: { argb: 'FF00CC99' } }
    });
    ws.columns = COLUMNS;

    // Header styling: purple for inputs, green for auto columns
    ws.getRow(1).eachCell((cell, colNumber) => {
      const colLetter = ws.getColumn(colNumber).letter;
      const isAuto = AUTO_COLS.includes(colLetter);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isAuto ? 'FF00926B' : 'FF5B059C' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.alignment = { horizontal: 'center' };
      if (isAuto) {
        cell.note = 'AUTO-CALCULATED — locked. This column fills itself from your other entries.';
      }
    });
    ws.getRow(1).height = 22;

    // Example rows 2-5 (input cells plain, gray italic; auto cells get live
    // formulas below so the example itself demonstrates the auto-fill)
    EXAMPLE_ROWS.forEach(rowData => {
      const row = ws.addRow(rowData);
      row.eachCell({ includeEmpty: false }, cell => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3EDFB' } };
        cell.font = { italic: true, color: { argb: 'FF555555' } };
      });
    });

    // Banner row: unmissable "start here" separator between the example and
    // the customer's data. Contains no switch/VLAN fields, so the parser
    // ignores it entirely.
    ws.mergeCells(`A${BANNER_ROW}:AB${BANNER_ROW}`);
    const banner = ws.getCell(`A${BANNER_ROW}`);
    banner.value = '▲ EXAMPLE (gray) — edit it to see the auto-fill work   |   ▼ ENTER YOUR REAL DATA BELOW, STARTING AT ROW 7 ▼   |   Done? Delete rows 2-6';
    banner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF9900' } };
    banner.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    banner.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(BANNER_ROW).height = 24;

    // Auto-population formulas for ALL data rows (2..DATA_ROWS). Taken from
    // the latest FabricVlanIsidTemplate, with two adaptations for a
    // multi-site sheet: SwitchName counts closets per-site (COUNTIFS), and
    // MgmtVLAN looks up the site's own *mgmt* VLAN instead of a fixed cell.
    // Example rows (2-5) get {formula, result}: the cached result lets a
    // freshly downloaded file parse, while edits recalc live in Excel.
    const colIndex = { I: 8, J: 9, N: 13, P: 15, Q: 16, T: 19 }; // 0-based into EXAMPLE_ROWS
    for (let r = 2; r <= DATA_ROWS; r++) {
      if (r === BANNER_ROW) continue; // separator row carries no formulas
      const example = r - 2 < EXAMPLE_ROWS.length ? EXAMPLE_ROWS[r - 2] : null;
      const setCell = (col, formula) => {
        const cell = ws.getCell(`${col}${r}`);
        if (example) {
          const result = example[colIndex[col]];
          cell.value = result === '' || result === undefined
            ? { formula, result: '' }
            : { formula, result };
        } else {
          cell.value = { formula };
        }
      };

      setCell('T', `IF(E${r}="","",TEXT(E${r},"0000"))`);
      setCell('I', `IF(OR(C${r}="",D${r}="",E${r}=""),"",LEFT(C${r},1)&LEFT(D${r},2)&LEFT(T${r},4))`);
      setCell('J', `IF(AND(B${r}<>"",F${r}<>""),B${r}&"-"&F${r},"")`);
      // Latest naming logic: closets may contain spaces (become dashes) and
      // won't get double-prefixed if they already start with the site code
      setCell('N', `IF($S${r}="","",SUBSTITUTE(IF(LEFT($S${r},LEN($B${r}))=$B${r},$S${r},$B${r}&" "&$S${r})," ","-")&"-"&COUNTIFS($S$2:S${r},S${r},$D$2:D${r},D${r}))`);
      setCell('P', `IF(D${r}="","",D${r})`);
      // MgmtVLAN: auto-find this site's VLAN whose Name contains "mgmt".
      // Lives in an UNLOCKED column so it can simply be typed over.
      setCell('Q', `IF(D${r}="","",IFERROR(INDEX($E$2:$E$${DATA_ROWS},MATCH(1,INDEX(($D$2:$D$${DATA_ROWS}=D${r})*(ISNUMBER(SEARCH("mgmt",$F$2:$F$${DATA_ROWS}))),0),0)),""))`);
    }

    // Hide the helper column (works invisibly)
    ws.getColumn('T').hidden = true;

    // Dropdown guardrails
    ws.dataValidations.add(`O2:O${DATA_ROWS}`, {
      type: 'list', allowBlank: true, formulae: ['"L2,L3"'],
      showErrorMessage: true, errorTitle: 'Invalid switch type',
      error: 'Pick L2 (access) or L3 (core/routing) from the dropdown.'
    });
    ws.dataValidations.add(`H2:H${DATA_ROWS}`, {
      type: 'list', allowBlank: true, formulae: ['"data,voice,ap,camera"'],
      showErrorMessage: true, errorTitle: 'Invalid device type',
      error: 'Pick data, voice, ap, or camera from the dropdown.'
    });
    ws.dataValidations.add(`C2:C${DATA_ROWS}`, {
      type: 'list', allowBlank: true, formulae: ['"2,3"'],
      showErrorMessage: true, errorTitle: 'Invalid layer',
      error: 'Use 2 for Layer 2 VSN or 3 for Layer 3 VSN.'
    });
    ws.dataValidations.add(`Z2:Z${DATA_ROWS}`, {
      type: 'list', allowBlank: true, formulae: ['"Central,Per site"'],
      showErrorMessage: true, errorTitle: 'Invalid DHCP mode',
      error: 'Pick Central (one DHCP server pair for the district) or Per site (each site has its own).'
    });
    ws.dataValidations.add(`E2:E${DATA_ROWS}`, {
      type: 'whole', operator: 'between', formulae: [1, 4094], allowBlank: true,
      showErrorMessage: true, errorTitle: 'Invalid VLAN ID',
      error: 'VLAN ID must be a whole number between 1 and 4094.'
    });

    // Guardrail: when a row has a VLAN (E filled) but is missing the fields
    // the formulas need — Service Application (B), Layer (C), Site (D), or
    // Name (F) — those empty cells glow red so the customer sees what to fill.
    ws.addConditionalFormatting({
      ref: `B${FIRST_DATA_ROW}:D${DATA_ROWS}`,
      rules: [{
        type: 'expression',
        priority: 1,
        formulae: [`AND($E${FIRST_DATA_ROW}<>"",B${FIRST_DATA_ROW}="")`],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } }
      }]
    });
    ws.addConditionalFormatting({
      ref: `F${FIRST_DATA_ROW}:F${DATA_ROWS}`,
      rules: [{
        type: 'expression',
        priority: 1,
        formulae: [`AND($E${FIRST_DATA_ROW}<>"",F${FIRST_DATA_ROW}="")`],
        style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } } }
      }]
    });

    // Unlock input cells (everything else stays locked = formulas protected;
    // the banner row stays locked so it can't be typed over).
    // Exception: Location (A) and DistrictName (L) on the example rows stay
    // LOCKED — they are the fingerprint the upload uses to auto-ignore
    // leftover example rows, so they must not be editable.
    for (let r = 2; r <= DATA_ROWS; r++) {
      if (r === BANNER_ROW) continue;
      const isExampleRow = r < BANNER_ROW;
      INPUT_COLS.forEach(col => {
        if (isExampleRow && (col === 'A' || col === 'L')) return;
        ws.getCell(`${col}${r}`).protection = { locked: false };
      });
    }
    await ws.protect('', {
      selectLockedCells: true,
      selectUnlockedCells: true,
      formatCells: true,
      formatColumns: true,
      formatRows: true,
      insertRows: true,
      deleteRows: true,
      sort: true,
      autoFilter: true
    });

    const buffer = await wb.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="FACE-Fabric-Template-${TEMPLATE_VERSION}.xlsx"`
    });
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error(`[template] ${error.message}`);
    res.status(500).json({ error: 'Failed to generate template' });
  }
});

// ===== GET /api/template/sample - demo dataset through the real parser =====
router.get('/sample', (req, res) => {
  try {
    // Two demo sites, defined as parser-shaped rows so the sample always
    // matches exactly what a real upload produces.
    const rows = [
      // Lincoln High School (site 10): 1 core + 2 access
      { 'SiteID': 10, 'Location': 'LINCOLN HIGH SCHOOL', 'SwitchName': 'LHS-MDF1-1', 'SwitchType': 'L3', 'Closet': 'MDF1', 'MgmtVLAN': 8, 'DefaultGateway': '10.110.8.1', 'Service Application': 'LHS', 'Edge Vlans': 8, 'Name': 'Netmgmt', 'Subnet': '10.110.8.0/24', 'DeviceType': 'ap', 'Layer 2 VSN I-SID': 2100008, 'I-SID Name': 'LHS-Netmgmt' },
      { 'SiteID': 10, 'Location': 'LINCOLN HIGH SCHOOL', 'SwitchName': 'LHS-IDF1-1', 'SwitchType': 'L2', 'Closet': 'IDF1', 'MgmtVLAN': 8, 'DefaultGateway': '10.110.8.1', 'Service Application': 'LHS', 'Edge Vlans': 16, 'Name': 'VoIP', 'Subnet': '10.110.16.0/24', 'DeviceType': 'voice', 'Layer 2 VSN I-SID': 2100016, 'I-SID Name': 'LHS-VoIP' },
      { 'SiteID': 10, 'Location': 'LINCOLN HIGH SCHOOL', 'SwitchName': 'LHS-IDF2-1', 'SwitchType': 'L2', 'Closet': 'IDF2', 'MgmtVLAN': 8, 'DefaultGateway': '10.110.8.1', 'Service Application': 'LHS', 'Edge Vlans': 24, 'Name': 'Data', 'Subnet': '10.110.24.0/24', 'DeviceType': 'data', 'Layer 2 VSN I-SID': 2100024, 'I-SID Name': 'LHS-Data' },
      { 'SiteID': 10, 'Edge Vlans': 32, 'Name': 'Cameras', 'Subnet': '10.110.32.0/24', 'DeviceType': 'camera', 'Layer 2 VSN I-SID': 2100032, 'I-SID Name': 'LHS-Cameras' },
      // Washington Elementary (site 20): 1 core + 3 access
      { 'SiteID': 20, 'Location': 'WASHINGTON ELEMENTARY', 'SwitchName': 'WES-MDF1-1', 'SwitchType': 'L3', 'Closet': 'MDF1', 'MgmtVLAN': 8, 'DefaultGateway': '10.120.8.1', 'Service Application': 'WES', 'Edge Vlans': 8, 'Name': 'Netmgmt', 'Subnet': '10.120.8.0/24', 'DeviceType': 'ap', 'Layer 2 VSN I-SID': 2200008, 'I-SID Name': 'WES-Netmgmt' },
      { 'SiteID': 20, 'Location': 'WASHINGTON ELEMENTARY', 'SwitchName': 'WES-IDF1-1', 'SwitchType': 'L2', 'Closet': 'IDF1', 'MgmtVLAN': 8, 'DefaultGateway': '10.120.8.1', 'Service Application': 'WES', 'Edge Vlans': 16, 'Name': 'VoIP', 'Subnet': '10.120.16.0/24', 'DeviceType': 'voice', 'Layer 2 VSN I-SID': 2200016, 'I-SID Name': 'WES-VoIP' },
      { 'SiteID': 20, 'Location': 'WASHINGTON ELEMENTARY', 'SwitchName': 'WES-IDF2-1', 'SwitchType': 'L2', 'Closet': 'IDF2', 'MgmtVLAN': 8, 'DefaultGateway': '10.120.8.1', 'Service Application': 'WES', 'Edge Vlans': 24, 'Name': 'Data', 'Subnet': '10.120.24.0/24', 'DeviceType': 'data', 'Layer 2 VSN I-SID': 2200024, 'I-SID Name': 'WES-Data' },
      { 'SiteID': 20, 'Location': 'WASHINGTON ELEMENTARY', 'SwitchName': 'WES-IDF3-1', 'SwitchType': 'L2', 'Closet': 'IDF3', 'MgmtVLAN': 8, 'DefaultGateway': '10.120.8.1', 'Service Application': 'WES', 'Edge Vlans': 40, 'Name': 'Guest', 'Subnet': '10.120.40.0/24', 'DeviceType': 'data', 'Layer 2 VSN I-SID': 2200040, 'I-SID Name': 'WES-Guest' }
    ];

    const sheets = { 'Fabric Data': rows };
    const switches = extractNetworkData(sheets);
    const topology = buildTopology(switches);

    res.json({
      success: true,
      sample: true,
      data: {
        switches,
        topology,
        sheetNames: Object.keys(sheets),
        switchCount: switches.length,
        vlanCount: switches.reduce((sum, sw) => sum + (sw.vlans?.length || 0), 0)
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error(`[template/sample] ${error.message}`);
    res.status(500).json({ error: 'Failed to build sample data' });
  }
});

export default router;
