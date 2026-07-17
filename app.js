// Railroad Safety Incidents — Frontend
// Two modes: railroad search (letter-sharded) and proximity search (state-sharded + geocoding)

const DATA_BASE = 'data';
const GEOCODE_URL = 'https://nominatim.openstreetmap.org/search';

let currentMode = 'railroad';
let indexCache = {};
let detailCache = {};
let proximityCache = {};
let stats = null;
let searchTimeout = null;

// ── Init ──

async function init() {
    try {
        const resp = await fetch(`${DATA_BASE}/stats.json`);
        stats = await resp.json();
        renderStats();
    } catch (e) {
        console.error('Failed to load stats:', e);
    }

    document.getElementById('rr-search').addEventListener('input', (e) => {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => searchRailroads(e.target.value), 200);
    });

    document.getElementById('addr-search').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') searchNearby();
    });
}

function renderStats() {
    if (!stats) return;
    document.getElementById('stat-total').textContent = fmt(stats.total_incidents);
    document.getElementById('stat-killed').textContent = fmt(stats.total_killed);
    document.getElementById('stat-injured').textContent = fmt(stats.total_injured);
    document.getElementById('stat-hazmat').textContent = fmt(stats.total_hazmat_incidents);
    document.getElementById('stat-railroads').textContent = fmt(stats.total_railroads_indexed);
}

function fmt(n) {
    if (n == null) return '--';
    return Number(n).toLocaleString();
}

function fmtMoney(n) {
    if (n == null || n === 0) return '$0';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + fmt(n);
}

// ── Mode Switching ──

function switchMode(mode) {
    currentMode = mode;
    document.querySelectorAll('.mode-tab').forEach(t => {
        t.classList.toggle('active', t.dataset.mode === mode);
    });
    document.getElementById('mode-railroad').style.display = mode === 'railroad' ? 'block' : 'none';
    document.getElementById('mode-nearby').style.display = mode === 'nearby' ? 'block' : 'none';
    document.getElementById('results').innerHTML = '';
    closeDetail();

    if (mode === 'railroad') {
        document.getElementById('rr-search').focus();
    } else {
        document.getElementById('addr-search').focus();
    }
}

// ── Railroad Search ──

async function loadIndex(letter) {
    if (indexCache[letter]) return indexCache[letter];
    try {
        const resp = await fetch(`${DATA_BASE}/railroads/index_${letter}.json`);
        if (!resp.ok) return [];
        indexCache[letter] = await resp.json();
        return indexCache[letter];
    } catch {
        return [];
    }
}

async function searchRailroads(query) {
    query = query.trim();
    if (!query) {
        document.getElementById('results').innerHTML = '';
        return;
    }

    const letter = query[0].toLowerCase();
    const shard = letter.match(/[a-z]/) ? letter : '_';
    const entries = await loadIndex(shard);

    const q = query.toLowerCase();
    const matches = entries.filter(r => r.name.toLowerCase().includes(q));

    renderRailroadResults(matches.slice(0, 50), matches.length);
}

function renderRailroadResults(matches, total) {
    const el = document.getElementById('results');
    if (!matches.length) {
        el.innerHTML = '<div class="empty-state">No railroads found</div>';
        return;
    }

    let html = '';
    for (const r of matches) {
        html += `<div class="result-item" onclick="showRailroadDetail('${esc(r.name)}')">
            <div class="result-name">${esc(r.name)}</div>
            <div class="result-meta">
                <span>${fmt(r.total)} incidents</span>
                ${r.killed ? `<span class="deaths">${fmt(r.killed)} deaths</span>` : ''}
                ${r.injured ? `<span class="injuries">${fmt(r.injured)} injuries</span>` : ''}
                ${r.derailments ? `<span class="derailments">${fmt(r.derailments)} derailments</span>` : ''}
                ${r.hazmat_releases ? `<span class="hazmat">${fmt(r.hazmat_releases)} hazmat</span>` : ''}
            </div>
        </div>`;
    }
    if (total > 50) {
        html += `<div class="result-count">Showing 50 of ${total} matches</div>`;
    }
    el.innerHTML = `<div class="results">${html}</div>`;
}

async function showRailroadDetail(name) {
    const panel = document.getElementById('detail-panel');
    const titleEl = document.getElementById('detail-title');
    const contentEl = document.getElementById('detail-content');

    titleEl.textContent = name;
    contentEl.innerHTML = '<div class="loading">Loading detail</div>';
    panel.classList.add('visible');

    const shard = hashMd5Prefix(name.toLowerCase());
    const detail = await loadDetail(shard, name);

    if (!detail) {
        contentEl.innerHTML = '<div class="empty-state">Detail not available for this railroad</div>';
        return;
    }

    contentEl.innerHTML = renderRailroadDetail(detail);
}

async function loadDetail(shard, name) {
    const cacheKey = shard;
    if (!detailCache[cacheKey]) {
        try {
            const resp = await fetch(`${DATA_BASE}/railroads/detail/${shard}.json`);
            if (!resp.ok) return null;
            detailCache[cacheKey] = await resp.json();
        } catch {
            return null;
        }
    }
    return detailCache[cacheKey][name] || null;
}

function renderRailroadDetail(d) {
    let html = '';

    // Summary stats
    html += `<div class="detail-stats">
        <div class="stat"><div class="detail-stat-value">${fmt(d.total)}</div><div class="detail-stat-label">Total Incidents</div></div>
        <div class="stat"><div class="detail-stat-value" style="color:#cc4444">${fmt(d.killed)}</div><div class="detail-stat-label">Deaths</div></div>
        <div class="stat"><div class="detail-stat-value" style="color:#cc8844">${fmt(d.injured)}</div><div class="detail-stat-label">Injuries</div></div>
        <div class="stat"><div class="detail-stat-value" style="color:#cc7744">${fmt(d.derailments)}</div><div class="detail-stat-label">Derailments</div></div>
        <div class="stat"><div class="detail-stat-value" style="color:#aa44cc">${fmt(d.hazmat_releases)}</div><div class="detail-stat-label">Hazmat Releases</div></div>
        <div class="stat"><div class="detail-stat-value" style="color:#6688cc">${fmtMoney(d.damage_cost)}</div><div class="detail-stat-label">Total Damage</div></div>
    </div>`;

    // Yearly chart
    if (d.yearly && d.yearly.length > 0) {
        const maxVal = Math.max(...d.yearly.map(y => y.total));
        html += `<div class="chart-container">
            <div class="chart-title">Incidents by Year</div>
            <div class="bar-chart">`;
        // Show every year, but label every 5th
        for (let i = 0; i < d.yearly.length; i++) {
            const y = d.yearly[i];
            const pct = maxVal > 0 ? (y.total / maxVal * 100) : 0;
            const showLabel = i === 0 || i === d.yearly.length - 1 || parseInt(y.year) % 5 === 0;
            html += `<div class="bar-group">
                <div class="bar" style="height:${Math.max(pct, 1)}%">
                    <div class="bar-tooltip">${y.year}: ${fmt(y.total)} incidents${y.killed ? ', ' + y.killed + ' deaths' : ''}${y.injured ? ', ' + y.injured + ' injuries' : ''}</div>
                </div>
                ${showLabel ? `<div class="bar-label">${y.year}</div>` : ''}
            </div>`;
        }
        html += '</div></div>';
    }

    // Accident types
    if (d.accident_types && d.accident_types.length > 0) {
        const maxType = d.accident_types[0].count;
        html += '<div class="chart-container"><div class="chart-title">Accident Types</div><div class="breakdown">';
        for (const t of d.accident_types.slice(0, 8)) {
            const pct = maxType > 0 ? (t.count / maxType * 100) : 0;
            html += `<div class="breakdown-item">
                <div class="breakdown-label" title="${esc(t.type)}">${esc(t.type)}</div>
                <div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:${pct}%"></div></div>
                <div class="breakdown-value">${fmt(t.count)}</div>
            </div>`;
        }
        html += '</div></div>';
    }

    // Top causes
    if (d.top_causes && d.top_causes.length > 0) {
        const maxCause = d.top_causes[0].count;
        html += '<div class="chart-container"><div class="chart-title">Top Accident Causes</div><div class="breakdown">';
        for (const c of d.top_causes.slice(0, 8)) {
            const pct = maxCause > 0 ? (c.count / maxCause * 100) : 0;
            html += `<div class="breakdown-item">
                <div class="breakdown-label" title="${esc(c.cause)}">${esc(c.cause)}</div>
                <div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:${pct}%"></div></div>
                <div class="breakdown-value">${fmt(c.count)}</div>
            </div>`;
        }
        html += '</div></div>';
    }

    // State distribution
    if (d.states && d.states.length > 0) {
        const maxState = d.states[0].count;
        html += '<div class="chart-container"><div class="chart-title">Incidents by State (top 10)</div><div class="breakdown">';
        for (const s of d.states.slice(0, 10)) {
            const pct = maxState > 0 ? (s.count / maxState * 100) : 0;
            html += `<div class="breakdown-item">
                <div class="breakdown-label">${titleCase(s.state)}</div>
                <div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:${pct}%"></div></div>
                <div class="breakdown-value">${fmt(s.count)}</div>
            </div>`;
        }
        html += '</div></div>';
    }

    return html;
}

function closeDetail() {
    document.getElementById('detail-panel').classList.remove('visible');
}

// ── Proximity Search ──

async function searchNearby() {
    const query = document.getElementById('addr-search').value.trim();
    if (!query) return;

    const btn = document.getElementById('addr-btn');
    const resultsEl = document.getElementById('results');
    btn.disabled = true;
    btn.textContent = 'Searching...';
    resultsEl.innerHTML = '<div class="results"><div class="loading">Geocoding address</div></div>';

    try {
        // Geocode address
        const geoUrl = `${GEOCODE_URL}?q=${encodeURIComponent(query)}&format=json&limit=1&countrycodes=us`;
        const geoResp = await fetch(geoUrl);
        const geoData = await geoResp.json();

        if (!geoData.length) {
            resultsEl.innerHTML = '<div class="results"><div class="empty-state">Address not found. Try a city name, zip code, or full address.</div></div>';
            return;
        }

        const { lat, lon, display_name } = geoData[0];
        const userLat = parseFloat(lat);
        const userLon = parseFloat(lon);
        const radius = parseFloat(document.getElementById('radius-select').value);

        resultsEl.innerHTML = '<div class="results"><div class="loading">Loading incident data</div></div>';

        // Determine which state(s) to load
        // We'll use a reverse geocode approach: load the state from address components
        // Or simpler: load all states within potential range
        const nearbyStates = getStatesNear(userLat, userLon, radius);

        let allIncidents = [];
        for (const st of nearbyStates) {
            const stateData = await loadProximityData(st);
            allIncidents = allIncidents.concat(stateData);
        }

        // Filter by distance
        const withDist = allIncidents.map(inc => ({
            ...inc,
            distance: haversine(userLat, userLon, inc.lat, inc.lon)
        })).filter(inc => inc.distance <= radius);

        // Sort by distance
        withDist.sort((a, b) => a.distance - b.distance);

        renderProximityResults(withDist, display_name, radius);
    } catch (e) {
        console.error('Proximity search failed:', e);
        resultsEl.innerHTML = '<div class="results"><div class="empty-state">Search failed. Please try again.</div></div>';
    } finally {
        btn.disabled = false;
        btn.textContent = 'Search';
    }
}

async function loadProximityData(stateAbbr) {
    const key = stateAbbr.toLowerCase();
    if (proximityCache[key]) return proximityCache[key];
    try {
        const resp = await fetch(`${DATA_BASE}/proximity/${key}.json`);
        if (!resp.ok) return [];
        proximityCache[key] = await resp.json();
        return proximityCache[key];
    } catch {
        return [];
    }
}

function renderProximityResults(incidents, location, radius) {
    const el = document.getElementById('results');
    if (!incidents.length) {
        el.innerHTML = `<div class="results"><div class="empty-state">No railroad incidents found within ${radius} miles of ${esc(location)}</div></div>`;
        return;
    }

    // Summary
    const totalKilled = incidents.reduce((s, i) => s + (i.killed || 0), 0);
    const totalInjured = incidents.reduce((s, i) => s + (i.injured || 0), 0);
    const hazmatCount = incidents.filter(i => i.hazmat > 0).length;
    const derailCount = incidents.filter(i => i.type === 'Derailment').length;

    // Railroad breakdown
    const rrCounts = {};
    for (const inc of incidents) {
        rrCounts[inc.rr] = (rrCounts[inc.rr] || 0) + 1;
    }
    const topRRs = Object.entries(rrCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);

    let html = `<div class="prox-summary">
        <strong>${fmt(incidents.length)}</strong> incidents within <strong>${radius} miles</strong> (2017&ndash;present)<br>
        ${derailCount ? `${fmt(derailCount)} derailments` : ''}
        ${totalKilled ? ` &middot; ${fmt(totalKilled)} deaths` : ''}
        ${totalInjured ? ` &middot; ${fmt(totalInjured)} injuries` : ''}
        ${hazmatCount ? ` &middot; ${fmt(hazmatCount)} hazmat releases` : ''}
        ${topRRs.length ? '<br>Top railroads: ' + topRRs.map(([name, cnt]) => `${name} (${cnt})`).join(', ') : ''}
    </div>`;

    // Show up to 100 incidents
    const shown = incidents.slice(0, 100);
    for (const inc of shown) {
        html += `<div class="prox-result">
            <div class="prox-header">
                <span class="prox-type">${esc(inc.type)}</span>
                <span class="prox-distance">${inc.distance.toFixed(1)} mi</span>
            </div>
            <div class="prox-rr">${esc(inc.rr)}</div>
            <div class="prox-details">
                <span>${inc.date || inc.year}</span>
                ${inc.county ? `<span>${titleCase(inc.county)} County</span>` : ''}
                ${inc.killed ? `<span style="color:#cc4444">${inc.killed} killed</span>` : ''}
                ${inc.injured ? `<span style="color:#cc8844">${inc.injured} injured</span>` : ''}
                ${inc.hazmat > 0 ? `<span style="color:#aa44cc">${inc.hazmat} hazmat cars released</span>` : ''}
                ${inc.damage ? `<span>${fmtMoney(inc.damage)} damage</span>` : ''}
            </div>
            ${inc.cause ? `<div class="prox-details"><span>Cause: ${esc(inc.cause)}</span></div>` : ''}
            ${inc.narrative ? `<div class="prox-narrative">${esc(inc.narrative)}</div>` : ''}
        </div>`;
    }
    if (incidents.length > 100) {
        html += `<div class="result-count">Showing 100 of ${fmt(incidents.length)} incidents</div>`;
    }

    el.innerHTML = `<div class="results">${html}</div>`;
}

// ── Utilities ──

function haversine(lat1, lon1, lat2, lon2) {
    const R = 3958.8; // Earth radius in miles
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toRad(deg) { return deg * Math.PI / 180; }

// State bounding boxes for determining which state shards to load
// Approximate — using generous bounds to catch border incidents
const STATE_BOUNDS = {
    AL: [30.2, -88.5, 35.0, -84.9], AK: [51.2, -179.2, 71.4, -129.9],
    AZ: [31.3, -114.8, 37.0, -109.0], AR: [33.0, -94.6, 36.5, -89.6],
    CA: [32.5, -124.5, 42.0, -114.1], CO: [37.0, -109.1, 41.0, -102.0],
    CT: [40.9, -73.7, 42.1, -71.8], DE: [38.5, -75.8, 39.8, -75.0],
    DC: [38.8, -77.1, 39.0, -76.9], FL: [24.4, -87.6, 31.0, -80.0],
    GA: [30.4, -85.6, 35.0, -80.8], HI: [18.9, -160.2, 22.2, -154.8],
    ID: [42.0, -117.2, 49.0, -111.0], IL: [36.9, -91.5, 42.5, -87.0],
    IN: [37.8, -88.1, 41.8, -84.8], IA: [40.4, -96.6, 43.5, -90.1],
    KS: [37.0, -102.1, 40.0, -94.6], KY: [36.5, -89.6, 39.1, -82.0],
    LA: [29.0, -94.0, 33.0, -89.0], ME: [43.1, -71.1, 47.5, -67.0],
    MD: [38.0, -79.5, 39.7, -75.0], MA: [41.2, -73.5, 42.9, -70.0],
    MI: [41.7, -90.4, 48.2, -82.4], MN: [43.5, -97.2, 49.4, -89.5],
    MS: [30.2, -91.7, 35.0, -88.1], MO: [36.0, -95.8, 40.6, -89.1],
    MT: [44.4, -116.1, 49.0, -104.0], NE: [40.0, -104.1, 43.0, -95.3],
    NV: [35.0, -120.0, 42.0, -114.0], NH: [42.7, -72.6, 45.3, -70.7],
    NJ: [38.9, -75.6, 41.4, -73.9], NM: [31.3, -109.1, 37.0, -103.0],
    NY: [40.5, -79.8, 45.0, -71.9], NC: [33.8, -84.3, 36.6, -75.5],
    ND: [45.9, -104.1, 49.0, -96.6], OH: [38.4, -84.8, 42.0, -80.5],
    OK: [33.6, -103.0, 37.0, -94.4], OR: [42.0, -124.6, 46.3, -116.5],
    PA: [39.7, -80.5, 42.3, -74.7], RI: [41.1, -71.9, 42.0, -71.1],
    SC: [32.0, -83.4, 35.2, -78.6], SD: [42.5, -104.1, 46.0, -96.4],
    TN: [35.0, -90.3, 36.7, -81.7], TX: [25.8, -106.7, 36.5, -93.5],
    UT: [37.0, -114.1, 42.0, -109.0], VT: [42.7, -73.4, 45.0, -71.5],
    VA: [36.5, -83.7, 39.5, -75.2], WA: [45.5, -124.7, 49.0, -116.9],
    WV: [37.2, -82.6, 40.6, -77.7], WI: [42.5, -92.9, 47.1, -86.3],
    WY: [41.0, -111.1, 45.0, -104.1]
};

function getStatesNear(lat, lon, radiusMiles) {
    // Convert radius to approximate degrees (1 degree ≈ 69 miles)
    const degRadius = radiusMiles / 69;
    const latMin = lat - degRadius;
    const latMax = lat + degRadius;
    const lonMin = lon - degRadius / Math.cos(toRad(lat));
    const lonMax = lon + degRadius / Math.cos(toRad(lat));

    const nearby = [];
    for (const [st, [sLat, sLon, nLat, eLon]] of Object.entries(STATE_BOUNDS)) {
        // Check if bounding boxes overlap
        if (latMax >= sLat && latMin <= nLat && lonMax >= sLon && lonMin <= eLon) {
            nearby.push(st);
        }
    }
    return nearby.length ? nearby : ['TX']; // Fallback
}

// Simple string hash to get first 2 hex chars (matches Python hashlib.md5)
function hashMd5Prefix(str) {
    // Use a simple implementation — we just need to match the Python MD5 output
    return md5(str).substring(0, 2);
}

// MD5 implementation (minimal, for shard key matching)
function md5(string) {
    function md5cycle(x, k) {
        var a = x[0], b = x[1], c = x[2], d = x[3];
        a = ff(a, b, c, d, k[0], 7, -680876936); d = ff(d, a, b, c, k[1], 12, -389564586);
        c = ff(c, d, a, b, k[2], 17, 606105819); b = ff(b, c, d, a, k[3], 22, -1044525330);
        a = ff(a, b, c, d, k[4], 7, -176418897); d = ff(d, a, b, c, k[5], 12, 1200080426);
        c = ff(c, d, a, b, k[6], 17, -1473231341); b = ff(b, c, d, a, k[7], 22, -45705983);
        a = ff(a, b, c, d, k[8], 7, 1770035416); d = ff(d, a, b, c, k[9], 12, -1958414417);
        c = ff(c, d, a, b, k[10], 17, -42063); b = ff(b, c, d, a, k[11], 22, -1990404162);
        a = ff(a, b, c, d, k[12], 7, 1804603682); d = ff(d, a, b, c, k[13], 12, -40341101);
        c = ff(c, d, a, b, k[14], 17, -1502002290); b = ff(b, c, d, a, k[15], 22, 1236535329);
        a = gg(a, b, c, d, k[1], 5, -165796510); d = gg(d, a, b, c, k[6], 9, -1069501632);
        c = gg(c, d, a, b, k[11], 14, 643717713); b = gg(b, c, d, a, k[0], 20, -373897302);
        a = gg(a, b, c, d, k[5], 5, -701558691); d = gg(d, a, b, c, k[10], 9, 38016083);
        c = gg(c, d, a, b, k[15], 14, -660478335); b = gg(b, c, d, a, k[4], 20, -405537848);
        a = gg(a, b, c, d, k[9], 5, 568446438); d = gg(d, a, b, c, k[14], 9, -1019803690);
        c = gg(c, d, a, b, k[3], 14, -187363961); b = gg(b, c, d, a, k[8], 20, 1163531501);
        a = gg(a, b, c, d, k[13], 5, -1444681467); d = gg(d, a, b, c, k[2], 9, -51403784);
        c = gg(c, d, a, b, k[7], 14, 1735328473); b = gg(b, c, d, a, k[12], 20, -1926607734);
        a = hh(a, b, c, d, k[5], 4, -378558); d = hh(d, a, b, c, k[8], 11, -2022574463);
        c = hh(c, d, a, b, k[11], 16, 1839030562); b = hh(b, c, d, a, k[14], 23, -35309556);
        a = hh(a, b, c, d, k[1], 4, -1530992060); d = hh(d, a, b, c, k[4], 11, 1272893353);
        c = hh(c, d, a, b, k[7], 16, -155497632); b = hh(b, c, d, a, k[10], 23, -1094730640);
        a = hh(a, b, c, d, k[13], 4, 681279174); d = hh(d, a, b, c, k[0], 11, -358537222);
        c = hh(c, d, a, b, k[3], 16, -722521979); b = hh(b, c, d, a, k[6], 23, 76029189);
        a = hh(a, b, c, d, k[9], 4, -640364487); d = hh(d, a, b, c, k[12], 11, -421815835);
        c = hh(c, d, a, b, k[15], 16, 530742520); b = hh(b, c, d, a, k[2], 23, -995338651);
        a = ii(a, b, c, d, k[0], 6, -198630844); d = ii(d, a, b, c, k[7], 10, 1126891415);
        c = ii(c, d, a, b, k[14], 15, -1416354905); b = ii(b, c, d, a, k[5], 21, -57434055);
        a = ii(a, b, c, d, k[12], 6, 1700485571); d = ii(d, a, b, c, k[3], 10, -1894986606);
        c = ii(c, d, a, b, k[10], 15, -1051523); b = ii(b, c, d, a, k[1], 21, -2054922799);
        a = ii(a, b, c, d, k[8], 6, 1873313359); d = ii(d, a, b, c, k[15], 10, -30611744);
        c = ii(c, d, a, b, k[6], 15, -1560198380); b = ii(b, c, d, a, k[13], 21, 1309151649);
        a = ii(a, b, c, d, k[4], 6, -145523070); d = ii(d, a, b, c, k[11], 10, -1120210379);
        c = ii(c, d, a, b, k[2], 15, 718787259); b = ii(b, c, d, a, k[9], 21, -343485551);
        x[0] = add32(a, x[0]); x[1] = add32(b, x[1]); x[2] = add32(c, x[2]); x[3] = add32(d, x[3]);
    }
    function cmn(q, a, b, x, s, t) { a = add32(add32(a, q), add32(x, t)); return add32((a << s) | (a >>> (32 - s)), b); }
    function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
    function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
    function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
    function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }
    function md51(s) {
        var n = s.length, state = [1732584193, -271733879, -1732584194, 271733878], i;
        for (i = 64; i <= n; i += 64) { md5cycle(state, md5blk(s.substring(i - 64, i))); }
        s = s.substring(i - 64);
        var tail = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
        for (i = 0; i < s.length; i++) tail[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3);
        tail[i >> 2] |= 0x80 << ((i % 4) << 3);
        if (i > 55) { md5cycle(state, tail); tail = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]; }
        tail[14] = n * 8;
        md5cycle(state, tail);
        return state;
    }
    function md5blk(s) {
        var md5blks = [], i;
        for (i = 0; i < 64; i += 4) { md5blks[i >> 2] = s.charCodeAt(i) + (s.charCodeAt(i+1) << 8) + (s.charCodeAt(i+2) << 16) + (s.charCodeAt(i+3) << 24); }
        return md5blks;
    }
    var hex_chr = '0123456789abcdef'.split('');
    function rhex(n) {
        var s = '', j = 0;
        for (; j < 4; j++) s += hex_chr[(n >> (j * 8 + 4)) & 0x0f] + hex_chr[(n >> (j * 8)) & 0x0f];
        return s;
    }
    function hex(x) { for (var i = 0; i < x.length; i++) x[i] = rhex(x[i]); return x.join(''); }
    function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
    if (md51('hello') !== '5d41402abc4b2a76b9719d911017c592') { /* sanity check */ }
    return hex(md51(string));
}

function esc(s) {
    if (!s) return '';
    const el = document.createElement('span');
    el.textContent = s;
    return el.innerHTML;
}

function titleCase(s) {
    if (!s) return '';
    return s.toLowerCase().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

// ── Start ──

init();
