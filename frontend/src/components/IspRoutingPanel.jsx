import React from 'react';
import { ROUTING_PROTOCOLS, DYNAMIC } from '../utils/ispRouting.js';

// "Routing toward the ISP" for siloed sites - one setting for the district.
// value/onChange: the ispRouting object (see utils/ispRouting.js);
// vlans: [{ vlanId, name }] from the project.
export default function IspRoutingPanel({ value, onChange, vlans }) {
  const r = value;
  const set = (patch) => onChange({ ...r, ...patch });
  const inp = { padding: '4px 6px', border: '1px solid var(--border-color)', borderRadius: '6px', background: 'var(--card-bg)', color: 'var(--text-primary)', fontSize: '0.85rem' };
  const note = { fontSize: '0.78rem', color: 'var(--text-secondary)' };
  const box = { marginTop: '0.75rem', padding: '10px 12px', border: '1px solid var(--border-color)', borderRadius: '8px', background: 'var(--canvas-bg)', maxWidth: '900px' };
  const routes = r.staticRoutes || [];
  const setRoute = (i, patch) => set({ staticRoutes: routes.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const advertised = (id) => !(r.advertise && r.advertise[id] === false);
  const dynamic = DYNAMIC.includes(r.protocol);

  return (
    <div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '760px' }}>
        {ROUTING_PROTOCOLS.map(opt => (
          <label key={opt.key} style={{ fontSize: '0.88rem', cursor: 'pointer' }}>
            <input type="radio" name="cfg-isp-routing" checked={r.protocol === opt.key} onChange={() => set({ protocol: opt.key })} />
            {' '}<strong>{opt.title}</strong> <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>— {opt.desc}</span>
          </label>
        ))}
      </div>

      {r.protocol === 'static' && (
        <div style={box}>
          <div style={{ fontSize: '0.85rem', marginBottom: '6px' }}>
            Every siloed core gets the static default route to its uplink gateway, plus these routes. Leave the next hop blank to use each site's uplink gateway.
          </div>
          <table className="table" style={{ margin: 0 }}>
            <thead><tr><th>Destination</th><th>Next hop</th><th></th></tr></thead>
            <tbody>
              {routes.map((x, i) => (
                <tr key={i}>
                  <td><input style={{ ...inp, width: '150px' }} placeholder="10.0.0.0/8" value={x.prefix || ''} onChange={e => setRoute(i, { prefix: e.target.value })} /></td>
                  <td><input style={{ ...inp, width: '150px' }} placeholder="uplink gateway" value={x.nextHop || ''} onChange={e => setRoute(i, { nextHop: e.target.value })} /></td>
                  <td><button type="button" className="btn btn-secondary" style={{ padding: '2px 10px' }} onClick={() => set({ staticRoutes: routes.filter((_, j) => j !== i) })}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn-secondary" style={{ marginTop: '6px', padding: '4px 12px' }} onClick={() => set({ staticRoutes: [...routes, { prefix: '', nextHop: '' }] })}>+ Add route</button>
        </div>
      )}

      {dynamic && (
        <div style={box}>
          {r.protocol === 'ospf' && (
            <div style={{ fontSize: '0.88rem', marginBottom: '8px' }}>
              <strong>OSPF area:</strong>{' '}
              <input style={{ ...inp, width: '120px' }} placeholder="0.0.0.0" value={r.ospfArea || ''} onChange={e => set({ ospfArea: e.target.value })} />
              <span style={note}> leave blank for the backbone (0.0.0.0)</span>
            </div>
          )}

          {r.protocol === 'bgp' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '0.88rem', marginBottom: '8px' }}>
              <label><strong>District AS:</strong> <input style={{ ...inp, width: '100px' }} placeholder="65001" value={r.localAs || ''} onChange={e => set({ localAs: e.target.value.replace(/\D/g, '') })} /></label>
              <label><strong>ISP AS:</strong> <input style={{ ...inp, width: '100px' }} placeholder="7018" value={r.remoteAs || ''} onChange={e => set({ remoteAs: e.target.value.replace(/\D/g, '') })} /></label>
              <label><strong>ISP neighbor:</strong> <input style={{ ...inp, width: '130px' }} placeholder="uplink gateway" value={r.bgpNeighbor || ''} onChange={e => set({ bgpNeighbor: e.target.value })} /></label>
              <label style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={!!r.asPerSite} onChange={e => set({ asPerSite: e.target.checked })} />
                {' '}Different AS per site (district AS + site ID{r.localAs ? `, e.g. ${Number(r.localAs) + 5} for site 5` : ''})
              </label>
              <div style={{ ...note, width: '100%' }}>Leave the neighbor blank to peer with each site's uplink gateway.</div>
            </div>
          )}

          {r.protocol === 'rip' ? (
            <div style={{ ...note, marginBottom: '8px' }}>RIPv2 on the uplink, and the ISP's default route is accepted. Fabric Engine 9.4 has no RIP authentication, so there's no MD5 option.</div>
          ) : (
            <div style={{ fontSize: '0.88rem', marginBottom: '8px' }}>
              <strong>Is MD5 authentication in place with the ISP?</strong>{' '}
              <label style={{ cursor: 'pointer', marginLeft: '8px' }}><input type="radio" name="cfg-isp-md5" checked={!r.md5} onChange={() => set({ md5: false })} /> No</label>
              <label style={{ cursor: 'pointer', marginLeft: '8px' }}><input type="radio" name="cfg-isp-md5" checked={!!r.md5} onChange={() => set({ md5: true })} /> Yes</label>
              {r.md5 && r.protocol === 'ospf' && (
                <span style={{ marginLeft: '12px' }}>
                  Key ID <input style={{ ...inp, width: '50px' }} value={r.md5KeyId ?? ''} onChange={e => set({ md5KeyId: e.target.value.replace(/\D/g, '') })} />
                  {' '}Key <input style={{ ...inp, width: '150px' }} maxLength={16} placeholder="up to 16 characters" value={r.md5Key || ''} onChange={e => set({ md5Key: e.target.value.replace(/\s/g, '') })} />
                </span>
              )}
              {r.md5 && r.protocol === 'bgp' && (
                <span style={{ marginLeft: '12px' }}>
                  Password <input style={{ ...inp, width: '180px' }} maxLength={80} value={r.md5Key || ''} onChange={e => set({ md5Key: e.target.value.replace(/\s/g, '') })} />
                </span>
              )}
            </div>
          )}

          <div style={{ fontSize: '0.88rem', fontWeight: 600, margin: '10px 0 4px' }}>VLAN subnets to advertise to the ISP</div>
          <div style={{ ...note, marginBottom: '6px' }}>
            {r.protocol === 'ospf' && 'Ticked VLANs join OSPF as passive interfaces: their subnet is advertised, but no OSPF neighbors form toward the users. '}
            {r.protocol === 'rip' && 'Ticked VLANs join RIP without sending updates toward the users. '}
            {r.protocol === 'bgp' && 'Ticked VLANs get a BGP network statement. '}
            The management CLIP (site.1.1.1) is always advertised so Site Engine can reach the switch.
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
            {vlans.map(v => (
              <label key={v.vlanId} style={{ fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={advertised(v.vlanId)}
                  onChange={e => set({ advertise: { ...(r.advertise || {}), [v.vlanId]: e.target.checked } })} />
                {' '}{v.vlanId} {v.name}
              </label>
            ))}
          </div>
          <div style={{ marginTop: '6px' }}>
            <button type="button" className="btn btn-secondary" style={{ padding: '2px 10px', marginRight: '6px' }} onClick={() => set({ advertise: {} })}>Tick all</button>
            <button type="button" className="btn btn-secondary" style={{ padding: '2px 10px' }} onClick={() => set({ advertise: Object.fromEntries(vlans.map(v => [v.vlanId, false])) })}>Clear all</button>
          </div>
        </div>
      )}
    </div>
  );
}
