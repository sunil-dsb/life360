(() => {
  const TOKEN_RE = /^[a-f0-9]{64}$/i;
  const VIEWER_STORAGE_KEY = "safecordon_viewer_id_v1";
  const DEFAULT_POLL_MS = 7000;
  const MAX_BACKOFF_MS = 30000;
  const APPROX_ACCURACY_M = 80;
  const STALE_AFTER_SEC = 180;

  const config = window.SAFECORDON_LIVE_CONFIG || {};
  const supabaseUrl = String(config.supabaseUrl || "").replace(/\/+$/, "");
  const supabaseAnonKey = String(config.supabaseAnonKey || "").trim();
  const mapStyleUrl =
    String(config.mapStyleUrl || "").trim() ||
    "https://tiles.openfreemap.org/styles/liberty";
  const pollIntervalMs = Number(config.pollIntervalMs) > 0 ? Number(config.pollIntervalMs) : DEFAULT_POLL_MS;

  const els = {
    map: document.getElementById("map"),
    topBar: document.getElementById("top-bar"),
    statusDot: document.getElementById("status-dot"),
    statusLabel: document.getElementById("status-label"),
    senderTitle: document.getElementById("sender-title"),
    timerPill: document.getElementById("timer-pill"),
    recenterBtn: document.getElementById("recenter-btn"),
    bottomCard: document.getElementById("bottom-card"),
    noticeBanner: document.getElementById("notice-banner"),
    primaryReadout: document.getElementById("primary-readout"),
    freshnessText: document.getElementById("freshness-text"),
    accuracyBadge: document.getElementById("accuracy-badge"),
    stateScreen: document.getElementById("state-screen"),
    stateIcon: document.getElementById("state-icon"),
    stateTitle: document.getElementById("state-title"),
    stateMessage: document.getElementById("state-message"),
    retryBtn: document.getElementById("retry-btn"),
  };

  let token = readTokenFromUrl();
  let viewerId = getOrCreateViewerId();
  let map = null;
  let mapReady = false;
  let userMarker = null;
  let userMarkerEl = null;
  let destMarker = null;
  let animFrameId = null;
  let currentPin = null; // { lat, lng }
  let latestPayload = null;
  let serverOffsetMs = 0;
  let expiresAtMs = null;
  let stoppedPermanently = false;
  let pollTimer = null;
  let tickTimer = null;
  let errorStreak = 0;
  let userMovedMap = false;
  let hasFittedOnce = false;
  let inFlight = false;

  function readTokenFromUrl() {
    const hash = window.location.hash.replace(/^#/, "").trim();
    if (TOKEN_RE.test(hash)) return hash.toLowerCase();
    const parts = window.location.pathname.split("/").filter(Boolean);
    const last = parts[parts.length - 1] || "";
    if (TOKEN_RE.test(last)) return last.toLowerCase();
    return null;
  }

  function getOrCreateViewerId() {
    try {
      const existing = window.localStorage.getItem(VIEWER_STORAGE_KEY);
      if (existing && /^[A-Za-z0-9._-]{16,128}$/.test(existing)) {
        return existing;
      }
      const created =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
      window.localStorage.setItem(VIEWER_STORAGE_KEY, created);
      return created;
    } catch {
      return `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    }
  }

  function formatCountdown(remainingMs) {
    const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatDistance(meters) {
    if (typeof meters !== "number" || !Number.isFinite(meters)) return null;
    if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
    const km = meters / 1000;
    return km >= 10 ? `${km.toFixed(0)} km` : `${km.toFixed(1)} km`;
  }

  function formatAge(ageSec) {
    const s = Math.max(0, Math.floor(ageSec));
    if (s < 10) return "Just now";
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m ago`;
  }

  function createCirclePolygon(lng, lat, radiusMeters, steps = 48) {
    const safeRadius = Math.max(15, Math.min(radiusMeters, 2000));
    const earthRadius = 6371000;
    const dLat = (safeRadius / earthRadius) * (180 / Math.PI);
    const dLng =
      (safeRadius / (earthRadius * Math.max(0.1, Math.cos((lat * Math.PI) / 180)))) *
      (180 / Math.PI);
    const coords = [];
    for (let i = 0; i <= steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      coords.push([lng + Math.cos(angle) * dLng, lat + Math.sin(angle) * dLat]);
    }
    return {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [coords] },
      properties: {},
    };
  }

  function showStateScreen(kind, title, message, allowRetry = false) {
    els.stateIcon.className = `state-icon ${kind}`;
    els.stateTitle.textContent = title;
    els.stateMessage.textContent = message;
    els.retryBtn.classList.toggle("hidden", !allowRetry);
    els.stateScreen.classList.remove("hidden");
    els.topBar.classList.add("hidden");
    els.bottomCard.classList.add("hidden");
    els.recenterBtn.classList.add("hidden");
  }

  function showMapChrome() {
    els.stateScreen.classList.add("hidden");
    els.topBar.classList.remove("hidden");
    els.bottomCard.classList.remove("hidden");
    els.recenterBtn.classList.remove("hidden");
  }

  function setNotice(text) {
    if (!text) {
      els.noticeBanner.textContent = "";
      els.noticeBanner.classList.add("hidden");
      return;
    }
    els.noticeBanner.textContent = text;
    els.noticeBanner.classList.remove("hidden");
  }

  function clearMapAndMemory() {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (userMarker) {
      userMarker.remove();
      userMarker = null;
      userMarkerEl = null;
    }
    if (destMarker) {
      destMarker.remove();
      destMarker = null;
    }
    if (map) {
      map.remove();
      map = null;
      mapReady = false;
    }
    currentPin = null;
    latestPayload = null;
    expiresAtMs = null;
    hasFittedOnce = false;
    userMovedMap = false;
  }

  function stopForever(title, message) {
    stoppedPermanently = true;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    clearMapAndMemory();
    showStateScreen("ended", title, message, false);
  }

  function ensureMap(centerLng, centerLat) {
    if (map) return true;
    if (typeof window.maplibregl === "undefined") {
      els.recenterBtn.classList.add("hidden");
      setNotice("Map tiles couldn't load on this network. Live coordinates are still updating.");
      return false;
    }
    map = new window.maplibregl.Map({
      container: els.map,
      style: mapStyleUrl,
      center: [centerLng, centerLat],
      zoom: 15,
      attributionControl: true,
    });

    map.on("dragstart", () => {
      userMovedMap = true;
    });
    map.on("zoomstart", (ev) => {
      if (ev && ev.originalEvent) userMovedMap = true;
    });

    map.on("load", () => {
      mapReady = true;
      map.addSource("accuracy-ring", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "accuracy-ring-fill",
        type: "fill",
        source: "accuracy-ring",
        paint: {
          "fill-color": "#7c3aed",
          "fill-opacity": 0.14,
        },
      });
      map.addLayer({
        id: "accuracy-ring-line",
        type: "line",
        source: "accuracy-ring",
        paint: {
          "line-color": "#7c3aed",
          "line-width": 1.5,
          "line-opacity": 0.45,
        },
      });
      map.addSource("route-line", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "route-line-layer",
        type: "line",
        source: "route-line",
        paint: {
          "line-color": "#7c3aed",
          "line-width": 2.5,
          "line-dasharray": [2, 2],
          "line-opacity": 0.7,
        },
      });
      if (latestPayload) {
        updateMapLayers(latestPayload);
      }
    });
  }

  function animateMarkerTo(nextLat, nextLng) {
    if (!map) return;
    if (!userMarker) {
      userMarkerEl = document.createElement("div");
      userMarkerEl.className = "user-marker";
      userMarker = new window.maplibregl.Marker({ element: userMarkerEl })
        .setLngLat([nextLng, nextLat])
        .addTo(map);
      currentPin = { lat: nextLat, lng: nextLng };
      return;
    }

    const from = currentPin ? { ...currentPin } : { lat: nextLat, lng: nextLng };
    const distSq = (nextLat - from.lat) ** 2 + (nextLng - from.lng) ** 2;
    if (distSq < 1e-11) {
      userMarker.setLngLat([nextLng, nextLat]);
      currentPin = { lat: nextLat, lng: nextLng };
      return;
    }

    if (animFrameId !== null) cancelAnimationFrame(animFrameId);
    const started = performance.now();
    const duration = 1400;

    function step(now) {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const lat = from.lat + (nextLat - from.lat) * eased;
      const lng = from.lng + (nextLng - from.lng) * eased;
      currentPin = { lat, lng };
      if (userMarker) userMarker.setLngLat([lng, lat]);
      if (t < 1 && !stoppedPermanently) {
        animFrameId = requestAnimationFrame(step);
      } else {
        animFrameId = null;
      }
    }

    animFrameId = requestAnimationFrame(step);
  }

  function fitMapToPayload(payload, force = false) {
    if (!map || !payload?.location) return;
    if (hasFittedOnce && !force) return;

    const { lat, lng } = payload.location;
    if (payload.destination) {
      const bounds = new window.maplibregl.LngLatBounds(
        [lng, lat],
        [payload.destination.lng, payload.destination.lat],
      );
      map.fitBounds(bounds, {
        padding: { top: 100, right: 48, bottom: 180, left: 48 },
        maxZoom: 16,
        duration: force ? 500 : 0,
      });
    } else {
      map.easeTo({ center: [lng, lat], zoom: 16, duration: force ? 450 : 0 });
    }
    hasFittedOnce = true;
    userMovedMap = false;
  }

  function updateMapLayers(payload) {
    if (!map || !payload?.location) return;
    const { lat, lng, accuracyMeters, ageSeconds } = payload.location;
    animateMarkerTo(lat, lng);

    if (userMarkerEl) {
      userMarkerEl.classList.toggle("stale", ageSeconds > STALE_AFTER_SEC);
    }

    if (payload.destination) {
      if (!destMarker) {
        const destEl = document.createElement("div");
        destEl.className = "dest-marker";
        destMarker = new window.maplibregl.Marker({ element: destEl, anchor: "bottom" })
          .setLngLat([payload.destination.lng, payload.destination.lat])
          .addTo(map);
      } else {
        destMarker.setLngLat([payload.destination.lng, payload.destination.lat]);
      }
    } else if (destMarker) {
      destMarker.remove();
      destMarker = null;
    }

    if (mapReady) {
      const ringSrc = map.getSource("accuracy-ring");
      if (ringSrc) {
        if (typeof accuracyMeters === "number" && accuracyMeters > 15) {
          ringSrc.setData(createCirclePolygon(lng, lat, accuracyMeters));
        } else {
          ringSrc.setData({ type: "FeatureCollection", features: [] });
        }
      }

      const lineSrc = map.getSource("route-line");
      if (lineSrc) {
        if (payload.destination && !payload.arrived) {
          lineSrc.setData({
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: [
                [lng, lat],
                [payload.destination.lng, payload.destination.lat],
              ],
            },
            properties: {},
          });
        } else {
          lineSrc.setData({ type: "FeatureCollection", features: [] });
        }
      }
    }

    if (!hasFittedOnce) {
      fitMapToPayload(payload, false);
    } else if (!userMovedMap && !payload.destination) {
      map.easeTo({ center: [lng, lat], duration: 700 });
    }
  }

  function renderClockAndFreshness() {
    if (stoppedPermanently || !latestPayload) return;
    const nowServerMs = Date.now() + serverOffsetMs;

    if (expiresAtMs !== null) {
      const remainingMs = expiresAtMs - nowServerMs;
      if (remainingMs <= 0) {
        stopForever("This live link has ended", "The sharing time has expired.");
        return;
      }
      els.timerPill.textContent = formatCountdown(remainingMs);
      els.timerPill.classList.toggle("urgent", remainingMs <= 5 * 60 * 1000);
    }

    const loc = latestPayload.location;
    if (!loc) {
      els.statusDot.className = "status-dot waiting";
      els.statusLabel.textContent = "WAITING";
      els.freshnessText.textContent = "Waiting for first location update...";
      els.freshnessText.classList.remove("stale");
      return;
    }

    const recordedMs = Date.parse(loc.recordedAt);
    const liveAgeSec = Number.isFinite(recordedMs)
      ? Math.max(0, Math.floor((nowServerMs - recordedMs) / 1000))
      : loc.ageSeconds || 0;
    const isStale = liveAgeSec > STALE_AFTER_SEC;

    els.statusDot.className = `status-dot ${isStale ? "stale" : "live"}`;
    els.statusLabel.textContent = isStale ? "STALE" : "LIVE";
    els.freshnessText.textContent = isStale
      ? `Last updated ${formatAge(liveAgeSec)} (waiting for signal)`
      : `Updated ${formatAge(liveAgeSec)}`;
    els.freshnessText.classList.toggle("stale", isStale);
  }

  function renderPayload(payload) {
    latestPayload = payload;
    const parsedServer = Date.parse(payload.serverTime);
    if (Number.isFinite(parsedServer)) {
      serverOffsetMs = parsedServer - Date.now();
    }
    const parsedExp = Date.parse(payload.expiresAt);
    expiresAtMs = Number.isFinite(parsedExp) ? parsedExp : null;

    const firstName = String(payload.firstName || "Someone").trim() || "Someone";
    els.senderTitle.textContent = `${firstName}'s live location`;

    if (!payload.location) {
      showStateScreen(
        "loading",
        `${firstName}'s live link is active`,
        "Waiting for the first GPS location fix...",
        false,
      );
      return;
    }

    showMapChrome();
    setNotice(null);

    if (payload.destination) {
      if (payload.arrived) {
        els.primaryReadout.textContent = `Arrived at ${payload.destination.name}`;
      } else {
        const distLabel = formatDistance(payload.remainingDistanceM);
        els.primaryReadout.textContent = distLabel
          ? `${distLabel} away from ${payload.destination.name}`
          : `Heading to ${payload.destination.name}`;
      }
    } else {
      els.primaryReadout.textContent = "Sharing live location";
    }

    const acc = payload.location.accuracyMeters;
    if (typeof acc === "number" && acc > APPROX_ACCURACY_M) {
      els.accuracyBadge.textContent = `Approximate (±${Math.round(acc)} m)`;
      els.accuracyBadge.classList.remove("hidden");
    } else {
      els.accuracyBadge.classList.add("hidden");
    }

    const hasMap = ensureMap(payload.location.lng, payload.location.lat);
    if (hasMap) {
      updateMapLayers(payload);
    } else {
      els.primaryReadout.textContent = `${payload.location.lat.toFixed(5)}, ${payload.location.lng.toFixed(5)}`;
    }
    renderClockAndFreshness();
  }

  function scheduleNextPoll(delayMs) {
    if (stoppedPermanently) return;
    if (pollTimer) clearTimeout(pollTimer);
    if (document.hidden) return;
    pollTimer = setTimeout(() => {
      void fetchLiveState();
    }, delayMs);
  }

  async function fetchLiveState() {
    if (stoppedPermanently || inFlight || !token || !supabaseUrl) return;
    inFlight = true;

    try {
      const headers = {
        "x-live-link-token": token,
        "x-viewer-id": viewerId,
      };
      if (supabaseAnonKey) headers.apikey = supabaseAnonKey;

      const res = await fetch(`${supabaseUrl}/functions/v1/live-link`, {
        method: "GET",
        headers,
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });

      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (res.status === 410) {
        stopForever(
          "This live link has ended",
          "The sender stopped sharing or this link has expired.",
        );
        return;
      }
      if (res.status === 404 || res.status === 400) {
        stopForever(
          "This live link isn't valid",
          "Check that you opened the complete link, or ask the sender for a new one.",
        );
        return;
      }
      if (res.status === 403) {
        stopForever(
          "Viewer limit reached",
          "This live link has reached its maximum number of viewers.",
        );
        return;
      }
      if (res.status === 429) {
        const retrySec = Number(res.headers.get("Retry-After")) || 20;
        if (latestPayload) {
          setNotice("Too many updates right now. Retrying shortly...");
        } else {
          showStateScreen(
            "ended",
            "Please wait a moment",
            "Too many requests right now. We'll try again shortly.",
            true,
          );
        }
        scheduleNextPoll(Math.min(MAX_BACKOFF_MS, retrySec * 1000));
        return;
      }
      if (!res.ok || !body || body.status !== "active") {
        throw new Error(body?.error || "Connection error");
      }

      errorStreak = 0;
      renderPayload(body);
      scheduleNextPoll(pollIntervalMs);
    } catch {
      errorStreak += 1;
      const backoff = Math.min(MAX_BACKOFF_MS, pollIntervalMs * Math.pow(1.6, Math.min(errorStreak, 4)));
      if (latestPayload) {
        setNotice("Connection hiccup. Retrying automatically...");
      } else {
        showStateScreen(
          "ended",
          "Couldn't load live location",
          "Check your internet connection and try again.",
          true,
        );
      }
      scheduleNextPoll(backoff);
    } finally {
      inFlight = false;
    }
  }

  els.recenterBtn.addEventListener("click", () => {
    if (latestPayload) fitMapToPayload(latestPayload, true);
  });

  els.retryBtn.addEventListener("click", () => {
    if (stoppedPermanently) return;
    errorStreak = 0;
    showStateScreen("loading", "Connecting...", "Checking this SafeCordon live location link.");
    void fetchLiveState();
  });

  document.addEventListener("visibilitychange", () => {
    if (stoppedPermanently) return;
    if (document.hidden) {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    } else {
      void fetchLiveState();
    }
  });

  window.addEventListener("hashchange", () => {
    const nextToken = readTokenFromUrl();
    if (nextToken === token) return;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    clearMapAndMemory();
    token = nextToken;
    errorStreak = 0;
    inFlight = false;
    if (!token) {
      stopForever(
        "This live link isn't valid",
        "Ask the sender to share the full SafeCordon live link again.",
      );
      return;
    }
    stoppedPermanently = false;
    showStateScreen("loading", "Connecting...", "Checking this SafeCordon live location link.");
    tickTimer = setInterval(renderClockAndFreshness, 1000);
    void fetchLiveState();
  });

  if (!token) {
    stopForever(
      "This live link isn't valid",
      "Ask the sender to share the full SafeCordon live link again.",
    );
    return;
  }

  if (!supabaseUrl) {
    showStateScreen(
      "ended",
      "Viewer not configured",
      "Set PUBLIC_SUPABASE_URL in Vercel project settings to activate this viewer.",
      false,
    );
    return;
  }

  tickTimer = setInterval(renderClockAndFreshness, 1000);
  void fetchLiveState();
})();
