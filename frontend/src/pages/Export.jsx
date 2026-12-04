import React, { useEffect, useState } from 'react';
import tokenService from '../services/tokenService.js';
import BulkImportModal from '../components/BulkImportModal';
import { runFabricValidation } from '../components/ValidationPanel.jsx';

// Serial numbers (v2.19): asked here, right before the package is built,
// unless they were already entered on the Design step - then this step
// only shows a summary (Claudio: "if I select it on design then it should
// not show up on download").
const serialText = (v) => (typeof v === 'string' ? v : (v && (v.serial || v.serialNumber)) || '');

function Export({ data, onBack, onUpdate, onGoTo }) {
  const [loading, setLoading] = useState(false);
  // Safety net: errors block the package here too (e.g. a project opened
  // straight onto this step). null = not checked yet / couldn't run.
  const [valErrors, setValErrors] = useState(null);
  useEffect(() => {
    let live = true;
    runFabricValidation(data.switches, data.settings)
      .then(r => { if (live) setValErrors(r.checks.filter(c => c.type === 'error')); })
      .catch(() => { if (live) setValErrors(null); });
    return () => { live = false; };
  }, [data.switches, data.settings]);
  const blocked = Array.isArray(valErrors) && valErrors.length > 0;
  const goTo = (name) => (onGoTo ? onGoTo(name) : onBack && onBack());
  const [expandedSites, setExpandedSites] = useState({});
  const savedSerialCount = data.serialMap ? Object.keys(data.serialMap).length : 0;
  const fromConfigure = data.serialsFrom === 'configure' || (data.serialsFrom === undefined && savedSerialCount > 0);
  const [serials, setSerials] = useState(() => {
    const out = {};
    if (!fromConfigure) Object.entries(data.serialMap || {}).forEach(([k, v]) => { out[k] = serialText(v); });
    return out;
  });
  const [showBulk, setShowBulk] = useState(false);
  const [serialFilter, setSerialFilter] = useState('');

  const structuredSerials = (map) => {
    const out = {};
    (data.switches || []).forEach(sw => {
      const s = String(map[sw.name] || '').trim();
      if (s) out[sw.name] = { serial: s, serialNumber: s, siteId: sw.siteId, site: sw.siteId, type: sw.type, location: sw.location };
    });
    return out;
  };
  const updateSerials = (next) => {
    setSerials(next);
    const sm = structuredSerials(next);
    if (onUpdate) onUpdate({ ...data, serialMap: sm, serialsFrom: 'download', skipSerials: Object.keys(sm).length === 0 });
  };
  const effectiveSerialMap = fromConfigure ? (data.serialMap || {}) : structuredSerials(serials);
  const serialCount = Object.keys(effectiveSerialMap).length;
  const totalSwitches = data.switches?.length || 0;

  const downloadAsZip = async (filesToDownload, zipName) => {
    try {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      
      script.onload = async () => {
        const JSZip = window.JSZip;
        const zip = new JSZip();

        console.log(`📦 Adding ${filesToDownload.length} files to ZIP...`);

        // Add files - ensure content is STRING
        filesToDownload.forEach((file, idx) => {
          try {
            // Convert to string if it's an object
            let content = file.content;
            if (typeof content !== 'string') {
              console.log(`⚠️ File ${idx} (${file.filename}): Converting object to string`);
              content = JSON.stringify(content, null, 2);
            }

            zip.file(file.filename, content);
            console.log(`✅ Added: ${file.filename} (${content.length} bytes)`);
          } catch (error) {
            console.error(`❌ Error adding file ${file.filename}:`, error);
          }
        });

        console.log('💾 Generating ZIP blob...');

        // Generate ZIP
        const blob = await zip.generateAsync({ type: 'blob' });
        console.log(`✅ ZIP generated: ${blob.size} bytes`);

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = zipName;
        document.body.appendChild(link);
        
        console.log(`⬇️ Triggering download: ${zipName}`);
        link.click();
        
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        console.log('✅ ZIP download complete');
      };

      script.onerror = (error) => {
        console.error('❌ Failed to load JSZip from CDN:', error);
        alert('Error: Could not load ZIP library from CDN. Check internet connection.');
      };

      document.head.appendChild(script);
    } catch (error) {
      console.error('❌ ZIP error:', error);
      alert(`Error: ${error.message}`);
    }
  };

  const downloadAllFiles = async () => {
    if (blocked) {
      alert(`${valErrors.length} validation error${valErrors.length === 1 ? '' : 's'} must be fixed first - go back to Review & Validate.`);
      return;
    }
    const skip = serialCount === 0;
    if (serialCount < totalSwitches) {
      const missingN = totalSwitches - serialCount;
      const msg = skip
        ? 'No serial numbers entered.\n\nThe package will not include mgmt.csv or the Serials CSV, and the Site Engine CSV gets TBD placeholders.\n\nDownload anyway?'
        : `${missingN} of ${totalSwitches} switches have no serial number.\n\nThey get a TBD placeholder in the Site Engine CSV and are left out of mgmt.csv.\n\nDownload anyway?`;
      if (!window.confirm(msg)) return;
    }
    setLoading(true);
    try {
      console.log('🔄 Fetching configurations...');

      const response = await fetch('/api/generate/all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': tokenService.getAuthHeader()
        },
        body: JSON.stringify({
          switches: data.switches,
          serialMap: effectiveSerialMap,
          settings: data.settings || {},
          skipSerials: skip,
          districtName: data.districtName || 'District'
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const result = await response.json();
      console.log('✅ Backend response received');

      const { configs, csv, siteEngine, mgmtCsv } = result;
      const filesToDownload = [];

      // Group switches by site
      const sites = new Map();
      data.switches.forEach(sw => {
        if (!sites.has(sw.siteId)) {
          sites.set(sw.siteId, {
            name: sw.location || `Site${sw.siteId}`,
            switches: []
          });
        }
        sites.get(sw.siteId).switches.push(sw);
      });

      console.log(`📍 Total sites: ${sites.size}`);

      let txtCount = 0, cfgCount = 0, csvCount = 0;

      // Extract files per site
      sites.forEach((siteInfo, siteId) => {
        const siteNameClean = siteInfo.name.replace(/\s+/g, '_');
        const folderName = `${siteNameClean}`;

        // Per-switch .txt files
        if (configs) {
          siteInfo.switches.forEach(sw => {
            const switchKey = Object.keys(configs).find(key => 
              configs[key].filename && configs[key].filename.includes(sw.name)
            );
            
            if (switchKey && configs[switchKey]) {
              const fileData = configs[switchKey];
              let content = fileData.content || fileData;

              // Ensure content is string
              if (typeof content !== 'string') {
                content = JSON.stringify(content);
              }

              filesToDownload.push({
                filename: `${folderName}/${fileData.filename || switchKey}`,
                content: content
              });
              txtCount++;
            }
          });
        }

      });

      // Site Engine onboarding: one config template + one CSV for the whole
      // district (both go to /root on Site Engine)
      if (siteEngine && siteEngine.template && siteEngine.csv) {
        filesToDownload.push({ filename: `SiteEngine/${siteEngine.template.filename}`, content: siteEngine.template.content });
        filesToDownload.push({ filename: `SiteEngine/${siteEngine.csv.filename}`, content: siteEngine.csv.content });
        cfgCount++;
        csvCount++;
      }

      // Add CSVs (global)
      if (csv && !skip) {
        let csvContent = csv.content;
        if (typeof csvContent !== 'string') {
          csvContent = JSON.stringify(csvContent);
        }
        filesToDownload.push({
          filename: csv.filename,
          content: csvContent
        });
        csvCount++;
      }

      if (mgmtCsv && !skip) {
        let mgmtContent = mgmtCsv.content;
        if (typeof mgmtContent !== 'string') {
          mgmtContent = JSON.stringify(mgmtContent);
        }
        filesToDownload.push({
          filename: mgmtCsv.filename,
          content: mgmtContent
        });
        csvCount++;
      }

      console.log(`📊 Files ready: ${txtCount} .txt, ${cfgCount} .cfg, ${csvCount} .csv`);
      console.log(`📋 File details:`, filesToDownload.map(f => ({ 
        filename: f.filename, 
        contentType: typeof f.content, 
        contentLength: f.content?.length 
      })));

      if (filesToDownload.length === 0) {
        alert('⚠️ No files generated');
        setLoading(false);
        return;
      }

      // Create ZIP
      const zipName = `${data.districtName || 'District'}-Configs.zip`;
      await downloadAsZip(filesToDownload, zipName);

      alert(`✅ ${filesToDownload.length} files packaged!\n\n📄 ${txtCount} .txt\n⚙️ ${cfgCount} .cfg\n📊 ${csvCount} .csv`);
      setLoading(false);

    } catch (error) {
      console.error('❌ Error:', error);
      alert(`Error: ${error.message}`);
      setLoading(false);
    }
  };

  const siteSwitches = {};
  data.switches?.forEach(sw => {
    if (!siteSwitches[sw.siteId]) siteSwitches[sw.siteId] = { location: sw.location, switches: [] };
    siteSwitches[sw.siteId].switches.push(sw);
  });

  const l3Count = data.switches?.filter(s => s.type === 'L3').length || 0;
  const l2Count = data.switches?.filter(s => s.type === 'L2').length || 0;
  const district = data.districtName || 'District';
  const fileBase = district.replace(/[^A-Za-z0-9_-]+/g, '') || 'District'; // as siteEngineTemplate.js names it
  const serialsBase = district.replace(/\s+/g, ''); // as generate.js names it
  const hasSerials = serialCount > 0;
  const totalFiles = l3Count + l2Count + 2 + (hasSerials ? 2 : 0);
  const siteCount = Object.keys(siteSwitches).length;
  const visibleSwitches = (data.switches || []).filter(sw => !serialFilter || sw.name.toLowerCase().includes(serialFilter.toLowerCase()));

  const fileRow = (icon, title, detail, dim) => (
    <div className={`dl-file${dim ? ' dim' : ''}`}>
      <span className="flow-icon">{icon === "csv" ? <span className="flow-icon-text">CSV</span> : <img src={`/icons/${icon}.svg`} alt="" />}</span>
      <span><strong>{title}</strong><small>{detail}</small></span>
      <span className={`flow-pill ${dim ? 'muted' : 'ok'}`}>{dim ? 'Needs serials' : 'Included'}</span>
    </div>
  );

  return (
    <div className="flow page-export">
      <div className="flow-strip">
        <div className="flow-stat"><b>{siteCount}</b><span>Site{siteCount === 1 ? '' : 's'}</span></div>
        <div className="flow-stat"><b>{l3Count}</b><span>Layer 3</span></div>
        <div className="flow-stat"><b>{l2Count}</b><span>Layer 2</span></div>
        <div className="flow-stat"><b>{serialCount}<span style={{ fontSize: '1rem', color: 'var(--text-secondary)' }}> / {totalSwitches}</span></b><span>Serial numbers</span></div>
        <div className="flow-stat"><b>{totalFiles}</b><span>Files in the ZIP</span></div>
      </div>

      {/* Serial numbers - right before the package (mgmt.csv and the Site Engine CSV use them) */}
      {fromConfigure ? (
        <div className="flow-callout ok">
          <span><strong>Serial numbers entered on Design</strong> ({serialCount} of {totalSwitches}). To change them, go back to{' '}
            <button type="button" className="flow-link" onClick={() => goTo('Design')}>Design</button>.</span>
        </div>
      ) : (
        <section id="sec-serials" className="flow-section open">
          <div className="flow-section-head static">
            <span className="flow-icon"><img src="/icons/switch.svg" alt="" /></span>
            <span style={{ minWidth: 0 }}>
              <span className="flow-title">Serial numbers</span>
              <span className="flow-summary">Used by mgmt.csv, the Serials CSV and the Site Engine onboarding CSV. Optional - missing ones become TBD placeholders.</span>
            </span>
            <span className={`flow-pill ${serialCount === totalSwitches ? 'ok' : ''}`}>{serialCount} / {totalSwitches}</span>
            <span />
          </div>
          <div className="flow-section-body">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              {totalSwitches > 12
                ? <input type="search" className="flow-input" style={{ width: '260px' }} placeholder="Filter switches..." value={serialFilter} onChange={e => setSerialFilter(e.target.value)} />
                : <span />}
              <span style={{ display: 'flex', gap: '8px' }}>
                {serialCount > 0 && <button type="button" className="flow-btn ghost" onClick={() => { if (window.confirm('Clear every serial number on this step?')) updateSerials({}); }}>Clear</button>}
                <button type="button" className="flow-btn" onClick={() => setShowBulk(true)}>Import CSV / Excel</button>
              </span>
            </div>
            <div className="flow-progress"><div style={{ width: `${totalSwitches ? Math.round(serialCount / totalSwitches * 100) : 0}%` }} /></div>
            <div className="dl-serial-table">
              <table className="table">
                <thead><tr><th>Switch</th><th>Type</th><th>Site</th><th>Serial number</th></tr></thead>
                <tbody>
                  {visibleSwitches.map(sw => (
                    <tr key={sw.name}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.84rem' }}>{sw.name}</td>
                      <td>{sw.type}</td>
                      <td>{sw.siteId}</td>
                      <td>
                        <input type="text" className="flow-input" style={{ width: '210px' }} placeholder="e.g. JA072336G-00237" value={serials[sw.name] || ''}
                          aria-label={`Serial number for ${sw.name}`}
                          onChange={e => updateSerials({ ...serials, [sw.name]: e.target.value })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
      {showBulk && (
        <BulkImportModal
          switches={data.switches}
          onImport={(imported) => { updateSerials({ ...serials, ...imported }); setShowBulk(false); }}
          onClose={() => setShowBulk(false)}
        />
      )}

      {/* The package */}
      <div className="dl-package">
        <div className="dl-files">
          <h3>What's in the package</h3>
          <p>One ZIP, with a folder per site and a SiteEngine folder for the onboarding workflows.</p>
          {fileRow('switch', `${l3Count + l2Count} switch configs (${l3Count} L3 · ${l2Count} L2)`, 'One .txt per switch, in a folder per site - paste on the console or push from Site Engine')}
          {fileRow('cloud', 'Site Engine config template', `SiteEngine/${fileBase}-Template.cfg - for the Apply Config Template workflow`)}
          {fileRow('cloud-local', 'Site Engine onboarding CSV', `SiteEngine/${fileBase}-SiteEngine.csv - indexed by serial number${serialCount < totalSwitches ? ', TBD where one is missing' : ''}`)}
          {fileRow('csv', 'mgmt.csv', hasSerials ? `Serial number → management IP for ${serialCount} switch${serialCount === 1 ? '' : 'es'}` : 'Serial number → management IP', !hasSerials)}
          {fileRow('csv', 'Serials CSV', `${serialsBase}-Serials.csv`, !hasSerials)}
        </div>
        <div className="dl-cta">
          <div>
            <h3>{blocked ? 'Fix validation errors first' : 'Ready to generate'}</h3>
            <p>{totalFiles} files · <code>{district}-Configs.zip</code></p>
          </div>
          {blocked && (
            <div className="dl-blocked">
              {valErrors.length} validation error{valErrors.length === 1 ? '' : 's'}: {valErrors.map(c => c.check).join(', ')}.{' '}
              <button type="button" className="flow-link" style={{ color: '#fff', textDecoration: 'underline' }} onClick={() => goTo('Review')}>Go to Review & Validate</button>
            </div>
          )}
          <button type="button" className="flow-btn primary big" onClick={downloadAllFiles} disabled={loading || blocked}>
            {loading ? 'Building the ZIP…' : <>Download the package <span className="arrow">↓</span></>}
          </button>
          <p style={{ fontSize: '0.8rem' }}>Copy the SiteEngine folder to /root on Site Engine for the onboarding and Apply Config Template workflows.</p>
        </div>
      </div>

      {/* Sites */}
      <div className="flow-toolbar" style={{ marginTop: '22px' }}>
        <strong style={{ color: 'var(--text-primary)' }}>Sites in this package ({siteCount})</strong>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '12px' }}>
        {Object.entries(siteSwitches).map(([siteId, siteInfo]) => {
          const isExpanded = expandedSites[siteId];
          const l3s = siteInfo.switches.filter(s => s.type === 'L3');
          const l2s = siteInfo.switches.filter(s => s.type === 'L2');
          return (
            <div key={siteId} className={`flow-section${isExpanded ? ' open' : ''}`} style={{ marginBottom: 0 }}>
              <button type="button" className="flow-section-head" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto 20px', padding: '12px 16px' }}
                aria-expanded={!!isExpanded} onClick={() => setExpandedSites({ ...expandedSites, [siteId]: !isExpanded })}>
                <span style={{ minWidth: 0 }}>
                  <span className="flow-title" style={{ fontSize: '0.95rem' }}>Site {siteId}</span>
                  <span className="flow-summary">{siteInfo.location}</span>
                </span>
                <span className="flow-pill">{l3s.length} L3 · {l2s.length} L2</span>
                <svg className="flow-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 7.5l5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              {isExpanded && (
                <div className="flow-section-body" style={{ padding: '10px 16px 14px', fontSize: '0.82rem', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                  {[...l3s, ...l2s].map(sw => <div key={sw.name}>{sw.name}_{sw.type}_config.txt</div>)}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flow-footer">
        <span className="flow-footer-note">{blocked ? 'Validation errors block the download' : hasSerials ? `${serialCount} of ${totalSwitches} serial numbers entered` : 'No serial numbers yet - optional'}</span>
        <div className="flow-footer-actions">
          <button type="button" className="flow-btn ghost" onClick={() => goTo('Review')}>← Review & Validate</button>
          <button type="button" className="flow-btn" onClick={() => goTo('Topology')}>Topology <span style={{ fontWeight: 500, opacity: 0.75 }}>(optional)</span></button>
          <button type="button" className="flow-btn primary" onClick={downloadAllFiles} disabled={loading || blocked}>Download the package <span className="arrow">↓</span></button>
        </div>
      </div>
    </div>
  );
}

export default Export;