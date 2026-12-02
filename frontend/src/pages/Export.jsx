import React, { useState } from 'react';
import tokenService from '../services/tokenService.js';
import BulkImportModal from '../components/BulkImportModal';

// Serial numbers (v2.19): asked here, right before the package is built,
// unless they were already entered on Configure Settings - then this step
// only shows a summary (Claudio: "if I select it on design then it should
// not show up on download").
const serialText = (v) => (typeof v === 'string' ? v : (v && (v.serial || v.serialNumber)) || '');

function Export({ data, onNext, onBack, onUpdate }) {
  const [loading, setLoading] = useState(false);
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
    if (!siteSwitches[sw.siteId]) {
      siteSwitches[sw.siteId] = {
        location: sw.location,
        switches: []
      };
    }
    siteSwitches[sw.siteId].switches.push(sw);
  });

  const l3Count = data.switches?.filter(s => s.type === 'L3').length || 0;
  const l2Count = data.switches?.filter(s => s.type === 'L2').length || 0;

  return (
    <div style={{ padding: '2rem', maxWidth: '1200px', margin: '0 auto' }}>
      {/* Export Summary */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '1.3rem', marginBottom: '1rem' }}>📦 Export Summary</h2>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '1rem'
        }}>
          <div style={{ padding: '1rem', background: '#f0f0f0', borderRadius: '6px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.85rem', color: '#6b7280' }}>Total Sites</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{Object.keys(siteSwitches).length}</div>
          </div>
          <div style={{ padding: '1rem', background: '#f0f0f0', borderRadius: '6px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.85rem', color: '#6b7280' }}>L3 Switches</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: '#7519F9' }}>{l3Count}</div>
          </div>
          <div style={{ padding: '1rem', background: '#f0f0f0', borderRadius: '6px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.85rem', color: '#6b7280' }}>L2 Switches</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: '#06b6d4' }}>{l2Count}</div>
          </div>
          <div style={{ padding: '1rem', background: '#f0f0f0', borderRadius: '6px', textAlign: 'center' }}>
            <div style={{ fontSize: '0.85rem', color: '#6b7280' }}>Total Switches</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 'bold' }}>{data.switches?.length || 0}</div>
          </div>
        </div>
      </div>

      {/* Expected Files */}
      <div style={{
        padding: '1.5rem',
        background: '#eff6ff',
        border: '1px solid #bfdbfe',
        borderRadius: '6px',
        marginBottom: '2rem',
        color: '#1e40af'
      }}>
        <strong>📊 Files to Download (in ZIP):</strong>
        <div style={{ marginTop: '0.75rem', fontSize: '0.95rem', lineHeight: '1.8' }}>
          📄 <strong>{l3Count} L3 .txt files</strong> (one per L3 switch)<br/>
          📄 <strong>{l2Count} L2 .txt files</strong> (one per L2 switch)<br/>
          ⚙️ <strong>1 Site Engine config template</strong> (.cfg - one for the whole district)<br/>
          📊 <strong>{serialCount > 0 ? '3 .csv files' : '1 .csv file'}</strong> ({serialCount > 0 ? 'Site Engine onboarding CSV + Serials + Management IPs (mgmt.csv)' : 'Site Engine onboarding CSV - Serials CSV and mgmt.csv need serial numbers'})
        </div>
        <div style={{ marginTop: '1rem', fontSize: '0.9rem', fontWeight: 'bold', color: '#059669' }}>
          ✓ Total: {l3Count + l2Count + (serialCount > 0 ? 4 : 2)} files
        </div>
      </div>

      {/* Serial numbers - right before the download (mgmt.csv and the Site Engine CSV use them) */}
      {fromConfigure ? (
        <div style={{ padding: '0.9rem 1.2rem', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '6px', marginBottom: '2rem', color: '#15803d', fontSize: '0.92rem' }}>
          ✓ <strong>Serial numbers entered on Configure Settings</strong> ({serialCount} of {totalSwitches}). To change them, go back to Configure Settings.
        </div>
      ) : (
        <div style={{ padding: '1.25rem 1.5rem', background: 'var(--card-bg, #fff)', border: '1px solid #c4b5fd', borderRadius: '8px', marginBottom: '2rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontSize: '1.15rem', margin: 0 }}>🔢 Serial numbers</h2>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary, #6b7280)', marginTop: '4px' }}>
                Used by mgmt.csv, the Serials CSV and the Site Engine onboarding CSV. Optional - missing ones become TBD placeholders.
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: serialCount === totalSwitches ? '#15803d' : '#7519F9' }}>{serialCount} / {totalSwitches}</span>
              <button className="btn btn-secondary btn-small" onClick={() => setShowBulk(true)}>📤 Import CSV / Excel</button>
              {serialCount > 0 && <button className="btn btn-secondary btn-small" onClick={() => { if (window.confirm('Clear every serial number on this step?')) updateSerials({}); }}>Clear</button>}
            </div>
          </div>
          <div style={{ height: '6px', background: '#e5e7eb', borderRadius: '3px', overflow: 'hidden', margin: '0.9rem 0' }}>
            <div style={{ width: `${totalSwitches ? Math.round(serialCount / totalSwitches * 100) : 0}%`, height: '100%', background: '#7519F9', transition: 'width 0.2s' }} />
          </div>
          {totalSwitches > 12 && (
            <input type="search" placeholder="Filter switches..." value={serialFilter} onChange={e => setSerialFilter(e.target.value)}
              style={{ width: '260px', padding: '6px 10px', border: '1px solid var(--border-color, #d1d5db)', borderRadius: '6px', marginBottom: '0.6rem', background: 'var(--card-bg, #fff)', color: 'var(--text-primary, #111)' }} />
          )}
          <div style={{ maxHeight: '360px', overflowY: 'auto', border: '1px solid var(--border-color, #e5e7eb)', borderRadius: '6px' }}>
            <table className="table" style={{ margin: 0 }}>
              <thead><tr><th>Switch</th><th>Type</th><th>Site</th><th>Serial number</th></tr></thead>
              <tbody>
                {(data.switches || []).filter(sw => !serialFilter || sw.name.toLowerCase().includes(serialFilter.toLowerCase())).map(sw => (
                  <tr key={sw.name}>
                    <td style={{ fontFamily: 'monospace', fontSize: '0.85rem' }}>{sw.name}</td>
                    <td>{sw.type}</td>
                    <td>{sw.siteId}</td>
                    <td>
                      <input type="text" placeholder="e.g. JA072336G-00237" value={serials[sw.name] || ''}
                        aria-label={`Serial number for ${sw.name}`}
                        onChange={e => updateSerials({ ...serials, [sw.name]: e.target.value })}
                        style={{ width: '200px', padding: '4px 8px', border: '1px solid var(--border-color, #d1d5db)', borderRadius: '6px', background: 'var(--card-bg, #fff)', color: 'var(--text-primary, #111)', fontSize: '0.85rem' }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {showBulk && (
        <BulkImportModal
          switches={data.switches}
          onImport={(imported) => { updateSerials({ ...serials, ...imported }); setShowBulk(false); }}
          onClose={() => setShowBulk(false)}
        />
      )}

      {/* Download Button */}
      <div style={{ marginBottom: '2rem' }}>
        <h2 style={{ fontSize: '1.3rem', marginBottom: '1rem' }}>📥 Download Configuration Package</h2>
        <button
          onClick={downloadAllFiles}
          disabled={loading}
          style={{
            width: '100%',
            padding: '1.5rem',
            background: '#7519F9',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            fontSize: '1.1rem',
            fontWeight: 'bold',
            cursor: loading ? 'not-allowed' : 'pointer',
            opacity: loading ? 0.7 : 1
          }}
        >
          {loading ? '⏳ Creating ZIP...' : '📦 Download All Files (ZIP)'}
        </button>
        <p style={{ marginTop: '1rem', fontSize: '0.9rem', color: '#6b7280' }}>
          All files organized by site in a single ZIP file: <strong>{data.districtName || 'District'}-Configs.zip</strong>
        </p>
      </div>

      {/* File Structure Info */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
        gap: '1rem',
        marginBottom: '2rem'
      }}>
        <div style={{
          padding: '1rem',
          background: '#eff6ff',
          border: '1px solid #bfdbfe',
          borderRadius: '6px',
          color: '#1e40af'
        }}>
          <div style={{ fontWeight: '700', marginBottom: '0.5rem' }}>📁 ZIP Structure</div>
          <div style={{ fontSize: '0.85rem', fontFamily: 'monospace' }}>
            District-Configs.zip<br/>
            ├── SiteA/<br/>
            │   └── switch1_L3_config.txt ...<br/>
            ├── SiteB/ ...<br/>
            ├── SiteEngine/<br/>
            │   ├── District-Template.cfg<br/>
            │   └── District-SiteEngine.csv<br/>
            ├── District-Serials.csv<br/>
            └── mgmt.csv
          </div>
        </div>

        <div style={{
          padding: '1rem',
          background: '#f0fdf4',
          border: '1px solid #86efac',
          borderRadius: '6px',
          color: '#15803d'
        }}>
          <div style={{ fontWeight: '700', marginBottom: '0.5rem' }}>✅ Ready for Deployment</div>
          <div style={{ fontSize: '0.9rem' }}>
            Console configs organized by site. The SiteEngine folder holds one config template and one CSV for the whole district - copy both to /root on Site Engine for the onboarding and Apply Config Template workflows.
          </div>
        </div>
      </div>

      {/* Sites List */}
      <div style={{ marginBottom: '2rem' }}>
        <h3 style={{ fontSize: '1rem', marginBottom: '1rem' }}>
          📍 Configured Sites ({Object.keys(siteSwitches).length})
        </h3>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          gap: '1rem'
        }}>
          {Object.entries(siteSwitches).map(([siteId, siteInfo]) => {
            const isExpanded = expandedSites[siteId];
            const l3s = siteInfo.switches.filter(s => s.type === 'L3').length;
            const l2s = siteInfo.switches.filter(s => s.type === 'L2').length;
            return (
              <div key={siteId} style={{
                background: 'white',
                border: '1px solid #e5e7eb',
                borderRadius: '6px',
                overflow: 'hidden'
              }}>
                <div
                  onClick={() => setExpandedSites({ ...expandedSites, [siteId]: !isExpanded })}
                  style={{
                    padding: '1rem',
                    background: '#f9f9f9',
                    cursor: 'pointer',
                    fontWeight: 'bold',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}
                >
                  <div>
                    <div>Site {siteId}</div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 'normal', color: '#6b7280' }}>
                      {siteInfo.location}
                    </div>
                  </div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 'normal' }}>
                    {l3s} L3 • {l2s} L2
                  </div>
                  <span>{isExpanded ? '▼' : '▶'}</span>
                </div>

                {isExpanded && (
                  <div style={{ padding: '1rem', background: '#fafafa', borderTop: '1px solid #e5e7eb', fontSize: '0.9rem', color: '#6b7280', lineHeight: '1.8' }}>
                    ✓ {l3s} × L3_config.txt<br/>
                    ✓ {l2s} × L2_config.txt
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Navigation */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem' }}>
        <button
          onClick={onBack}
          style={{
            padding: '0.75rem 1.5rem',
            background: '#e5e7eb',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            fontWeight: 'bold'
          }}
        >
          ← Back to Review
        </button>
        <button
          onClick={() => onNext(data)}
          style={{
            padding: '0.75rem 1.5rem',
            background: '#7519F9',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            fontWeight: 'bold'
          }}
        >
          → Continue to Validation
        </button>
      </div>
    </div>
  );
}

export default Export;