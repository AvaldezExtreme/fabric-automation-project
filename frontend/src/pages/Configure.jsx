import React, { useState } from 'react';
import SegmentedVrfPanel, { defaultSegVrf, validateSegVrf } from '../components/SegmentedVrfPanel.jsx';
import BulkImportModal from '../components/BulkImportModal';
import { FE_MTU_NOTE, FE_PLATFORM_NOTE, validateFabricExtend, applyFabricExtend, cfgFromSwitches, feEndpointIds } from '../utils/fabricExtend.js';
import { generateWebPassword, WEB_PASSWORD_RE } from '../utils/webPassword.js';
import { INTERCONNECTS, interconnectFromArchitecture, serviceSiteIds, validateSiteServices, applySiteServices, siteServicesFromSwitches, uplinkLeftOut, ONBOARDING_VLAN, ONBOARDING_ISID } from '../utils/siteServices.js';
import IspRoutingPanel from '../components/IspRoutingPanel.jsx';
import FlowSection from '../components/FlowSection.jsx';
import { defaultIspRouting, validateIspRouting, cleanIspRouting } from '../utils/ispRouting.js';
import { initialDhcp, dhcpSiteRows, dhcpError, dhcpMissing, dhcpServersOf } from '../utils/dhcp.js';

function Configure({ data, onNext, onError }) {
  // Initialize from saved/previous data so revisiting this step (or resuming
  // a saved project) shows the serials and settings already entered
  // Serials entered on the Download step stay there (v2.19): they don't show
  // here, and if serials ARE entered here, the Download step hides its own
  const hasSavedSerials = data.serialMap && Object.keys(data.serialMap).length > 0 && data.serialsFrom !== 'download';
  const [serialMap, setSerialMap] = useState(hasSavedSerials ? data.serialMap : {});
  const [skipSerials, setSkipSerials] = useState(data.skipSerials || false);
  const [serialMode, setSerialMode] = useState(hasSavedSerials ? 'manual' : null); // null, 'manual', 'bulk'
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [settings, setSettings] = useState({
    ...(data.settings || {}),
    // DHCP (v2.21): saved choice, else the Excel DHCP columns, else empty
    ...initialDhcp(data),
    // one web-server password per district, generated once and then kept
    webPassword: (data.settings && data.settings.webPassword)
      || generateWebPassword((data.settings && data.settings.districtName) || data.districtName)
  });

  // Unique VLAN list across the project - lets ANY project (uploaded
  // template, Excel, or wizard-built) opt into Segmented VRF here
  const vlanServices = (() => {
    const seen = new Map();
    (data.switches || []).forEach(sw => (sw.vlans || []).forEach(v => {
      if (!seen.has(v.vlanId)) seen.set(v.vlanId, { vlanId: v.vlanId, name: v.vlanName || v.name || `VLAN ${v.vlanId}`, deviceType: v.deviceType });
    }));
    return [...seen.values()].sort((a, b) => a.vlanId - b.vlanId);
  })();

  const [segVrf, setSegVrf] = useState(() => {
    const saved = data.settings && data.settings.segmentedVrf;
    return saved ? { ...defaultSegVrf(vlanServices), ...saved, enabled: true } : defaultSegVrf(vlanServices);
  });

  // SSID VLANs (delivered by Fabric Attach on Extreme wireless) - seeded from
  // saved settings and from wizard-flagged vlans, editable for ANY project
  const [ssidVlanIds, setSsidVlanIds] = useState(() => {
    const ids = new Set((data.settings && data.settings.ssidVlanIds) || []);
    (data.switches || []).forEach(sw => (sw.vlans || []).forEach(v => { if (v.ssid) ids.add(v.vlanId); }));
    return [...ids];
  });
  const toggleSsidVlan = (vlanId) => {
    setSsidVlanIds(prev => prev.includes(vlanId) ? prev.filter(id => id !== vlanId) : [...prev, vlanId]);
  };

  // Fabric Extend - available to ANY project. Sites come from the parsed
  // switches; wizard projects (switches already carrying fabricExtend) open
  // pre-filled, everything else starts off.
  const feSites = (() => {
    const seen = new Map();
    (data.switches || []).forEach(sw => {
      if (!seen.has(sw.siteId)) seen.set(sw.siteId, { siteId: sw.siteId, label: sw.isidPrefix || sw.serviceApp || `Site ${sw.siteId}`, location: sw.location || '' });
    });
    return [...seen.values()].sort((a, b) => a.siteId - b.siteId);
  })();
  const [feCfg, setFeCfg] = useState(() => {
    const existing = cfgFromSwitches(data.switches || []);
    if (existing) return existing;
    // feCfg.hubSiteId doubles as the CORE site for every interconnect mode
    const saved = feSites.find(s => s.siteId === (data.settings || {}).coreSiteId);
    const hub = saved || feSites.find(s => /^CO$/i.test(s.label)) || feSites[0];
    return { enabled: false, hubSiteId: hub ? hub.siteId : null, sites: {} };
  });
  // Sites that get DHCP relay (those with an L3 core) - the per-site table
  const dhcpRows = dhcpSiteRows(feSites, data.switches || []);
  const setDhcpSite = (siteId, patch) => setSettings(prev => {
    const k = String(siteId);
    const all = prev.dhcpSites || {};
    return { ...prev, dhcpSites: { ...all, [k]: { ...(all[k] || {}), ...patch } } };
  });
  const setFeSite = (siteId, patch) => setFeCfg(prev => ({ ...prev, sites: { ...prev.sites, [siteId]: { ...(prev.sites[siteId] || {}), ...patch } } }));

  // How the sites are connected decides which cores get the onboarding
  // gateway and an uplink (see utils/siteServices.js). Unknown projects start
  // as "one fabric": the safe default - a missing gateway only delays
  // onboarding, while extra gateways on the shared onboarding I-SID break it.
  const [interconnect, setInterconnect] = useState(() =>
    (data.settings || {}).siteInterconnect
    || (cfgFromSwitches(data.switches || []) ? 'extend' : null)
    || interconnectFromArchitecture((data.settings || {}).fabricArchitecture)
    || 'single');
  const chooseInterconnect = (mode) => {
    setInterconnect(mode);
    setFeCfg(prev => ({ ...prev, enabled: mode === 'extend' }));
  };
  const [svc, setSvc] = useState(() => siteServicesFromSwitches(data.switches || [], data.settings || {}));
  const setSvcSite = (siteId, patch) => setSvc(prev => ({ ...prev, sites: { ...prev.sites, [siteId]: { ...(prev.sites[siteId] || {}), ...patch } } }));
  const setUplink = (siteId, patch) => setSvc(prev => {
    const cur = prev.sites[siteId] || {};
    return { ...prev, sites: { ...prev.sites, [siteId]: { ...cur, uplink: { ...(cur.uplink || {}), ...patch } } } };
  });
  // Routing toward the ISP (siloed sites only, one setting per district)
  const [ispRouting, setIspRouting] = useState(() => ({ ...defaultIspRouting(), ...((data.settings || {}).ispRouting || {}) }));
  // Fabric Extend is on exactly when the interconnect says so (and 2+ sites)
  const feEff = { ...feCfg, enabled: interconnect === 'extend' && feSites.length >= 2 };
  const svcSiteIds = serviceSiteIds(interconnect, feCfg.hubSiteId, feSites.map(s => s.siteId));

  // "Same at every site" for uplink VLAN / name / port (v2.19): the first
  // ticked site's value is used everywhere. Starts ticked when the sites
  // already agree (VLAN and name also when all blank - the usual case).
  const SAME_FIELDS = ['vlanId', 'name', 'port'];
  const [uplinkSame, setUplinkSame] = useState(() => {
    const ups = Object.values(svc.sites).map(s => s.uplink || {});
    const out = {};
    SAME_FIELDS.forEach(f => {
      const vals = ups.map(u => String(u[f] ?? '').trim());
      const filled = vals.filter(Boolean);
      const agree = new Set(filled).size <= 1;
      out[f] = f === 'port' ? agree && filled.length === vals.length && filled.length > 0 : agree && (filled.length === 0 || filled.length === vals.length);
    });
    return out;
  });
  const sameOn = svcSiteIds.length >= 2;
  const uplinkMasterId = svcSiteIds.find(id => ((svc.sites[id] || {}).uplink || {}).include) ?? svcSiteIds[0];
  // svc with the shared values applied - what gets validated and saved
  const svcEff = (() => {
    if (!sameOn) return svc;
    const m = (svc.sites[uplinkMasterId] || {}).uplink || {};
    const sites = { ...svc.sites };
    svcSiteIds.forEach(id => {
      const cur = sites[id] || {};
      const u = { ...(cur.uplink || {}) };
      SAME_FIELDS.forEach(f => { if (uplinkSame[f]) u[f] = m[f] ?? ''; });
      sites[id] = { ...cur, uplink: u };
    });
    return { ...svc, sites };
  })();
  const setAllUplinkInclude = (on) => setSvc(prev => {
    const sites = { ...prev.sites };
    svcSiteIds.forEach(id => { const cur = sites[id] || {}; sites[id] = { ...cur, uplink: { ...(cur.uplink || {}), include: on } }; });
    return { ...prev, sites };
  });

  // ---- Design step layout (v2.20): collapsible sections ----
  // Wizard projects already answered "how are the sites connected", so that
  // section starts collapsed with the wizard's answer as its summary.
  const fromWizard = !!(data.settings && data.settings.fabricArchitecture);
  const [openSecs, setOpenSecs] = useState(() => ({
    connect: !fromWizard, uplinks: true, routing: true, system: false,
    environment: false, banner: false, segvrf: false, serials: hasSavedSerials
  }));
  const toggleSec = (id) => setOpenSecs(prev => ({ ...prev, [id]: !prev[id] }));
  const setAllSecs = (on) => setOpenSecs(prev => Object.fromEntries(Object.keys(prev).map(k => [k, on])));
  // A validation error opens (and scrolls to) the section that needs fixing
  const fail = (sec, msg) => {
    setOpenSecs(prev => ({ ...prev, [sec]: true }));
    setTimeout(() => {
      const el = document.getElementById(`sec-${sec}`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // Some browsers skip smooth scrolling (reduced motion, background tabs) - make sure it lands
      setTimeout(() => {
        const top = el.getBoundingClientRect().top;
        if (top < 0 || top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start' });
      }, 700);
    }, 60);
    onError(msg);
  };

  const handleSerialChange = (switchName, value) => {
    setSerialMap({
      ...serialMap,
      [switchName]: value
    });
  };

  const handleSettingChange = (key, value) => {
    setSettings({
      ...settings,
      [key]: value
    });
  };

  const handleBulkImportComplete = (importedMap) => {
    // Convert imported map to proper structure
    const structuredMap = {};
    Object.entries(importedMap).forEach(([switchName, serial]) => {
      const switchData = data.switches.find(s => s.name === switchName);
      if (switchData) {
        structuredMap[switchName] = {
          serial: serial,
          serialNumber: serial,
          siteId: switchData.siteId,
          site: switchData.siteId,
          type: switchData.type,
          location: switchData.location
        };
      }
    });
    setSerialMap(structuredMap);
    setSerialMode('manual'); // Show manual mode to allow edits
    setShowBulkModal(false);
  };

  const validateSerials = () => {
    // If skipping serials, no validation needed
    if (skipSerials) {
      return true;
    }

    // If serial mode is set, require all serials
    if (serialMode) {
      for (const sw of data.switches) {
        const serial = serialMap[sw.name];
        if (!serial || (typeof serial === 'string' && serial.trim() === '') || 
            (typeof serial === 'object' && (!serial.serial || serial.serial.trim() === ''))) {
          fail('serials', `Serial number required for switch: ${sw.name} - or clear them here and add them on Serials & Download`);
          return false;
        }
      }
    }
    return true;
  };

  const handleNext = () => {
    if (validateSerials()) {
      // Build properly structured serialMap
      const structuredSerialMap = {};
      
      if (!skipSerials && serialMode) {
        data.switches.forEach(sw => {
          const serial = serialMap[sw.name];
          if (serial) {
            // Handle both string and object formats
            if (typeof serial === 'string') {
              structuredSerialMap[sw.name] = {
                serial: serial,
                serialNumber: serial,
                siteId: sw.siteId,
                site: sw.siteId,
                type: sw.type,
                location: sw.location
              };
            } else if (typeof serial === 'object') {
              structuredSerialMap[sw.name] = serial;
            }
          }
        });
      }

      console.log('DEBUG Configure: skipSerials =', skipSerials);
      console.log('DEBUG Configure: serialMode =', serialMode);
      console.log('DEBUG Configure: structuredSerialMap =', structuredSerialMap);

      if (!WEB_PASSWORD_RE.test(String(settings.webPassword || '').trim())) {
        fail('system', 'Web server password: 8-20 characters, letters, digits and @ # * only');
        return;
      }

      const dhcpErr = dhcpError(settings, dhcpRows);
      if (dhcpErr) {
        fail('system', dhcpErr);
        return;
      }

      const segErr = validateSegVrf(segVrf, vlanServices);
      if (segErr) {
        fail('segvrf', segErr);
        return;
      }

      const feErr = validateFabricExtend(feEff, feSites, data.switches, vlanServices.map(v => v.vlanId));
      if (feErr) {
        fail('connect', feErr);
        return;
      }

      const svcErr = validateSiteServices(svcEff, interconnect, feCfg.hubSiteId, feSites, data.switches, vlanServices.map(v => v.vlanId), feEff);
      if (svcErr) {
        fail('uplinks', svcErr);
        return;
      }

      const siloed = interconnect === 'siloed';
      if (siloed && ispRouting.protocol !== 'none') {
        const routeErr = validateIspRouting(ispRouting, svcSiteIds);
        if (routeErr) {
          fail('routing', `Routing toward the ISP: ${routeErr}`);
          return;
        }
      }

      // Left-out uplink pieces are allowed (decision: warnings pass with a
      // confirm); the configs carry a comment for each one
      const leftOut = uplinkLeftOut(svcEff, interconnect, feCfg.hubSiteId, feSites);
      const notes = [];
      if (leftOut.length) {
        const proto = siloed && ['ospf', 'rip', 'bgp'].includes(ispRouting.protocol) ? ispRouting.protocol.toUpperCase() : null;
        const lines = leftOut.map(x => `• ${x.label}: ${x.all ? 'uplink left out' : `missing ${x.missing.join(', ')}`}${proto && (x.all || x.missing.includes('IP/prefix')) ? ` (${proto} left out too)` : ''}`);
        notes.push(`These uplink items are left out. Each config will carry a comment saying what's missing and the commands to add:\n\n${lines.slice(0, 15).join('\n')}${lines.length > 15 ? `\n…and ${lines.length - 15} more` : ''}`);
      }
      // No DHCP server is allowed too: relay is left out and commented
      const noDhcp = dhcpMissing(settings, dhcpRows);
      if (noDhcp.length) {
        notes.push(settings.dhcpMode === 'site'
          ? `No DHCP server for ${noDhcp.map(r => r.label).slice(0, 15).join(', ')}${noDhcp.length > 15 ? ` and ${noDhcp.length - 15} more` : ''}: DHCP relay is left out of ${noDhcp.length > 1 ? 'those sites\'' : 'that site\'s'} configs, with the commands commented to add later.`
          : 'No DHCP server entered: DHCP relay is left out of every config, with the commands commented to add later.');
      }
      if (notes.length && !window.confirm(`${notes.join('\n\n')}\n\nContinue?`)) return;

      // Serials from this step win; otherwise keep any entered on Download
      const configureSerials = Object.keys(structuredSerialMap).length > 0;
      const keepDownload = !configureSerials && data.serialsFrom === 'download' && data.serialMap && Object.keys(data.serialMap).length > 0;
      const finalSerials = configureSerials ? structuredSerialMap : keepDownload ? data.serialMap : {};

      onNext({
        ...data,
        // FE tunnels, onboarding gateways and uplinks live on the site cores;
        // rebuilt every time so changing the interconnect (or a site) never
        // leaves a stale block behind
        switches: applySiteServices(applyFabricExtend(data.switches, feEff, feSites), svcEff, interconnect, feCfg.hubSiteId),
        serialMap: finalSerials,
        serialsFrom: configureSerials ? 'configure' : 'download',
        settings: {
          ...settings, ssidVlanIds, segmentedVrf: segVrf.enabled ? segVrf : null,
          siteInterconnect: interconnect, coreSiteId: feCfg.hubSiteId, onboardingGateway: svc.onboarding,
          ispRouting: siloed ? cleanIspRouting(ispRouting) : null
        },
        skipSerials: Object.keys(finalSerials).length === 0
      });
    }
  };

  const handleSkipSerials = () => {
    setSkipSerials(true);
    setSerialMode(null);
  };

  const handleSelectSerialMode = (mode) => {
    setSkipSerials(false);
    setSerialMode(mode);
    if (mode === 'bulk') {
      setShowBulkModal(true);
    }
  };

  const getSerialProgress = () => {
    if (!serialMode) return 0;
    const filled = Object.values(serialMap).filter(s => {
      if (typeof s === 'string') return s.trim();
      if (typeof s === 'object') return s.serial && s.serial.trim();
      return false;
    }).length;
    return Math.round((filled / data.switches.length) * 100);
  };

  // ---- one-line summaries for the collapsed sections ----
  const has = (v) => String(v ?? '').trim() !== '';
  const sec = {};
  const icTitle = (INTERCONNECTS.find(o => o.key === interconnect) || {}).title || interconnect;
  const coreLabel = (feSites.find(x => x.siteId === feCfg.hubSiteId) || {}).label;
  sec.connect = feSites.length < 2 ? 'Single site - its core gets the onboarding gateway and the uplink'
    : `${fromWizard ? 'Set in the wizard: ' : ''}${icTitle}${interconnect !== 'siloed' && coreLabel ? ` · core site ${coreLabel}` : ''}`;
  const leftOutNow = uplinkLeftOut(svcEff, interconnect, feCfg.hubSiteId, feSites);
  const upTotal = svcSiteIds.length;
  const upMissing = leftOutNow.filter(x => !x.all).length;
  const upOut = leftOutNow.filter(x => x.all).length;
  sec.uplinks = `${svc.onboarding ? 'Onboarding gateway on' : 'No onboarding gateway'} · uplinks: ${upTotal - upMissing - upOut} of ${upTotal} complete${upMissing ? `, ${upMissing} partial` : ''}${upOut ? `, ${upOut} left out` : ''}`;
  const routeName = { none: 'None - static default via the uplink', static: 'Static routes', ospf: 'OSPF', rip: 'RIPv2', bgp: 'BGP' }[ispRouting.protocol] || ispRouting.protocol;
  const pwOk = WEB_PASSWORD_RE.test(String(settings.webPassword || '').trim());
  const dhcpBad = dhcpError(settings, dhcpRows);
  const dhcpSet = dhcpRows.length - dhcpMissing(settings, dhcpRows).length;
  const dhcpText = dhcpBad ? 'DHCP needs fixing'
    : settings.dhcpMode === 'site' ? `DHCP per site: ${dhcpSet} of ${dhcpRows.length} set${dhcpSet < dhcpRows.length ? ' (rest left out)' : ''}`
    : `DHCP relay ${dhcpServersOf(settings).join(', ') || 'left out (commented)'}`;
  sec.system = `${dhcpText} · web password ${pwOk ? 'set' : 'needs fixing'}`;
  sec.environment = `Wireless: ${settings.extremeWireless === true ? `Extreme FA (${ssidVlanIds.length} SSID VLAN${ssidVlanIds.length === 1 ? '' : 's'})` : 'other'} · cameras: ${settings.cameraFaCapable !== false ? 'FA-capable' : 'other'} · multicast ${settings.enableSpbMulticast !== false ? 'on' : 'off'}`;
  sec.banner = has(settings.motdText) ? `"${settings.motdText.trim()}"` : 'Site name only (default)';
  sec.segvrf = segVrf.enabled ? `On · VRF ${segVrf.vrfName || '(name needed)'}` : 'Off';
  const serialText = (v) => (typeof v === 'string' ? v : (v && (v.serial || v.serialNumber)) || '');
  const serialsHere = Object.values(serialMap).filter(v => serialText(v).trim()).length;
  const serialsOnDownload = data.serialsFrom === 'download' && data.serialMap ? Object.keys(data.serialMap).length : 0;
  sec.serials = serialMode ? `${serialsHere} of ${data.switches.length} entered here`
    : serialsOnDownload ? `${serialsOnDownload} entered on Serials & Download - they stay there`
    : 'Add them here, or on Serials & Download right before you download';

  const sites = feSites.length;
  return (
    <div className="flow page-configure">
      <div className="flow-strip">
        <div className="flow-stat"><b>{sites}</b><span>Site{sites === 1 ? '' : 's'}</span></div>
        <div className="flow-stat"><b>{data.switches.length}</b><span>Switches</span></div>
        <div className="flow-stat"><b>{data.switches.filter(sw => sw.type === 'L3').length}</b><span>Layer 3</span></div>
        <div className="flow-stat"><b>{data.switches.filter(sw => sw.type === 'L2').length}</b><span>Layer 2</span></div>
        <div className="flow-stat"><b>{vlanServices.length}</b><span>VLANs</span></div>
      </div>

      <div className="flow-toolbar">
        <span>Open any section to change it. Collapsed sections keep their values.</span>
        <span className="flow-links">
          <button type="button" className="flow-link" onClick={() => setAllSecs(true)}>Expand all</button>
          <button type="button" className="flow-link" onClick={() => setAllSecs(false)}>Collapse all</button>
        </span>
      </div>

      <FlowSection id="connect" icon="fabric" title="How are the sites connected?" summary={sec.connect}
        pill={fromWizard ? 'From the wizard' : null} open={openSecs.connect} onToggle={toggleSec}>
        {fromWizard && (
          <div className="flow-callout">You answered this in the wizard. Change it only if the design changed.</div>
        )}
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
          This decides which cores get Fabric Extend tunnels, the onboarding gateway and an uplink.
        </p>
        {feSites.length < 2 ? (
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>This project has a single site — its core gets the onboarding gateway and the uplink.</div>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '760px' }}>
              {INTERCONNECTS.map(opt => (
                <label key={opt.key} style={{ fontSize: '0.88rem', cursor: 'pointer' }}>
                  <input type="radio" name="cfg-interconnect" checked={interconnect === opt.key} onChange={() => chooseInterconnect(opt.key)} />
                  {' '}<strong>{opt.title}</strong> <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>— {opt.desc}</span>
                </label>
              ))}
            </div>
            {interconnect === 'single' && (
              <div style={{ marginTop: '0.75rem', fontSize: '0.88rem' }}>
                <strong>Core site:</strong>{' '}
                <select value={feCfg.hubSiteId ?? ''} onChange={e => setFeCfg({ ...feCfg, hubSiteId: (feSites.find(x => String(x.siteId) === e.target.value) || {}).siteId })}
                  style={{ padding: '4px 6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)' }}>
                  {feSites.map(site => <option key={site.siteId} value={site.siteId}>{site.label} · Site {site.siteId}</option>)}
                </select>
              </div>
            )}
            {interconnect === 'extend' && (
              <div style={{ marginTop: '0.75rem' }}>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: '0 0 0.5rem' }}>
                  Fabric Extend tunnels each site to the hub (the core site) across the ISP so the whole district runs as <strong>one fabric</strong>.
                  When dark fiber arrives later, that site just swaps its tunnel for a fiber link — no I-SID, VLAN or subnet changes. {FE_PLATFORM_NOTE}
                </p>
                <div style={{ fontSize: '0.8rem', marginBottom: '8px', padding: '8px 10px', borderLeft: '3px solid #f59e0b', background: 'var(--canvas-bg)', borderRadius: '6px' }}>
                  ⚠️ <strong>MTU:</strong> {FE_MTU_NOTE}
                </div>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Site</th><th>Role</th><th>ISP port</th><th>ISP-facing IP/prefix</th><th>ISP gateway</th>
                    </tr>
                  </thead>
                  <tbody>
                    {feSites.map(site => {
                      const s = feCfg.sites[site.siteId] || {};
                      const isHub = site.siteId === feCfg.hubSiteId;
                      const needsWan = feEndpointIds(feCfg, [site.siteId]).length === 1;
                      const inp = { padding: '4px 6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: '0.85rem' };
                      return (
                        <tr key={site.siteId}>
                          <td><strong>{site.label}</strong> <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>· Site {site.siteId}{site.location ? ` · ${site.location}` : ''}</span></td>
                          <td>
                            <select style={inp} value={isHub ? 'hub' : (s.link === 'fiber' ? 'fiber' : 'extend')}
                              onChange={e => {
                                if (e.target.value === 'hub') setFeCfg({ ...feCfg, hubSiteId: site.siteId });
                                else {
                                  // demoting the hub: promote the first other site so there is always one
                                  const next = { ...feCfg, sites: { ...feCfg.sites, [site.siteId]: { ...s, link: e.target.value } } };
                                  if (isHub) next.hubSiteId = (feSites.find(x => x.siteId !== site.siteId) || {}).siteId;
                                  setFeCfg(next);
                                }
                              }}>
                              <option value="hub">Hub</option>
                              <option value="extend">Fabric Extend (ISP)</option>
                              <option value="fiber">Dark fiber</option>
                            </select>
                          </td>
                          {needsWan ? (
                            <>
                              <td><input style={{ ...inp, width: '70px' }} placeholder="1/48" value={s.wanPort || ''} onChange={e => setFeSite(site.siteId, { wanPort: e.target.value })} /></td>
                              <td><input style={{ ...inp, width: '140px' }} placeholder="203.0.113.2/30" value={s.wanIp || ''} onChange={e => setFeSite(site.siteId, { wanIp: e.target.value })} /></td>
                              <td><input style={{ ...inp, width: '120px' }} placeholder="203.0.113.1" value={s.ispGw || ''} onChange={e => setFeSite(site.siteId, { ispGw: e.target.value })} /></td>
                            </>
                          ) : (
                            <td colSpan={3} style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>native fabric NNI — no tunnel needed</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </FlowSection>

      <FlowSection id="uplinks" icon="cloud" title="Onboarding gateway & uplinks" summary={sec.uplinks}
        pill={leftOutNow.length ? `${leftOutNow.length} left out or partial` : 'Complete'} pillTone={leftOutNow.length ? 'warn' : 'ok'}
        open={openSecs.uplinks} onToggle={toggleSec}>
        <div style={{ overflowX: 'auto' }}>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', maxWidth: '900px' }}>
          The <strong>onboarding gateway</strong> puts an IP on onboarding VLAN {ONBOARDING_VLAN} (I-SID {ONBOARDING_ISID}) so new switches get DHCP, find Site Engine,
          and Site Engine pushes their final IP config. There is one per fabric: {interconnect === 'siloed' ? 'siloed, so every site core gets one.' : 'one fabric, so only the core site gets it.'}
          {' '}The <strong>uplink</strong> is the routed hand-off out of the fabric ({interconnect === 'siloed' ? 'the VLAN facing the ISP at each site' : 'the VLAN facing the firewall at the core site'}); its gateway becomes the default route{interconnect === 'siloed' ? ' unless the ISP routing below is OSPF, RIP or BGP' : ''}.
          {' '}Untick <strong>Configure uplink</strong> for a site (or leave fields blank) and FACE carries on: the config gets a comment listing what was left out, with the commands to add later.
        </p>
        <label style={{ fontSize: '0.9rem', cursor: 'pointer', fontWeight: 600 }}>
          <input type="checkbox" checked={!!svc.onboarding} onChange={e => setSvc({ ...svc, onboarding: e.target.checked })} />
          {' '}Configure the onboarding gateway
        </label>
        {(() => {
          const rows = feSites.filter(site => svcSiteIds.includes(site.siteId));
          const allOn = rows.length > 0 && rows.every(site => ((svc.sites[site.siteId] || {}).uplink || {}).include);
          const inp = { padding: '4px 6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: '0.85rem' };
          const off = { opacity: 0.45 };
          const sameBox = (f) => sameOn && (
            <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 500, color: 'var(--text-secondary)', cursor: 'pointer', marginTop: '2px', whiteSpace: 'nowrap' }} title="Use the first ticked site's value at every site">
              <input type="checkbox" checked={!!uplinkSame[f]} onChange={e => setUplinkSame({ ...uplinkSame, [f]: e.target.checked })} /> Same at every site
            </label>
          );
          return (
            <table className="table" style={{ marginTop: '0.5rem' }}>
              <thead>
                <tr style={{ verticalAlign: 'top' }}>
                  <th>Site</th>
                  {svc.onboarding && <th>Onboarding gateway</th>}
                  <th style={{ whiteSpace: 'nowrap' }}>
                    <label style={{ cursor: 'pointer' }} title="Tick or untick every site">
                      <input type="checkbox" checked={allOn} onChange={e => setAllUplinkInclude(e.target.checked)} /> Configure uplink
                    </label>
                  </th>
                  <th>Uplink VLAN{sameBox('vlanId')}</th>
                  <th>Name{sameBox('name')}</th>
                  <th>IP/prefix</th>
                  <th>Port{sameBox('port')}</th>
                  <th>Gateway</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(site => {
                  const s = svc.sites[site.siteId] || {};
                  const u = s.uplink || {};
                  const ue = (svcEff.sites[site.siteId] || {}).uplink || {};
                  const on = !!u.include;
                  const shared = (f) => sameOn && uplinkSame[f] && site.siteId !== uplinkMasterId;
                  const cellInput = (f, width, placeholder) => (
                    <input style={{ ...inp, width, ...(shared(f) ? { background: 'var(--bg-secondary, transparent)' } : {}) }}
                      placeholder={placeholder} disabled={!on || shared(f)}
                      title={shared(f) ? 'Same at every site - edit it on the first ticked site' : undefined}
                      value={(shared(f) ? ue[f] : u[f]) ?? ''} onChange={e => setUplink(site.siteId, { [f]: e.target.value })} />
                  );
                  const has = (v) => String(v ?? '').trim() !== '';
                  const missing = [!has(ue.ip) && 'IP', !has(ue.port) && 'port', !has(ue.nextHop) && 'gateway'].filter(Boolean);
                  const status = !on || !has(ue.vlanId)
                    ? <span style={{ color: '#b45309' }}>Left out - commented</span>
                    : missing.length ? <span style={{ color: '#b45309' }}>Missing {missing.join(', ')} - commented</span>
                    : <span style={{ color: '#15803d' }}>Complete</span>;
                  return (
                    <tr key={site.siteId}>
                      <td><strong>{site.label}</strong> <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>· Site {site.siteId}{site.location ? ` · ${site.location}` : ''}</span></td>
                      {svc.onboarding && <td><input style={{ ...inp, width: '130px' }} placeholder={`10.48.${site.siteId}.1/24`} value={s.onboardingIp || ''} onChange={e => setSvcSite(site.siteId, { onboardingIp: e.target.value })} /></td>}
                      <td style={{ textAlign: 'center' }}><input type="checkbox" aria-label={`Configure uplink for ${site.label}`} checked={on} onChange={e => setUplink(site.siteId, { include: e.target.checked })} /></td>
                      <td style={on ? undefined : off}>{cellInput('vlanId', '60px', '5')}</td>
                      <td style={on ? undefined : off}>{cellInput('name', '110px', interconnect === 'siloed' ? 'ISP-WAN' : 'FW-Uplink')}</td>
                      <td style={on ? undefined : off}>{cellInput('ip', '140px', '10.254.253.42/24')}</td>
                      <td style={on ? undefined : off}>{cellInput('port', '60px', '2/1')}</td>
                      <td style={on ? undefined : off}>{cellInput('nextHop', '120px', '10.254.253.1')}</td>
                      <td style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        })()}
        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px', maxWidth: '900px' }}>
          Add a DHCP scope for each onboarding subnet on your DHCP server. {interconnect === 'extend' ? 'Fabric Extend remote sites get no uplink: their ISP port is the tunnel, and everything else rides the fabric to the core. ' : ''}
          The Uplink columns (U-Y) in the Excel template pre-fill this table - partly filled rows are fine. An uplink needs at least its VLAN ID; the gateway needs the IP.
        </div>
        </div>
      </FlowSection>

      {interconnect === 'siloed' && feSites.length >= 2 && (
        <FlowSection id="routing" icon="cloud-mesh" title="Routing toward the ISP" summary={routeName}
          pill={ispRouting.protocol === 'none' ? null : ispRouting.protocol.toUpperCase()} open={openSecs.routing} onToggle={toggleSec}>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem', maxWidth: '900px' }}>
            How each siloed site's core exchanges routes with the ISP over its uplink. One setting for the whole district.
            With OSPF, RIP or BGP every route comes from the ISP, so there's no static default route.
          </p>
          <IspRoutingPanel value={ispRouting} onChange={setIspRouting} vlans={vlanServices} />
        </FlowSection>
      )}

      <FlowSection id="system" icon="stack" title="System settings" summary={sec.system}
        pill={dhcpBad ? 'Fix DHCP' : pwOk ? null : 'Fix password'} pillTone="err" open={openSecs.system} onToggle={toggleSec}>

        <div className="form-group">
          <label>DHCP servers</label>
          <div style={{ marginBottom: '6px' }}>
            {[['central', 'One set for the whole district'], ['site', 'Each site has its own']].map(([val, lbl]) => (
              <label key={val} style={{ marginRight: '16px', fontSize: '0.85rem', cursor: 'pointer', fontWeight: 400 }}>
                <input type="radio" name="cfg-dhcp-mode" checked={(settings.dhcpMode === 'site' ? 'site' : 'central') === val}
                  onChange={() => handleSettingChange('dhcpMode', val)} /> {lbl}
              </label>
            ))}
          </div>
          {settings.dhcpMode !== 'site' ? (
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '2px' }}>Server 1</div>
                <input type="text" aria-label="DHCP server 1" value={settings.dhcpServer1 || ''} placeholder="e.g. 10.1.1.10"
                  onChange={(e) => handleSettingChange('dhcpServer1', e.target.value)} style={{ width: '170px' }} />
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '2px' }}>Server 2 (optional)</div>
                <input type="text" aria-label="DHCP server 2" value={settings.dhcpServer2 || ''} placeholder="e.g. 10.1.1.11"
                  onChange={(e) => handleSettingChange('dhcpServer2', e.target.value)} style={{ width: '170px' }} />
              </div>
            </div>
          ) : (() => {
            const inp = { padding: '4px 6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: '0.85rem', width: '140px' };
            return (
              <table className="table" style={{ marginTop: '0.25rem', maxWidth: '760px' }}>
                <thead>
                  <tr><th>Site</th><th>Server 1</th><th>Server 2 (optional)</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {dhcpRows.map(site => {
                    const p = (settings.dhcpSites || {})[String(site.siteId)] || {};
                    const n = dhcpServersOf(settings, site.siteId).length;
                    return (
                      <tr key={site.siteId}>
                        <td><strong>{site.label}</strong> <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>· Site {site.siteId}{site.location ? ` · ${site.location}` : ''}</span></td>
                        <td><input style={inp} aria-label={`DHCP server 1 for ${site.label}`} placeholder="e.g. 10.1.1.10" value={p.server1 || ''} onChange={e => setDhcpSite(site.siteId, { server1: e.target.value })} /></td>
                        <td><input style={inp} aria-label={`DHCP server 2 for ${site.label}`} value={p.server2 || ''} onChange={e => setDhcpSite(site.siteId, { server2: e.target.value })} /></td>
                        <td style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                          {n ? <span style={{ color: '#15803d' }}>{n} server{n > 1 ? 's' : ''}</span> : <span style={{ color: '#b45309' }}>Left out - commented</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}
          <div className="help-text">
            The servers every routed VLAN (and the onboarding gateway) relays DHCP to. Only the servers entered are written.
            With none, the configs leave DHCP relay out and carry the commands as comments to add later.
            The DHCP columns (Z-AB) in the Excel template pre-fill this.
          </div>
        </div>

        <div className="form-group">
          <label>Web server password (district)</label>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', maxWidth: '420px' }}>
            <input
              type="text"
              value={settings.webPassword || ''}
              maxLength={20}
              onChange={(e) => handleSettingChange('webPassword', e.target.value.replace(/[^A-Za-z0-9@#*]/g, ''))}
              style={{ fontFamily: 'Consolas, monospace' }}
            />
            <button type="button" className="btn btn-secondary btn-small"
              onClick={() => handleSettingChange('webPassword', generateWebPassword((data.settings && data.settings.districtName) || data.districtName))}>
              Regenerate
            </button>
          </div>
          <div className="help-text">
            Entered after <code>web-server enable</code> on every switch. Letters, digits and @ # * only, 8-20 characters.
            It is written in clear text in the configs, so change it after deployment.
          </div>
        </div>
      </FlowSection>

      <FlowSection id="environment" icon="ap" title="Environment" summary={sec.environment} open={openSecs.environment} onToggle={toggleSec}>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
          These answers keep the .cfg files clean — only the commands your environment actually needs.
        </p>
        <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' }}>Wireless vendor</div>
            {[['Extreme (Fabric Attach)', true], ['Other', false]].map(([lbl, val]) => (
              <label key={lbl} style={{ marginRight: '12px', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="radio" name="cfg-wenv" checked={(settings.extremeWireless === true) === val}
                  onChange={() => setSettings({ ...settings, extremeWireless: val })} /> {lbl}
              </label>
            ))}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>SSID VLANs ride Fabric Attach — skipped on L2 access switches</div>
            {settings.extremeWireless === true && (
              <div style={{ marginTop: '8px', padding: '8px 10px', background: 'var(--canvas-bg)', borderRadius: '8px', maxWidth: '360px' }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, marginBottom: '4px' }}>Which VLANs are allotted to SSIDs?</div>
                {vlanServices.map(v => (
                  <label key={v.vlanId} style={{ display: 'block', fontSize: '0.82rem', cursor: 'pointer', padding: '1px 0' }}>
                    <input type="checkbox" checked={ssidVlanIds.includes(v.vlanId)} onChange={() => toggleSsidVlan(v.vlanId)} />
                    {' '}VLAN {v.vlanId} — {v.name}
                  </label>
                ))}
                <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                  Checked VLANs stay on the L3 core (gateway + I-SID) but are NOT configured on L2 access switches — the APs add them via Fabric Attach.
                </div>
              </div>
            )}
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' }}>Camera vendor</div>
            {[['Verkada / Axis (≥12.0) / i-PRO', true], ['Other / none', false]].map(([lbl, val]) => (
              <label key={lbl} style={{ marginRight: '12px', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="radio" name="cfg-cenv" checked={(settings.cameraFaCapable !== false) === val}
                  onChange={() => setSettings({ ...settings, cameraFaCapable: val })} /> {lbl}
              </label>
            ))}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>FA-capable cameras get the auto-sense fa camera line; others omit it</div>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '4px' }}>IP Multicast (L2 + L3 Fabric)</div>
            {[['Enabled', true], ['Disabled', false]].map(([lbl, val]) => (
              <label key={lbl} style={{ marginRight: '12px', fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="radio" name="cfg-menv" checked={(settings.enableSpbMulticast !== false) === val}
                  onChange={() => setSettings({ ...settings, enableSpbMulticast: val })} /> {lbl}
              </label>
            ))}
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Enabled: spb-multicast on L3 SVIs, Multicast config-lite on L2 C-VLANs (GRT), global SPBM enable</div>
          </div>
        </div>
      </FlowSection>

      <FlowSection id="banner" icon="enterprise" title="Login banner (MOTD)" summary={sec.banner} open={openSecs.banner} onToggle={toggleSec}>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
          Shown when someone logs in to any switch. Use <code>{'{site}'}</code>, <code>{'{switch}'}</code> or <code>{'{siteId}'}</code> to fill in each switch's details.
          Leave blank to show just the site name.
        </p>
        <input
          style={{ width: '100%', maxWidth: '720px', padding: '8px 10px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: '0.9rem', boxSizing: 'border-box' }}
          maxLength={400}
          placeholder="e.g. {site} - {switch} - Authorized access only. Activity is monitored."
          value={settings.motdText || ''}
          onChange={e => setSettings({ ...settings, motdText: e.target.value.replace(/"/g, '') })}
        />
        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
          Preview for {data.switches[0]?.name || 'a switch'}:{' '}
          <em>{(settings.motdText || '').trim()
            ? settings.motdText.replaceAll('{site}', data.switches[0]?.location || 'SITE').replaceAll('{switch}', data.switches[0]?.name || 'SWITCH').replaceAll('{siteId}', String(data.switches[0]?.siteId ?? ''))
            : (data.switches[0]?.location || 'site name')}</em>
        </div>
      </FlowSection>

      <FlowSection id="segvrf" icon="firewall" title="Segmented VRF (Fabric Engine 9.4+)" summary={sec.segvrf}
        pill={segVrf.enabled ? 'On' : 'Optional'} pillTone={segVrf.enabled ? '' : 'muted'} open={openSecs.segvrf} onToggle={toggleSec}>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.75rem' }}>
          Available to every project - whether it came from the wizard, the template, or your own Excel file.
        </p>
        <SegmentedVrfPanel services={vlanServices} value={segVrf} onChange={setSegVrf} />
      </FlowSection>

      <FlowSection id="serials" icon="switch" title="Serial numbers" summary={sec.serials}
        pill={serialMode ? `${serialsHere} / ${data.switches.length}` : 'Optional'} pillTone={serialMode ? (serialsHere === data.switches.length ? 'ok' : '') : 'muted'}
        open={openSecs.serials} onToggle={toggleSec}>
        <p className="flow-note">
          Enter them here, or on the <strong>Serials & Download</strong> step right before downloading. If you enter them here, that step won't ask again.
          They feed mgmt.csv and the Site Engine onboarding CSV.
          {serialsOnDownload > 0 && <><br /><strong>{serialsOnDownload} serial number(s) already entered on Serials & Download</strong> - they stay there unless you enter them here.</>}
        </p>
        {!serialMode ? (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="flow-btn" onClick={() => handleSelectSerialMode('manual')}>Type them in</button>
            <button type="button" className="flow-btn" onClick={() => handleSelectSerialMode('bulk')}>Import CSV / Excel</button>
            {skipSerials
              ? <span className="flow-pill muted">You'll be asked on Serials & Download</span>
              : <button type="button" className="flow-btn ghost" onClick={handleSkipSerials}>Add them on Serials & Download instead</button>}
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                <strong style={{ color: 'var(--text-primary)' }}>{serialsHere} of {data.switches.length}</strong> entered - all are needed when you enter them here
              </span>
              <span style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="flow-btn ghost" onClick={() => { setSerialMode(null); setSerialMap({}); }}>Clear and choose again</button>
                <button type="button" className="flow-btn" onClick={() => setShowBulkModal(true)}>Import CSV / Excel</button>
              </span>
            </div>
            <div className="flow-progress"><div style={{ width: `${getSerialProgress()}%` }} /></div>
            <div className="dl-serial-table">
              <table className="table">
                <thead><tr><th>Switch</th><th>Type</th><th>Site</th><th>Serial number</th></tr></thead>
                <tbody>
                  {data.switches.map(sw => (
                    <tr key={sw.name}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>{sw.name}</td>
                      <td>{sw.type}</td>
                      <td>{sw.siteId}</td>
                      <td>
                        <input className="flow-input" style={{ width: '210px' }} placeholder="e.g. JA072336G-00237"
                          aria-label={`Serial number for ${sw.name}`} value={serialText(serialMap[sw.name])}
                          onChange={(e) => handleSerialChange(sw.name, e.target.value)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </FlowSection>

      <div className="flow-footer">
        <span className="flow-footer-note">
          {leftOutNow.length ? `${leftOutNow.length} uplink item${leftOutNow.length === 1 ? '' : 's'} left out - you'll confirm before continuing` : 'Next: every switch is checked before anything is generated'}
        </span>
        <div className="flow-footer-actions">
          <button type="button" className="flow-btn primary" onClick={handleNext}>
            Review & Validate <span className="arrow">→</span>
          </button>
        </div>
      </div>

      {showBulkModal && (
        <BulkImportModal
          switches={data.switches}
          onImport={handleBulkImportComplete}
          onClose={() => setShowBulkModal(false)}
        />
      )}
    </div>
  );
}

export default Configure;
