/**
 * SMOVE ride kit for Safari: automatic bump detection during any ride + the end-of-ride summary.
 * Used by /map (navigation, "Start ride") and /ride (ride without a destination).
 *
 * - startSensors() must be called from the "Start ride" tap: that same tap lets Safari use the sensors.
 * - Nothing is asked during the ride: each bump gives a short vibration and a small badge.
 * - At the end, bumps are shared (anonymously, never within 200 m of start/end), then the summary
 *   shows them on a small map and the rider may say what they were (optional).
 */
const S = await import('/preview/shared.js');
const D = S.DETECTION;

// ---- anonymous device hash (rotates every 24 h, never linked to an account) ----------------
export async function deviceHash() {
  let secret = localStorage.getItem('smove-install-secret');
  if (!secret) { secret = crypto.randomUUID(); localStorage.setItem('smove-install-secret', secret); }
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(S.deviceHashInput(secret, Date.now())));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Asks Safari for motion sensors. Call it directly inside the tap handler (iOS requires a tap).
 * Resolves 'granted' | 'denied' | 'unsupported'.
 */
export async function startSensors() {
  if (typeof DeviceMotionEvent === 'undefined') return 'unsupported';
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    try { return (await DeviceMotionEvent.requestPermission()) === 'granted' ? 'granted' : 'denied'; } catch { return 'denied'; }
  }
  return 'granted';
}

/** Small badge "● n bumps": flashes orange when a bump is felt. Never blocks the screen. */
function badge() {
  let el = document.getElementById('smv-badge');
  if (!el) {
    el = document.createElement('div');
    el.id = 'smv-badge';
    el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
    el.style.cssText = 'position:fixed;left:12px;bottom:calc(env(safe-area-inset-bottom) + 132px);z-index:20;display:none;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;background:#fff;color:#1E2420;font:600 14px Inter,system-ui;box-shadow:0 2px 8px rgba(0,0,0,.18);pointer-events:none;transition:background .2s,color .2s';
    el.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/></svg><span></span>';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * One ride's detection. `vehicle`: scooter | bike | skateboard. `demo`: no sensors, no upload.
 * `knownAlerts`: route alerts (tram rails, potholes…) so known spots aren't asked about.
 */
export function createRide({ vehicle, demo = false, knownAlerts = [] }) {
  let det = null, start = null, last = null, uploadTimer = null, tick = null, flashTimer = null;
  let trams = [], known = [], hazardsCenter = null;
  const queue = [], review = [], sent = new Set();
  let felt = 0, mapped = 0;
  const b = badge();
  b.style.display = 'none';

  const near = (segs, at, m) => { const p = S.toXY(at); return segs.some(([a, c]) => S.pointSegDist(p, a, c) <= m); };
  const alertPts = knownAlerts.map((a) => [S.toXY(a.at), S.toXY(a.at)]);
  async function loadHazards(at) {
    hazardsCenter = at;
    const [x, y] = S.toXY(at), [w, s] = S.toLngLat([x - 400, y - 400]), [e, n] = S.toLngLat([x + 400, y + 400]);
    try {
      const fc = await fetch(`/hazards?bbox=${[w, s, e, n].map((v) => v.toFixed(5)).join(',')}&zoom=16`).then((r) => r.json());
      trams = []; known = [];
      for (const f of fc.features ?? []) {
        const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
        for (const l of lines) { const xy = l.map(S.toXY); for (let i = 1; i < xy.length; i++) (f.properties.type === 'tram_tracks' ? trams : known).push([xy[i - 1], xy[i]]); }
        if (f.geometry.type === 'Point') { const p = S.toXY(f.geometry.coordinates); known.push([p, p]); }
      }
    } catch { /* offline: no suppression */ }
  }

  function felt1(at, peakG, clientId, isDemo, unknownSpot = true) {
    felt++;
    review.push({ clientId, at, peakG, demo: isDemo, unknownSpot, typeGuess: 'shock' });
    if (navigator.vibrate) navigator.vibrate(60); // Safari on iPhone ignores this; the badge flash shows it
    b.style.display = 'flex';
    b.querySelector('span').textContent = String(felt);
    b.setAttribute('aria-label', `${felt} bump${felt === 1 ? '' : 's'} recorded`);
    b.style.background = '#C2410C'; b.style.color = '#fff';
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { b.style.background = '#fff'; b.style.color = '#1E2420'; }, 1500);
  }

  function onMotion(e) {
    if (!det) {
      const hz = e.interval > 0 ? Math.round(1000 / (e.interval < 1 ? e.interval * 1000 : e.interval)) : 60;
      det = new S.BumpDetector({
        vehicle, sampleHz: Math.min(100, Math.max(20, hz)),
        calibration: Number(localStorage.getItem(`smove-calibration-${vehicle}`)) || 1,
        isNearTram: (at) => near(trams, at, D.TRAM_IGNORE_RADIUS_M),
        isKnownHazard: (at) => near(known, at, D.DEBOUNCE_M) || near(alertPts, at, D.DEBOUNCE_M),
      });
    }
    const a = e.acceleration, g = e.accelerationIncludingGravity, r = e.rotationRate;
    if (!g || g.x == null) return;
    det.pushMotion({
      t: performance.timeOrigin + e.timeStamp,
      acc: a && a.x != null ? [a.x, a.y, a.z] : null,
      accWithGravity: [g.x, g.y, g.z],
      rotationDeg: r && r.alpha != null ? [r.alpha, r.beta, r.gamma] : [0, 0, 0],
    });
  }

  async function enqueue(ev) {
    const clientId = crypto.randomUUID();
    if (ev.typeGuess === 'shock') felt1(ev.at, ev.peakG, clientId, false, ev.unknownSpot);
    queue.push({
      clientId, deviceHash: await deviceHash(), typeGuess: ev.typeGuess, lng: ev.at[0], lat: ev.at[1], heading: ev.heading,
      speedKmh: ev.speedKmh, peakG: ev.peakG, rmsG: ev.rmsG, vehicle, gpsAccuracyM: ev.gpsAccuracyM,
      recordedAt: new Date(ev.t).toISOString(),
    });
  }

  async function flush(final, endAt) {
    if (demo || !queue.length || !start) return;
    const keep = new Set(S.privacyFilter(queue.map((e) => ({ ...e, at: [e.lng, e.lat] })), start, final ? endAt : null).map((e) => e.clientId));
    const send = queue.filter((e) => keep.has(e.clientId));
    try {
      if (send.length) {
        const r = await fetch('/hazard-events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: send }) });
        if (!r.ok) throw new Error(String(r.status));
        mapped += (await r.json()).stored ?? 0;
        for (const e of send) sent.add(e.clientId);
      }
      const done = final ? new Set(queue.map((e) => e.clientId)) : keep;
      for (let i = queue.length - 1; i >= 0; i--) if (done.has(queue[i].clientId)) queue.splice(i, 1);
    } catch { /* offline: kept for the next try */ }
  }

  return {
    /** Start listening (call after startSensors() said 'granted'; in a demo, does nothing). */
    begin() {
      if (demo) return;
      window.addEventListener('devicemotion', onMotion);
      tick = setInterval(() => { if (det) for (const ev of det.drain()) enqueue(ev); }, 250);
      uploadTimer = setInterval(() => flush(false), D.UPLOAD_INTERVAL_S * 1000);
    },
    /** Feed every GPS fix. */
    fix(at, speedKmh, heading, accuracyM) {
      start ??= at; last = at;
      if (!demo && (!hazardsCenter || S.dist(S.toXY(hazardsCenter), S.toXY(at)) > 250)) loadHazards(at);
      det?.pushLocation({ t: Date.now(), at, speedKmh, heading, accuracyM });
    },
    status() { return det ? det.status() : { state: 'warming_up' }; },
    signal() { return det ? det.signal() : []; },
    /** Demo ride: a typical pothole where the rider is (shown on the summary, never sent). */
    simulateBump(at) { felt1(at, 3.1, `demo-${Date.now()}`, true); },
    /** End of ride: stop, share the bumps, return what the summary shows. */
    async end() {
      window.removeEventListener('devicemotion', onMotion);
      clearInterval(tick); clearInterval(uploadTimer);
      if (det) for (const ev of det.drain()) await enqueue(ev);
      const learned = det?.learnedCalibration();
      if (learned) localStorage.setItem(`smove-calibration-${vehicle}`, String(learned));
      await flush(true, last);
      b.style.display = 'none';
      const bumps = S.bumpsToReview(review, D.SUMMARY_MAX_BUMPS)
        .map((r) => ({ ...r, uploaded: sent.has(r.clientId) }))
        .filter((r) => r.uploaded || r.demo); // bumps near start/end are never shared, so not asked about
      return { felt, mapped, bumps, demo };
    },
  };
}

/** End-of-ride summary: stats, bumps on a small map, optional "what was it?" per bump. */
export function showSummary({ title, stats = [], bumps, demo, mapped, felt = 0, onDone }) {
  const o = document.createElement('div');
  o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'smv-sum-title');
  o.style.cssText = 'position:fixed;inset:0;z-index:40;background:#fff;overflow:auto;font-family:Inter,system-ui,sans-serif;color:#1E2420';
  const chips = S.BUMP_LABELS.map((l) => `<button data-label="${l.value}" style="min-height:44px;padding:0 14px;border-radius:999px;border:0;background:#EAF3E8;font:600 14px Inter,system-ui;color:#1E2420">${l.label}</button>`).join('');
  o.innerHTML = `
    <div style="max-width:560px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 24px) 20px calc(env(safe-area-inset-bottom) + 32px);display:flex;flex-direction:column;gap:14px">
      <h1 id="smv-sum-title" style="font:700 26px Lexend,system-ui;margin:0">${title}</h1>
      ${stats.length ? `<div style="display:grid;grid-template-columns:repeat(${stats.length},1fr);gap:10px">${stats.map(([v, l]) => `<div style="background:#F6F8F5;border-radius:14px;padding:12px"><b style="display:block;font:700 22px Lexend,system-ui">${v}</b><span style="color:#5E6660;font-size:13px">${l}</span></div>`).join('')}</div>` : ''}
      <h2 style="font:600 18px Lexend,system-ui;margin:8px 0 0">${bumps.length ? `Bumps on this ride (${bumps.length})` : 'Bumps on this ride'}</h2>
      ${bumps.length ? `
        <p style="color:#5E6660;font-size:14px;line-height:1.45;margin:0">${demo ? 'Demo: nothing is sent.' : 'Already shared anonymously.'} If you remember, tell us what they were: it's optional. Bumps near where you started or stopped are never shared, so they aren't listed.</p>
        <div id="smv-sum-map" style="height:200px;border-radius:16px;overflow:hidden;background:#F3F4EF"></div>
        ${bumps.map((x, i) => `
          <div class="smv-bump" data-i="${i}" style="border-bottom:1px solid #EAF3E8;padding:8px 0;display:flex;flex-direction:column;gap:8px">
            <b>Bump ${i + 1} · ${x.peakG >= 3 ? 'strong' : x.peakG >= 2.2 ? 'medium' : 'light'}</b>
            <div class="smv-chips" style="display:flex;flex-wrap:wrap;gap:8px">${chips}</div>
          </div>`).join('')}`
      : `<p style="color:#5E6660;margin:0">${demo ? 'No bump simulated. In a demo ride, tap “Simulate a bump” to try it.' : felt ? `${felt} bump${felt === 1 ? '' : 's'} felt near where you started or stopped: not shared, to protect your privacy.` : 'No strong bump felt. Smooth ride!'}</p>`}
      ${!demo ? `<p style="color:#5E6660;font-size:14px;margin:0">${mapped} bump${mapped === 1 ? '' : 's'} shared. When 3 riders feel the same spot, it goes on the map for everyone.</p>` : ''}
      <button id="smv-sum-done" style="min-height:52px;border-radius:999px;border:0;background:#2F6B3C;color:#fff;font:600 16px Inter,system-ui;margin-top:8px">Done</button>
    </div>`;
  document.body.appendChild(o);

  o.querySelectorAll('.smv-bump').forEach((row) => {
    row.querySelector('.smv-chips').onclick = (e) => {
      const label = e.target.dataset?.label; if (!label) return;
      const x = bumps[+row.dataset.i];
      if (x.uploaded && !x.demo) fetch(`/hazard-events/${x.clientId}/label`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) }).catch(() => {});
      row.querySelector('.smv-chips').outerHTML = `<span style="color:#2F6B3C;font-weight:600;font-size:14px">Thanks: ${S.BUMP_LABELS.find((l) => l.value === label).label}${x.demo ? ' (demo, not sent)' : ''}</span>`;
    };
  });

  if (bumps.length && window.maplibregl) {
    fetch('/preview/style.json').then((r) => r.json()).then((style) => {
      delete style.overlays;
      const m = new maplibregl.Map({ container: 'smv-sum-map', style, interactive: false, attributionControl: false });
      m.on('load', () => {
        bumps.forEach((x, i) => {
          const el = document.createElement('div');
          el.textContent = String(i + 1);
          el.style.cssText = 'width:26px;height:26px;border-radius:13px;background:#C2410C;color:#fff;border:3px solid #fff;display:grid;place-items:center;font:700 12px Inter,system-ui;box-shadow:0 1px 4px rgba(0,0,0,.3)';
          new maplibregl.Marker({ element: el }).setLngLat(x.at).addTo(m);
        });
        const lons = bumps.map((x) => x.at[0]), lats = bumps.map((x) => x.at[1]);
        m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 40, maxZoom: 16, duration: 0 });
      });
    }).catch(() => {});
  }
  o.querySelector('#smv-sum-done').onclick = () => { o.remove(); onDone?.(); };
}
