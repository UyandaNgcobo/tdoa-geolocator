(() => {
  const SPEED_OF_SOUND = 343.0;
  const METERS_PER_DEG_LAT = 111320.0;

  // Local Tangent Plane GPS Anchor (Johannesburg) representing local (0, 0) meters
  const ANCHOR = { lat: -26.2041, lng: 28.0473 };
  const METERS_PER_DEG_LNG = METERS_PER_DEG_LAT * Math.cos((ANCHOR.lat * Math.PI) / 180);

  const PAIR_COLORS = [
    "#2563EB",
    "#D97706",
    "#16A34A",
    "#9333EA",
    "#0891B2",
    "#E11D48",
    "#4F46E5",
    "#65A30D",
  ];

  // Default Google Maps style in Light mode; clean dark map in Dark mode
  const MAP_STYLE_LIGHT = [];

  const MAP_STYLE_DARK = [
    { elementType: "geometry", stylers: [{ color: "#111114" }] },
    { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
    { elementType: "labels.text.fill", stylers: [{ color: "#8e8e98" }] },
    { elementType: "labels.text.stroke", stylers: [{ color: "#09090b" }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: "#1c1c21" }] },
    { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#27272a" }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#121a14" }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: "#0c131d" }] },
  ];

  const DEFAULT_MICS = [
    [0, 0],
    [60, 0],
    [0, 60],
    [60, 60],
  ];
  const DEFAULT_SOURCE = [20.0, 26.0];

  const state = {
    surface: "map", // 'map' | 'grid'
    mapType: "roadmap", // 'roadmap' | 'hybrid'
    mapsApiKey: "",
    mapsReady: false,
    micPositions: DEFAULT_MICS.map((p) => [...p]),
    sourcePos: [...DEFAULT_SOURCE],
    estimatedPos: [...DEFAULT_SOURCE],
    errorMm: 0,
    pairs: [],
    distances: [],
    sampleRate: 44100,
    showHyperbolas: true,
    showRays: false,
    dragging: null,
    hovered: null,
    world: { minX: -20, maxX: 80, minY: -20, maxY: 80 },
  };

  // =========================================================================
  // LOCAL TANGENT PLANE PROJECTION: METERS (x, y) <-> GPS (lat, lng)
  // =========================================================================
  function metersToLatLng(x, y) {
    return {
      lat: ANCHOR.lat + y / METERS_PER_DEG_LAT,
      lng: ANCHOR.lng + x / METERS_PER_DEG_LNG,
    };
  }

  function latLngToMeters(lat, lng) {
    return [
      (lng - ANCHOR.lng) * METERS_PER_DEG_LNG,
      (lat - ANCHOR.lat) * METERS_PER_DEG_LAT,
    ];
  }

  // DOM Elements
  const canvas = document.getElementById("tdoa-canvas");
  const ctx = canvas.getContext("2d");
  const canvasStage = document.getElementById("canvas-stage");
  const googleMapEl = document.getElementById("google-map");
  const mapsKeyOverlay = document.getElementById("maps-key-overlay");
  const mapsKeyInput = document.getElementById("maps-key-input");
  const mapsKeyMsg = document.getElementById("maps-key-msg");
  const btnSaveKey = document.getElementById("btn-save-key");
  const btnMapType = document.getElementById("btn-map-type");
  const surfaceBtns = document.querySelectorAll(".surface-btn");

  const valTruePos = document.getElementById("val-true-pos");
  const valEstPos = document.getElementById("val-est-pos");
  const valEstGps = document.getElementById("val-est-gps");
  const valError = document.getElementById("val-error");
  const micCountBadge = document.getElementById("mic-count-badge");
  const tdoaTableBody = document.getElementById("tdoa-table-body");
  const micListEl = document.getElementById("mic-list");
  const solverStatus = document.getElementById("solver-status");
  const solverStatusText = document.getElementById("solver-status-text");

  const btnAddMic = document.getElementById("btn-add-mic");
  const btnGenMics = document.getElementById("btn-gen-mics");
  const btnResetMics = document.getElementById("btn-reset-mics");
  const btnSaveWavs = document.getElementById("btn-save-wavs");
  const toggleHyperbolas = document.getElementById("toggle-hyperbolas");
  const toggleRays = document.getElementById("toggle-rays");

  const themeToggle = document.getElementById("theme-toggle");
  const themeLabel = document.getElementById("theme-label");

  const modeTabs = document.querySelectorAll(".mode-tab");
  const sandboxView = document.getElementById("sandbox-view");
  const liveView = document.getElementById("live-view");
  const btnRunSaved = document.getElementById("btn-run-saved");
  const savedWavsList = document.getElementById("saved-wavs-list");
  const liveEstPos = document.getElementById("live-est-pos");
  const liveStatusMsg = document.getElementById("live-status-msg");
  const liveTableBody = document.getElementById("live-table-body");

  // =========================================================================
  // SHARED HYPERBOLA CONTOUR GENERATOR (MARCHING SQUARES IN METERS)
  // Returns array of segments: [ [[x0,y0], [x1,y1]], ... ]
  // =========================================================================
  function computeHyperbolaSegments(micA, micB, targetDiff, bounds, resolution = 64) {
    const { minX, maxX, minY, maxY } = bounds;
    const dx = (maxX - minX) / resolution;
    const dy = (maxY - minY) / resolution;

    const field = new Float32Array((resolution + 1) * (resolution + 1));
    for (let r = 0; r <= resolution; r++) {
      const y = minY + r * dy;
      for (let c = 0; c <= resolution; c++) {
        const x = minX + c * dx;
        field[r * (resolution + 1) + c] =
          Math.hypot(x - micA[0], y - micA[1]) -
          Math.hypot(x - micB[0], y - micB[1]) -
          targetDiff;
      }
    }

    const interp = (v1, v2, p1, p2) => {
      const denom = v1 - v2;
      if (Math.abs(denom) < 1e-9) return (p1 + p2) * 0.5;
      return p1 + (v1 / denom) * (p2 - p1);
    };

    const segments = [];
    for (let r = 0; r < resolution; r++) {
      const y0 = minY + r * dy;
      const y1 = y0 + dy;
      for (let c = 0; c < resolution; c++) {
        const x0 = minX + c * dx;
        const x1 = x0 + dx;

        const v00 = field[r * (resolution + 1) + c];
        const v10 = field[r * (resolution + 1) + (c + 1)];
        const v11 = field[(r + 1) * (resolution + 1) + (c + 1)];
        const v01 = field[(r + 1) * (resolution + 1) + c];

        const pts = [];
        if ((v00 > 0) !== (v10 > 0)) pts.push([interp(v00, v10, x0, x1), y0]);
        if ((v10 > 0) !== (v11 > 0)) pts.push([x1, interp(v10, v11, y0, y1)]);
        if ((v11 > 0) !== (v01 > 0)) pts.push([interp(v11, v01, x1, x0), y1]);
        if ((v01 > 0) !== (v00 > 0)) pts.push([x0, interp(v01, v00, y1, y0)]);

        if (pts.length === 2) {
          segments.push([pts[0], pts[1]]);
        } else if (pts.length === 4) {
          segments.push([pts[0], pts[1]], [pts[2], pts[3]]);
        }
      }
    }
    return segments;
  }

  // Chain tiny marching-squares segments into smooth polylines for Google Maps
  function chainSegments(segments) {
    const key = (pt) => `${Math.round(pt[0] * 100)},${Math.round(pt[1] * 100)}`;
    const adj = new Map();
    segments.forEach(([a, b], idx) => {
      const ka = key(a);
      const kb = key(b);
      if (!adj.has(ka)) adj.set(ka, []);
      if (!adj.has(kb)) adj.set(kb, []);
      adj.get(ka).push({ to: b, toKey: kb, idx });
      adj.get(kb).push({ to: a, toKey: ka, idx });
    });

    const used = new Uint8Array(segments.length);
    const chains = [];

    for (let i = 0; i < segments.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const chain = [segments[i][0], segments[i][1]];

      // Extend forward
      while (true) {
        const tailKey = key(chain[chain.length - 1]);
        const next = (adj.get(tailKey) || []).find((e) => !used[e.idx]);
        if (!next) break;
        used[next.idx] = 1;
        chain.push(next.to);
      }
      // Extend backward
      while (true) {
        const headKey = key(chain[0]);
        const prev = (adj.get(headKey) || []).find((e) => !used[e.idx]);
        if (!prev) break;
        used[prev.idx] = 1;
        chain.unshift(prev.to);
      }
      if (chain.length >= 2) chains.push(chain);
    }
    return chains;
  }

  // =========================================================================
  // GOOGLE MAPS ENGINE
  // =========================================================================
  let gMap = null;
  let gMicMarkers = [];
  let gSourceMarker = null;
  let gEstMarker = null;
  let gHyperbolaLines = [];
  let gRayLines = [];
  let gScriptLoading = false;

  function makeMicIcon(index, isDark) {
    const red = isDark ? "#EF4444" : "#DC2626";
    const bg = isDark ? "#09090B" : "#FFFFFF";
    const textCol = isDark ? "#FAFAFA" : "#09090B";
    const isRef = index === 0;
    const nodeFill = isRef ? red : bg;
    const iconStroke = isRef ? "#FFFFFF" : red;
    const labelText = `M${index}`;

    // Centered at (15, 15) on the mic glyph; crisp label pill sits neatly to the right
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="60" height="30" viewBox="0 0 60 30">
        <rect x="2" y="2" width="56" height="26" rx="13" fill="${bg}" stroke="${red}" stroke-width="1.6"/>
        <circle cx="15" cy="15" r="10.5" fill="${nodeFill}" stroke="${red}" stroke-width="1.3"/>
        <rect x="12.6" y="8.5" width="4.8" height="7.6" rx="2.4" fill="none" stroke="${iconStroke}" stroke-width="1.4"/>
        <path d="M10.8 14.3a4.2 4.2 0 0 0 8.4 0" fill="none" stroke="${iconStroke}" stroke-width="1.35" stroke-linecap="round"/>
        <line x1="15" y1="18.6" x2="15" y2="21" stroke="${iconStroke}" stroke-width="1.35" stroke-linecap="round"/>
        <line x1="12.7" y1="21" x2="17.3" y2="21" stroke="${iconStroke}" stroke-width="1.35" stroke-linecap="round"/>
        <text x="41" y="18.8" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" fill="${textCol}">${labelText}</text>
      </svg>
    `;
    return {
      url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
      scaledSize: new google.maps.Size(60, 30),
      anchor: new google.maps.Point(15, 15),
    };
  }

  function makeSourceIcon() {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56">
        <circle cx="28" cy="28" r="10" fill="rgba(220,38,38,0.25)" stroke="#DC2626" stroke-width="2">
          <animate attributeName="r" from="9" to="25" dur="1.1s" repeatCount="indefinite"/>
          <animate attributeName="opacity" from="0.95" to="0" dur="1.1s" repeatCount="indefinite"/>
        </circle>
        <g>
          <animate attributeName="opacity" values="1;0.05;1" dur="0.8s" repeatCount="indefinite"/>
          <circle cx="28" cy="28" r="10" fill="none" stroke="#DC2626" stroke-width="2.1"/>
          <line x1="13" y1="28" x2="43" y2="28" stroke="#DC2626" stroke-width="1.9"/>
          <line x1="28" y1="13" x2="28" y2="43" stroke="#DC2626" stroke-width="1.9"/>
          <circle cx="28" cy="28" r="4.2" fill="#DC2626"/>
        </g>
      </svg>
    `;
    return {
      url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
      scaledSize: new google.maps.Size(56, 56),
      anchor: new google.maps.Point(28, 28),
    };
  }

  function makeEstimateIcon() {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">
        <polygon points="13,3 23,13 13,23 3,13" fill="rgba(22,163,74,0.18)" stroke="#16A34A" stroke-width="2.2"/>
      </svg>
    `;
    return {
      url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
      scaledSize: new google.maps.Size(26, 26),
      anchor: new google.maps.Point(13, 13),
    };
  }

  function loadGoogleMapsSdk(apiKey) {
    if (window.google && window.google.maps) {
      initGoogleMap();
      return;
    }
    if (gScriptLoading) return;
    gScriptLoading = true;

    window.__onTdoaMapsLoaded = () => {
      gScriptLoading = false;
      initGoogleMap();
    };

    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&callback=__onTdoaMapsLoaded`;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      gScriptLoading = false;
      mapsKeyOverlay.classList.remove("hidden");
      mapsKeyMsg.textContent = "Failed to load Google Maps SDK. Check your API key.";
    };
    document.head.appendChild(script);
  }

  function initGoogleMap() {
    if (gMap) return;
    mapsKeyOverlay.classList.add("hidden");
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";

    gMap = new google.maps.Map(googleMapEl, {
      center: metersToLatLng(30, 30),
      zoom: 18,
      mapTypeId: state.mapType,
      disableDefaultUI: true,
      zoomControl: true,
      disableDoubleClickZoom: true,
      styles: isDark ? MAP_STYLE_DARK : MAP_STYLE_LIGHT,
    });

    // Double-click map to add a new mic
    gMap.addListener("dblclick", (e) => {
      const [wx, wy] = latLngToMeters(e.latLng.lat(), e.latLng.lng());
      state.micPositions.push([Math.round(wx * 10) / 10, Math.round(wy * 10) / 10]);
      onGeometryChanged(true);
    });

    // Draggable Source marker (optimized: false so SVG pulse animation renders live)
    gSourceMarker = new google.maps.Marker({
      map: gMap,
      position: metersToLatLng(state.sourcePos[0], state.sourcePos[1]),
      draggable: true,
      optimized: false,
      icon: makeSourceIcon(),
      title: "True Sound Source (drag me)",
      zIndex: 200,
    });

    gSourceMarker.addListener("drag", (e) => {
      const [wx, wy] = latLngToMeters(e.latLng.lat(), e.latLng.lng());
      state.sourcePos = [wx, wy];
      computeLocalPreview();
      renderTelemetry();
      renderMapOverlays();
      scheduleBackendSolve(false);
    });

    gSourceMarker.addListener("dragend", (e) => {
      const [wx, wy] = latLngToMeters(e.latLng.lat(), e.latLng.lng());
      state.sourcePos = [Math.round(wx * 20) / 20, Math.round(wy * 20) / 20];
      onGeometryChanged(true);
    });

    // Python Estimate marker
    gEstMarker = new google.maps.Marker({
      map: gMap,
      position: metersToLatLng(state.estimatedPos[0], state.estimatedPos[1]),
      clickable: false,
      icon: makeEstimateIcon(),
      zIndex: 180,
    });

    state.mapsReady = true;
    syncMapMarkers();
    renderMapOverlays();
  }

  function syncMapMarkers() {
    if (!state.mapsReady || !gMap) return;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";

    // Rebuild mic markers if count changed
    if (gMicMarkers.length !== state.micPositions.length) {
      gMicMarkers.forEach((m) => m.setMap(null));
      gMicMarkers = state.micPositions.map(([mx, my], idx) => {
        const marker = new google.maps.Marker({
          map: gMap,
          position: metersToLatLng(mx, my),
          draggable: true,
          icon: makeMicIcon(idx, isDark),
          title: idx === 0 ? "Mic 0 (Reference)" : `Mic ${idx}`,
          zIndex: 150,
        });

        marker.addListener("drag", (e) => {
          const [wx, wy] = latLngToMeters(e.latLng.lat(), e.latLng.lng());
          state.micPositions[idx] = [wx, wy];
          computeLocalPreview();
          renderTelemetry();
          renderMapOverlays();
          scheduleBackendSolve(false);
        });

        marker.addListener("dragend", (e) => {
          const [wx, wy] = latLngToMeters(e.latLng.lat(), e.latLng.lng());
          state.micPositions[idx] = [Math.round(wx * 20) / 20, Math.round(wy * 20) / 20];
          onGeometryChanged(true);
        });

        return marker;
      });
    } else {
      state.micPositions.forEach(([mx, my], idx) => {
        gMicMarkers[idx].setPosition(metersToLatLng(mx, my));
        gMicMarkers[idx].setIcon(makeMicIcon(idx, isDark));
      });
    }

    if (gSourceMarker) {
      gSourceMarker.setPosition(metersToLatLng(state.sourcePos[0], state.sourcePos[1]));
    }
    if (gEstMarker && state.estimatedPos) {
      gEstMarker.setPosition(metersToLatLng(state.estimatedPos[0], state.estimatedPos[1]));
    }
  }

  function renderMapOverlays() {
    if (!state.mapsReady || !gMap) return;

    gHyperbolaLines.forEach((l) => l.setMap(null));
    gHyperbolaLines = [];
    gRayLines.forEach((l) => l.setMap(null));
    gRayLines = [];

    // Compute bounds in meters around all mics + source
    const xs = [...state.micPositions.map((p) => p[0]), state.sourcePos[0]];
    const ys = [...state.micPositions.map((p) => p[1]), state.sourcePos[1]];
    const pad = Math.max(12, (Math.max(...xs) - Math.min(...xs)) * 0.6);
    const bounds = {
      minX: Math.min(...xs) - pad,
      maxX: Math.max(...xs) + pad,
      minY: Math.min(...ys) - pad,
      maxY: Math.max(...ys) + pad,
    };

    if (state.showHyperbolas && state.micPositions.length >= 3) {
      const refMic = state.micPositions[0];
      state.pairs.forEach((pair, idx) => {
        const mic = state.micPositions[pair.mic_index];
        if (!mic) return;
        const color = PAIR_COLORS[idx % PAIR_COLORS.length];
        const segs = computeHyperbolaSegments(mic, refMic, pair.distance_diff_m, bounds, 54);
        const chains = chainSegments(segs);

        chains.forEach((chain) => {
          const path = chain.map(([x, y]) => metersToLatLng(x, y));
          const line = new google.maps.Polyline({
            map: gMap,
            path,
            strokeColor: color,
            strokeOpacity: 0.78,
            strokeWeight: 2,
            clickable: false,
            zIndex: 50,
          });
          gHyperbolaLines.push(line);
        });
      });
    }

    if (state.showRays) {
      const srcLatLng = metersToLatLng(state.sourcePos[0], state.sourcePos[1]);
      state.micPositions.forEach(([mx, my]) => {
        const line = new google.maps.Polyline({
          map: gMap,
          path: [srcLatLng, metersToLatLng(mx, my)],
          strokeColor: "#71717A",
          strokeOpacity: 0.55,
          strokeWeight: 1.2,
          clickable: false,
          zIndex: 40,
        });
        gRayLines.push(line);
      });
    }
  }

  // =========================================================================
  // 2D CAD GRID CANVAS ENGINE (FALLBACK & PURE MATH VIEW)
  // =========================================================================
  let viewMetrics = { scale: 40, offsetX: 0, offsetY: 0, width: 800, height: 600 };

  function updateCanvasSize() {
    const rect = canvasStage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    const worldW = state.world.maxX - state.world.minX;
    const worldH = state.world.maxY - state.world.minY;
    const pad = 42;
    const scale = Math.min((w - pad * 2) / worldW, (h - pad * 2) / worldH);

    const centerX = (state.world.minX + state.world.maxX) / 2;
    const centerY = (state.world.minY + state.world.maxY) / 2;

    viewMetrics = {
      scale,
      offsetX: w / 2 - centerX * scale,
      offsetY: h / 2 + centerY * scale,
      width: w,
      height: h,
    };
  }

  function worldToScreen(wx, wy) {
    return [
      viewMetrics.offsetX + wx * viewMetrics.scale,
      viewMetrics.offsetY - wy * viewMetrics.scale,
    ];
  }

  function screenToWorld(sx, sy) {
    return [
      (sx - viewMetrics.offsetX) / viewMetrics.scale,
      (viewMetrics.offsetY - sy) / viewMetrics.scale,
    ];
  }

  function getThemeColors() {
    const styles = getComputedStyle(document.documentElement);
    return {
      bg: styles.getPropertyValue("--bg-primary").trim(),
      grid: styles.getPropertyValue("--grid-line").trim(),
      gridMajor: styles.getPropertyValue("--grid-major").trim(),
      primary: styles.getPropertyValue("--line-primary").trim(),
      muted: styles.getPropertyValue("--line-muted").trim(),
      green: styles.getPropertyValue("--accent-green").trim(),
      crimson: styles.getPropertyValue("--accent-crimson").trim(),
    };
  }

  function drawGridCanvas() {
    if (state.surface !== "grid") return;
    const colors = getThemeColors();
    const { width, height } = viewMetrics;

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, width, height);

    const [wMinX, wMaxY] = screenToWorld(0, 0);
    const [wMaxX, wMinY] = screenToWorld(width, height);

    const startX = Math.floor(wMinX / 10) * 10;
    const endX = Math.ceil(wMaxX / 10) * 10;
    const startY = Math.floor(wMinY / 10) * 10;
    const endY = Math.ceil(wMaxY / 10) * 10;

    ctx.lineWidth = 1;
    for (let x = startX; x <= endX; x += 10) {
      const [sx] = worldToScreen(x, 0);
      ctx.strokeStyle = x === 0 ? colors.gridMajor : colors.grid;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
      ctx.stroke();
    }
    for (let y = startY; y <= endY; y += 10) {
      const [, sy] = worldToScreen(0, y);
      ctx.strokeStyle = y === 0 ? colors.gridMajor : colors.grid;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
      ctx.stroke();
    }

    ctx.fillStyle = colors.muted;
    ctx.font = "400 10px 'JetBrains Mono', monospace";
    for (let x = startX; x <= endX; x += 20) {
      const [sx] = worldToScreen(x, 0);
      ctx.fillText(`${x}m`, sx + 4, height - 8);
    }
    for (let y = startY; y <= endY; y += 20) {
      const [, sy] = worldToScreen(0, y);
      ctx.fillText(`${y}m`, 8, sy - 4);
    }

    // Hyperbolas
    if (state.showHyperbolas && state.micPositions.length >= 3) {
      const refMic = state.micPositions[0];
      const bounds = { minX: wMinX, maxX: wMaxX, minY: wMinY, maxY: wMaxY };
      state.pairs.forEach((pair, idx) => {
        const mic = state.micPositions[pair.mic_index];
        if (!mic) return;
        const color = PAIR_COLORS[idx % PAIR_COLORS.length];
        const segs = computeHyperbolaSegments(mic, refMic, pair.distance_diff_m, bounds, 72);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        segs.forEach(([a, b]) => {
          const [sx0, sy0] = worldToScreen(a[0], a[1]);
          const [sx1, sy1] = worldToScreen(b[0], b[1]);
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx1, sy1);
        });
        ctx.stroke();
        ctx.restore();
      });
    }

    // Rays
    const [srcX, srcY] = worldToScreen(state.sourcePos[0], state.sourcePos[1]);
    if (state.showRays) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = colors.muted;
      ctx.lineWidth = 1;
      state.micPositions.forEach(([mx, my]) => {
        const [sx, sy] = worldToScreen(mx, my);
        ctx.beginPath();
        ctx.moveTo(srcX, srcY);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      });
      ctx.restore();
    }

    // Mics (minimal mic glyph + label)
    state.micPositions.forEach(([mx, my], idx) => {
      const [sx, sy] = worldToScreen(mx, my);
      const hot =
        (state.hovered?.type === "mic" && state.hovered.index === idx) ||
        (state.dragging?.type === "mic" && state.dragging.index === idx);
      const isRef = idx === 0;
      const nodeFill = isRef ? colors.crimson : colors.bg;
      const iconStroke = isRef ? "#FFFFFF" : colors.crimson;

      if (hot) {
        ctx.beginPath();
        ctx.arc(sx, sy, 15, 0, Math.PI * 2);
        ctx.strokeStyle = colors.crimson;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Outer node circle
      ctx.fillStyle = nodeFill;
      ctx.strokeStyle = colors.crimson;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Minimal microphone glyph centered at (sx, sy)
      ctx.save();
      ctx.strokeStyle = iconStroke;
      ctx.lineWidth = 1.35;
      ctx.lineCap = "round";

      // Capsule
      ctx.beginPath();
      ctx.roundRect(sx - 2.3, sy - 6.2, 4.6, 7.2, 2.3);
      ctx.stroke();

      // U-cradle
      ctx.beginPath();
      ctx.arc(sx, sy - 0.6, 4.1, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();

      // Stand stem & base
      ctx.beginPath();
      ctx.moveTo(sx, sy + 3.5);
      ctx.lineTo(sx, sy + 5.8);
      ctx.moveTo(sx - 2.2, sy + 5.8);
      ctx.lineTo(sx + 2.2, sy + 5.8);
      ctx.stroke();
      ctx.restore();

      // Label
      ctx.fillStyle = colors.primary;
      ctx.font = "600 10.5px 'JetBrains Mono', monospace";
      ctx.fillText(`M${idx}`, sx + 14, sy + 3.5);
    });

    // Estimate
    if (state.estimatedPos) {
      const [ex, ey] = worldToScreen(state.estimatedPos[0], state.estimatedPos[1]);
      ctx.save();
      ctx.strokeStyle = colors.green;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ex, ey - 8);
      ctx.lineTo(ex + 8, ey);
      ctx.lineTo(ex, ey + 8);
      ctx.lineTo(ex - 8, ey);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // Source (expanding sonar pulse + full icon flashing in and out)
    const srcHot = state.hovered?.type === "source" || state.dragging?.type === "source";
    const now = performance.now();
    const pulseT = (now % 1100) / 1100;
    const flashAlpha = srcHot ? 1 : 0.05 + 0.95 * (0.5 + 0.5 * Math.sin((now / 800) * Math.PI * 2));

    ctx.save();
    ctx.strokeStyle = colors.crimson;
    ctx.fillStyle = colors.crimson;

    // Expanding pulse ring
    ctx.save();
    ctx.globalAlpha = (1 - pulseT) * 0.85;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(srcX, srcY, 8 + pulseT * 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Whole crosshair flashes in and out
    ctx.globalAlpha = flashAlpha;
    ctx.lineWidth = srcHot ? 2.1 : 1.7;
    ctx.beginPath();
    ctx.arc(srcX, srcY, srcHot ? 10 : 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(srcX - 13, srcY);
    ctx.lineTo(srcX + 13, srcY);
    ctx.moveTo(srcX, srcY - 13);
    ctx.lineTo(srcX, srcY + 13);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(srcX, srcY, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // PHYSICS PREVIEW + REAL PYTHON BACKEND SYNC
  // =========================================================================
  function computeLocalPreview() {
    const [sx, sy] = state.sourcePos;
    const distances = state.micPositions.map(([mx, my]) => Math.hypot(sx - mx, sy - my));
    const d0 = distances[0];
    const pairs = [];

    for (let i = 1; i < state.micPositions.length; i++) {
      const diffM = distances[i] - d0;
      const delayS = diffM / SPEED_OF_SOUND;
      pairs.push({
        mic_index: i,
        time_delay_s: delayS,
        time_delay_ms: delayS * 1000.0,
        distance_diff_m: diffM,
        true_diff_m: diffM,
        lag_samples: Math.round(delayS * state.sampleRate),
      });
    }

    state.distances = distances;
    state.pairs = pairs;
  }

  let simTimer = null;
  let simInFlight = false;
  let simQueued = false;

  function scheduleBackendSolve(immediate = false) {
    if (immediate) {
      clearTimeout(simTimer);
      runBackendSolve();
      return;
    }
    if (simTimer) return;
    simTimer = setTimeout(() => {
      simTimer = null;
      runBackendSolve();
    }, 55);
  }

  async function runBackendSolve() {
    if (simInFlight) {
      simQueued = true;
      return;
    }
    simInFlight = true;
    solverStatus.classList.add("busy");
    solverStatusText.textContent = "Solving...";

    try {
      const res = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mic_positions: state.micPositions,
          source_pos: state.sourcePos,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        state.estimatedPos = data.estimated_pos;
        state.errorMm = data.error_mm;
        state.pairs = data.pairs;
        state.distances = data.distances;
        solverStatusText.textContent = "Synced";
        renderTelemetry();
        renderAllViews(false);
      } else {
        solverStatusText.textContent = data.error || "Error";
      }
    } catch {
      solverStatusText.textContent = "Offline";
    } finally {
      simInFlight = false;
      solverStatus.classList.remove("busy");
      if (simQueued) {
        simQueued = false;
        runBackendSolve();
      }
    }
  }

  function renderAllViews(syncMarkers = true) {
    if (state.surface === "grid") {
      drawGridCanvas();
    } else if (state.mapsReady) {
      if (syncMarkers) syncMapMarkers();
      else if (gEstMarker && state.estimatedPos) {
        gEstMarker.setPosition(metersToLatLng(state.estimatedPos[0], state.estimatedPos[1]));
      }
      renderMapOverlays();
    }
  }

  function onGeometryChanged(immediateSolve = true) {
    computeLocalPreview();
    renderTelemetry();
    renderAllViews(true);
    scheduleBackendSolve(immediateSolve);
  }

  // =========================================================================
  // TELEMETRY SIDEBAR
  // =========================================================================
  function renderTelemetry() {
    const [sx, sy] = state.sourcePos;
    const [ex, ey] = state.estimatedPos;
    const estGps = metersToLatLng(ex, ey);

    valTruePos.textContent = `(${sx.toFixed(2)}, ${sy.toFixed(2)})`;
    valEstPos.textContent = `(${ex.toFixed(2)}, ${ey.toFixed(2)})`;
    valEstGps.textContent = `${estGps.lat.toFixed(6)}, ${estGps.lng.toFixed(6)}`;
    valError.textContent = `${state.errorMm.toFixed(1)} mm`;
    micCountBadge.textContent = `${state.micPositions.length} mics`;

    tdoaTableBody.innerHTML = state.pairs
      .map((p, idx) => {
        const color = PAIR_COLORS[idx % PAIR_COLORS.length];
        const signDt = p.time_delay_ms >= 0 ? "+" : "";
        const signDd = p.distance_diff_m >= 0 ? "+" : "";
        return `
          <tr>
            <td><span class="pair-swatch" style="background:${color}"></span>M${p.mic_index}</td>
            <td>${signDt}${p.time_delay_ms.toFixed(2)}</td>
            <td>${signDd}${p.distance_diff_m.toFixed(2)}</td>
            <td>${p.lag_samples}</td>
          </tr>
        `;
      })
      .join("");

    const canDelete = state.micPositions.length > 3;
    micListEl.innerHTML = state.micPositions
      .map(([mx, my], idx) => {
        const dist = state.distances[idx] ?? 0;
        return `
          <div class="mic-row">
            <div class="mic-row-left">
              <span class="mic-tag">M${idx}</span>
              <span>(${mx.toFixed(1)}, ${my.toFixed(1)})</span>
            </div>
            <div class="mic-row-right">
              <span class="mic-dist">${dist.toFixed(2)}m</span>
              <button type="button" class="mic-del-btn" data-remove-mic="${idx}" ${canDelete ? "" : "disabled"} title="Remove">&times;</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // =========================================================================
  // GRID CANVAS POINTER EVENTS
  // =========================================================================
  function hitTest(px, py) {
    const [srcX, srcY] = worldToScreen(state.sourcePos[0], state.sourcePos[1]);
    if (Math.hypot(px - srcX, py - srcY) <= 18) return { type: "source" };
    for (let i = state.micPositions.length - 1; i >= 0; i--) {
      const [mx, my] = worldToScreen(state.micPositions[i][0], state.micPositions[i][1]);
      if (Math.hypot(px - mx, py - my) <= 15) return { type: "mic", index: i };
    }
    return null;
  }

  function getPointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  canvas.addEventListener("pointerdown", (e) => {
    const [px, py] = getPointerPos(e);
    const hit = hitTest(px, py);
    if (hit) {
      state.dragging = hit;
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = "grabbing";
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const [px, py] = getPointerPos(e);
    if (state.dragging) {
      const [wx, wy] = screenToWorld(px, py);
      const cx = Math.max(-50, Math.min(60, Math.round(wx * 20) / 20));
      const cy = Math.max(-50, Math.min(60, Math.round(wy * 20) / 20));
      if (state.dragging.type === "source") state.sourcePos = [cx, cy];
      else state.micPositions[state.dragging.index] = [cx, cy];
      computeLocalPreview();
      renderTelemetry();
      drawGridCanvas();
      scheduleBackendSolve(false);
      return;
    }

    const hit = hitTest(px, py);
    const changed = JSON.stringify(hit) !== JSON.stringify(state.hovered);
    state.hovered = hit;
    canvas.style.cursor = hit ? "grab" : "crosshair";
    if (changed) drawGridCanvas();
  });

  function stopDragging() {
    if (!state.dragging) return;
    state.dragging = null;
    canvas.style.cursor = "crosshair";
    scheduleBackendSolve(true);
  }
  canvas.addEventListener("pointerup", stopDragging);
  canvas.addEventListener("pointercancel", stopDragging);

  canvas.addEventListener("dblclick", (e) => {
    const [px, py] = getPointerPos(e);
    if (hitTest(px, py)) return;
    const [wx, wy] = screenToWorld(px, py);
    state.micPositions.push([Math.round(wx * 10) / 10, Math.round(wy * 10) / 10]);
    onGeometryChanged(true);
  });

  // =========================================================================
  // CONTROLS & SURFACE SWITCHING
  // =========================================================================
  function setSurface(surface) {
    state.surface = surface;
    surfaceBtns.forEach((b) => b.classList.toggle("active", b.dataset.surface === surface));

    if (surface === "map") {
      canvas.classList.add("hidden");
      googleMapEl.classList.remove("hidden");
      btnMapType.classList.remove("hidden");
      if (state.mapsApiKey) {
        mapsKeyOverlay.classList.add("hidden");
        loadGoogleMapsSdk(state.mapsApiKey);
        if (state.mapsReady) {
          syncMapMarkers();
          renderMapOverlays();
        }
      } else {
        mapsKeyOverlay.classList.remove("hidden");
      }
    } else {
      googleMapEl.classList.add("hidden");
      mapsKeyOverlay.classList.add("hidden");
      btnMapType.classList.add("hidden");
      canvas.classList.remove("hidden");
      updateCanvasSize();
      drawGridCanvas();
    }
  }

  surfaceBtns.forEach((btn) => {
    btn.addEventListener("click", () => setSurface(btn.dataset.surface));
  });

  btnSaveKey.addEventListener("click", async () => {
    const key = mapsKeyInput.value.trim();
    if (!key) {
      mapsKeyMsg.textContent = "Please paste a valid Google Maps API key.";
      return;
    }
    mapsKeyMsg.textContent = "Saving key to .env...";
    try {
      const res = await fetch("/api/set-maps-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: key }),
      });
      if (res.ok) {
        state.mapsApiKey = key;
        mapsKeyOverlay.classList.add("hidden");
        loadGoogleMapsSdk(key);
      } else {
        mapsKeyMsg.textContent = "Could not save key.";
      }
    } catch {
      mapsKeyMsg.textContent = "Backend unreachable.";
    }
  });

  btnMapType.addEventListener("click", () => {
    state.mapType = state.mapType === "roadmap" ? "hybrid" : "roadmap";
    btnMapType.textContent = state.mapType === "roadmap" ? "Satellite" : "Road";
    if (gMap) gMap.setMapTypeId(state.mapType);
  });

  btnAddMic.addEventListener("click", () => {
    const x = Math.round((8 + Math.random() * 44) * 10) / 10;
    const y = Math.round((8 + Math.random() * 44) * 10) / 10;
    state.micPositions.push([x, y]);
    onGeometryChanged(true);
  });

  btnGenMics.addEventListener("click", () => {
    const count = Math.max(4, Math.min(6, state.micPositions.length));
    const generated = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const radius = 26 + Math.random() * 18;
      generated.push([
        Math.round((30 + Math.cos(angle) * radius) * 10) / 10,
        Math.round((30 + Math.sin(angle) * radius) * 10) / 10,
      ]);
    }
    state.micPositions = generated;
    onGeometryChanged(true);
  });

  btnResetMics.addEventListener("click", () => {
    state.micPositions = DEFAULT_MICS.map((p) => [...p]);
    state.sourcePos = [...DEFAULT_SOURCE];
    if (gMap) {
      gMap.panTo(metersToLatLng(30, 30));
      gMap.setZoom(18);
    }
    onGeometryChanged(true);
  });

  btnSaveWavs.addEventListener("click", async () => {
    btnSaveWavs.textContent = "Saving...";
    try {
      const res = await fetch("/api/save-wavs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mic_positions: state.micPositions,
          source_pos: state.sourcePos,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        btnSaveWavs.textContent = `Saved ${data.count}`;
        savedWavsList.textContent = `Files in sample audio/: ${data.wav_files.join(", ")}`;
        setTimeout(() => (btnSaveWavs.textContent = "Save WAVs"), 1500);
      }
    } catch {
      btnSaveWavs.textContent = "Failed";
      setTimeout(() => (btnSaveWavs.textContent = "Save WAVs"), 1500);
    }
  });

  micListEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-mic]");
    if (!btn || state.micPositions.length <= 3) return;
    state.micPositions.splice(Number(btn.dataset.removeMic), 1);
    onGeometryChanged(true);
  });

  toggleHyperbolas.addEventListener("change", () => {
    state.showHyperbolas = toggleHyperbolas.checked;
    renderAllViews(false);
  });

  toggleRays.addEventListener("change", () => {
    state.showRays = toggleRays.checked;
    renderAllViews(false);
  });

  themeToggle.addEventListener("click", () => {
    const html = document.documentElement;
    const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
    html.setAttribute("data-theme", next);
    themeLabel.textContent = next === "dark" ? "Light" : "Dark";
    if (gMap) {
      gMap.setOptions({ styles: next === "dark" ? MAP_STYLE_DARK : MAP_STYLE_LIGHT });
      syncMapMarkers();
    }
    drawGridCanvas();
  });

  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      modeTabs.forEach((t) => {
        t.classList.remove("active");
        t.setAttribute("aria-selected", "false");
      });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");

      if (tab.dataset.tab === "sandbox") {
        sandboxView.classList.remove("hidden");
        liveView.classList.add("hidden");
        updateCanvasSize();
        renderAllViews(false);
      } else {
        sandboxView.classList.add("hidden");
        liveView.classList.remove("hidden");
      }
    });
  });

  btnRunSaved.addEventListener("click", async () => {
    liveStatusMsg.textContent = "Running audio.py -> correlation.py -> locator.py...";
    try {
      const res = await fetch("/api/run-saved", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mic_positions: state.micPositions }),
      });
      const data = await res.json();
      if (!res.ok) {
        liveEstPos.textContent = "Error";
        liveStatusMsg.textContent = data.error;
        return;
      }
      liveEstPos.textContent = `(${data.estimated_pos[0].toFixed(3)}, ${data.estimated_pos[1].toFixed(3)}) m`;
      liveStatusMsg.textContent = `Localized using ${data.pairs.length + 1} saved WAV files from sample audio/.`;
      savedWavsList.textContent = `Files in sample audio/: ${data.wav_files.join(", ")}`;
      liveTableBody.innerHTML = data.pairs
        .map((p) => {
          const signDt = p.time_delay_ms >= 0 ? "+" : "";
          const signDd = p.distance_diff_m >= 0 ? "+" : "";
          return `
            <tr>
              <td>M${p.mic_index} &minus; M0</td>
              <td>${signDt}${p.time_delay_ms.toFixed(2)}</td>
              <td>${signDd}${p.distance_diff_m.toFixed(2)}</td>
              <td>${p.lag_samples}</td>
            </tr>
          `;
        })
        .join("");
    } catch {
      liveStatusMsg.textContent = "Could not reach backend server.";
    }
  });

  // =========================================================================
  // INIT
  // =========================================================================
  async function init() {
    updateCanvasSize();
    window.addEventListener("resize", () => {
      updateCanvasSize();
      drawGridCanvas();
    });

    try {
      const res = await fetch("/api/config");
      const cfg = await res.json();
      state.sampleRate = cfg.target_sr || 44100;
      state.mapsApiKey = cfg.google_maps_api_key || "";
      savedWavsList.textContent = cfg.wav_files?.length
        ? `Files in sample audio/: ${cfg.wav_files.join(", ")}`
        : "No WAV files found in sample audio/ yet.";
    } catch {
      // Fallback to defaults
    }

    computeLocalPreview();
    renderTelemetry();
    setSurface("map");
    scheduleBackendSolve(true);
  }

  // Animate the flashing source pulse when 2D Grid is active
  function gridPulseLoop() {
    if (state.surface === "grid" && !sandboxView.classList.contains("hidden")) {
      drawGridCanvas();
    }
    requestAnimationFrame(gridPulseLoop);
  }

  init();
  requestAnimationFrame(gridPulseLoop);
})();
