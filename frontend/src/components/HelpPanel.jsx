// ============================================
// Help panel (in-app documentation)
// Version: V2612101
// Purpose: how FACE works, what each step does, who can change what,
//          and how data is handled. Opened from the header "?" button.
// ============================================

import React from 'react';
import { CREATOR, COPYRIGHT, OPEN_SOURCE } from '../utils/about.js';

const overlay = { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '60px 16px', overflowY: 'auto' };
const panel = { background: 'var(--card-bg)', color: 'var(--text-primary)', borderRadius: '12px', width: '100%', maxWidth: '820px', padding: '22px 26px', boxShadow: '0 20px 50px rgba(0,0,0,0.35)', border: '1px solid var(--border-color)', lineHeight: 1.55 };
const btn = { padding: '7px 14px', borderRadius: '6px', border: 'none', background: 'var(--extreme-violet)', color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: '0.85rem' };
const h = { margin: '18px 0 6px', fontSize: '1.02rem', color: 'var(--text-primary)' };
const small = { fontSize: '0.85rem', color: 'var(--text-secondary)' };
const tag = { display: 'inline-block', padding: '1px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: 600, background: 'var(--border-color)', marginRight: 6 };

export function HelpPanel({ onClose, isAdmin }) {
  return (
    <div style={overlay} onClick={onClose}>
      <div style={panel} onClick={e => e.stopPropagation()} role="dialog" aria-label="FACE help">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: '1.25rem' }}>FACE help</h2>
          <button onClick={onClose} style={btn}>Close</button>
        </div>

        <h3 style={h}>What FACE does</h3>
        <p>
          FACE (Fabric Auto Configuration Engine) turns a fabric design spreadsheet into
          ready-to-load switch configurations, Site Engine onboarding files and a validation report.
          You describe the sites, VLANs, I-SIDs and switches once; FACE generates the L2 and L3
          configs for every switch.
        </p>

        <h3 style={h}>The workflow</h3>
        <ol style={{ paddingLeft: 20 }}>
          <li><b>Start</b> - design a new fabric, bring a FACE Excel file (download the template from this page), or open a saved project from your PC.</li>
          <li><b>Design</b> - how the sites connect (one fabric, siloed or Fabric Extend), onboarding gateway and uplinks, ISP routing, system settings, environment (wireless, cameras), login banner, Segmented VRF and, optionally, serial numbers. Each section opens and closes; collapsed sections keep their values.</li>
          <li><b>Review &amp; Validate</b> - the validator checks I-SIDs, VLAN and subnet overlaps, management addressing and more. Click a switch, then Edit, to fix names, VLANs, subnets or I-SIDs. Errors block the download; warnings need one confirmation.</li>
          <li><b>Topology</b> (optional) - a visual map of the fabric, built from your closet and uplink data.</li>
          <li><b>Serials &amp; Download</b> - enter serial numbers if you have them, then download the configuration package: a config per switch, the Site Engine template and onboarding CSV, plus mgmt.csv and a serials CSV when serials are entered.</li>
        </ol>
        <p style={small}>Tip: you can save the project to your PC at any time and reopen it later from the Start page.</p>

        <h3 style={h}>Who can change what</h3>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-color)' }}>
              <th style={{ padding: '6px 4px' }}>Action</th>
              <th style={{ padding: '6px 4px' }}>Admin</th>
              <th style={{ padding: '6px 4px' }}>Customer</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Design, validate and generate configs (in your session)', 'Yes', 'Yes'],
              ['Change your own password', 'Managed in Railway', 'Yes'],
              ['Create invite links and customer accounts', 'Yes', 'No'],
              ['Enable, disable or reset customer accounts', 'Yes', 'No'],
              ['View the activity log', 'Yes', 'No'],
              ['Change the FACE service, its settings or its data', 'Yes', 'No']
            ].map(([what, a, c]) => (
              <tr key={what} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '6px 4px' }}>{what}</td>
                <td style={{ padding: '6px 4px' }}>{a}</td>
                <td style={{ padding: '6px 4px' }}>{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={small}>
          Only the FACE administrator can change the service. Every admin action is written to the
          activity log. If your session was started before a role change, sign out and back in once.
        </p>

        <h3 style={h}>Your data</h3>
        <ul style={{ paddingLeft: 20 }}>
          <li>Excel files are read in memory on the server and are not stored there.</li>
          <li>Project files and generated configs stay on your PC unless you download them somewhere else.</li>
          <li>The account database holds usernames, hashed passwords, invite records and a log of logins and account changes. It never holds network data.</li>
          <li>Sessions last 24 hours. Sign out on shared computers.</li>
        </ul>

        <h3 style={h}>About FACE</h3>
        <p>
          FACE was conceived, designed and field-tested by <b>{CREATOR}</b>, Systems Engineer at
          Extreme Networks. The fabric design rules, the Fabric Engine configuration standards and the
          Site Engine onboarding flow behind every generated file are {CREATOR.split(' ')[0]}'s own, tested on Extreme switches and Site Engine.
        </p>
        <p>
          The code was written with <b>Claude</b> (Anthropic) as an AI pair-programmer: {CREATOR} set the
          requirements and design, reviewed and tested each release, and approved every change before it went live.
        </p>
        <p style={small}>
          {COPYRIGHT}. All rights reserved. The Site Engine workflows build on XMC-LudoLib by L. Stevens.
          FACE is built on open-source software:
        </p>
        <ul style={{ paddingLeft: 20, ...small }}>
          {Object.entries(OPEN_SOURCE).map(([part, libs]) => <li key={part}><b>{part}:</b> {libs.join(', ')}</li>)}
        </ul>

        <h3 style={h}>Getting access</h3>
        <p>
          Customer accounts are created from a single-use invite link sent by your Extreme Networks SE.
          Links expire (7 days by default). If a link has expired, ask your SE for a new one.
        </p>

        <h3 style={h}>Documentation and feedback</h3>
        <p>
          The full guides (how-to, what to expect, Excel template, Fabric Engine 9.4 commands, deployment checklist,
          troubleshooting) are in the <a href="/docs/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--extreme-violet)' }}>FACE documentation</a>.
        </p>
        <p>
          FACE is maintained by one person, so there is no support desk. <a href="/docs/feedback.html" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--extreme-violet)' }}>Feedback</a> is
          welcome and read on a best-effort basis. Include the version and the errorId shown on any error message.
        </p>
        {isAdmin && <p style={small}><span style={tag}>Admin</span>Use the 👥 button in the header to manage customer access.</p>}
      </div>
    </div>
  );
}

export default HelpPanel;
