const sessionId = localStorage.getItem("ecerrands-session") || crypto.randomUUID();
localStorage.setItem("ecerrands-session", sessionId);

const mic = document.getElementById("mic");
const micLabel = document.getElementById("mic-label");
const form = document.getElementById("talk-form");
const utterance = document.getElementById("utterance");
const speech = document.getElementById("speech");
const transcriptEl = document.getElementById("transcript");
const quoteEl = document.getElementById("quote");
const bookingEl = document.getElementById("booking");
const muteBtn = document.getElementById("mute");
const modePill = document.getElementById("mode-pill");

let muted = localStorage.getItem("ecerrands-mute") === "1";
let recorder = null;
let chunks = [];
let activeOrderId = null;
let pollTimer = null;
let audioCtx = null;

const map = L.map("map").setView([-1.2864, 36.8172], 12);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap",
}).addTo(map);

const routeLayer = L.layerGroup().addTo(map);
const riderIcon = L.divIcon({
  className: "reindeer",
  html: "🦌",
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});
let riderMarker = null;
let pickupMarker = null;
let dropMarker = null;

function setMuteLabel() {
  muteBtn.textContent = muted ? "Jingle: muted" : "Jingle: on";
}
setMuteLabel();

muteBtn.addEventListener("click", () => {
  muted = !muted;
  localStorage.setItem("ecerrands-mute", muted ? "1" : "0");
  setMuteLabel();
});

function jingle() {
  if (muted) return;
  audioCtx = audioCtx || new AudioContext();
  const notes = [659, 659, 659, 659, 659, 659, 659, 784, 523, 587, 659];
  notes.forEach((freq, i) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = freq;
    osc.type = "square";
    gain.gain.value = 0.04;
    osc.connect(gain).connect(audioCtx.destination);
    const start = audioCtx.currentTime + i * 0.12;
    osc.start(start);
    osc.stop(start + 0.1);
  });
}

async function speak(text) {
  if (!text) return;
  speech.textContent = text;
  try {
    const response = await fetch("/api/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const type = response.headers.get("content-type") || "";
    if (type.includes("audio")) {
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      await audio.play();
      return;
    }
  } catch {
    // Browser speech is the fallback.
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  }
}

function drawRoute(route, riderPosition) {
  routeLayer.clearLayers();
  if (!route?.coordinates?.length) return;
  const latlngs = route.coordinates.map(([lon, lat]) => [lat, lon]);
  L.polyline(latlngs, { color: "#d0122d", weight: 6 }).addTo(routeLayer);
  const start = latlngs[0];
  const end = latlngs[latlngs.length - 1];
  pickupMarker = L.marker(start).addTo(routeLayer).bindPopup("Pickup");
  dropMarker = L.marker(end).addTo(routeLayer).bindPopup("Drop-off");
  const pos = riderPosition || { lat: start[0], lon: start[1] };
  riderMarker = L.marker([pos.lat, pos.lon], { icon: riderIcon }).addTo(routeLayer);
  map.fitBounds(L.latLngBounds(latlngs).pad(0.2));
}

function moveRider(order) {
  if (!order?.route) return;
  if (!riderMarker) drawRoute(order.route, order.riderPosition);
  if (order.riderPosition && riderMarker) {
    riderMarker.setLatLng([order.riderPosition.lat, order.riderPosition.lon]);
  }
  document.getElementById("map-caption").textContent =
    `${order.riderName || "Rider"} · ${order.status} · ${Math.round((order.progress || 0) * 100)}% along the route`;
}

function renderQuote(quote) {
  if (!quote) {
    quoteEl.hidden = true;
    return;
  }
  quoteEl.hidden = false;
  quoteEl.innerHTML = `
    <strong>${quote.price.totalKes} KES</strong> · ${quote.route.distanceKm} km · ETA ${quote.etaMinutes} min<br>
    ${quote.order.pickup} → ${quote.order.dropoff} · ${quote.order.size} parcel<br>
    ${quote.price.formula}<br>
    Map data: ${quote.geo.pickup}/${quote.geo.dropoff}/${quote.geo.route}
  `;
  drawRoute(quote.route, quote.pickup);
}

function renderBooking(result) {
  const order = result.order;
  if (!order) {
    bookingEl.hidden = true;
    return;
  }
  bookingEl.hidden = false;
  const box = result.receipt?.box;
  bookingEl.innerHTML = `
    <strong data-order-status>${order.id} · ${order.status} · ${order.riderName}</strong><br>
    Receipt: <a href="${order.receiptPath}" target="_blank" rel="noreferrer">open receipt</a>
    ${order.boxReceiptId ? ` · Box <a href="${order.boxReceiptUrl}" target="_blank" rel="noreferrer">${order.boxReceiptId}</a>` : " · saved on this Sprite"}
    ${box?.detail ? `<br>Box fallback: ${box.detail}` : ""}
    ${order.podPath ? `<br>Proof of delivery: <a href="${order.podPath}" target="_blank" rel="noreferrer">open</a>` : ""}
    ${order.boxPodId ? ` · Box POD ${order.boxPodId}` : ""}
  `;
  activeOrderId = order.id;
  moveRider(order);
  startPolling();
}

function startPolling() {
  clearInterval(pollTimer);
  if (!activeOrderId) return;
  pollTimer = setInterval(async () => {
    const response = await fetch(`/api/orders/${activeOrderId}`);
    if (!response.ok) return;
    const order = await response.json();
    moveRider(order);
    const statusLine = bookingEl.querySelector("[data-order-status]");
    if (statusLine) statusLine.textContent = `${order.id} · ${order.status} · ${order.riderName}`;
    if (order.status === "delivered") {
      renderBooking({ order });
      speak(`Delivered. Proof of delivery is ready for ${order.dropoff}.`);
      jingle();
      clearInterval(pollTimer);
      refreshStatus();
    }
  }, 1000);
}

async function sendTurn(text) {
  transcriptEl.hidden = false;
  transcriptEl.textContent = text;
  jingle();
  const response = await fetch("/api/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, text }),
  });
  const result = await response.json();
  await speak(result.speak);
  renderQuote(result.quote);
  if (result.order) renderBooking(result);
  refreshStatus();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = utterance.value.trim();
  if (!text) return;
  utterance.value = "";
  await sendTurn(text);
});

document.querySelectorAll("[data-sample]").forEach((button) => {
  button.addEventListener("click", () => sendTurn(button.dataset.sample));
});

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia) {
    speech.textContent = "This browser cannot record. Type the order instead.";
    return;
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (event) => {
    if (event.data.size) chunks.push(event.data);
  };
  recorder.onstop = async () => {
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
    const response = await fetch(`/api/audio?sessionId=${encodeURIComponent(sessionId)}`, {
      method: "POST",
      headers: { "Content-Type": blob.type },
      body: blob,
    });
    const result = await response.json();
    if (result.transcript) {
      transcriptEl.hidden = false;
      transcriptEl.textContent = result.transcript;
    }
    await speak(result.speak);
    renderQuote(result.quote);
    if (result.order) renderBooking(result);
    refreshStatus();
  };
  recorder.start();
  mic.setAttribute("aria-pressed", "true");
  micLabel.textContent = "Listening… release to send";
}

function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
  mic.setAttribute("aria-pressed", "false");
  micLabel.textContent = "Hold to talk";
}

mic.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  startRecording().catch(() => {
    speech.textContent = "Microphone permission was blocked. Type the order instead.";
  });
});
mic.addEventListener("pointerup", stopRecording);
mic.addEventListener("pointerleave", stopRecording);

function modeClass(mode) {
  if (mode === "live" || mode === "configured") return "mode-live";
  if (mode === "error") return "mode-error";
  return "mode-fallback";
}

async function refreshStatus() {
  const response = await fetch("/api/status");
  const data = await response.json();
  modePill.textContent = data.demoMode ? "Demo sleigh · no connector keys" : "Connectors on the Sprite";
  const rows = [
    ["Deepgram STT/TTS", data.deepgram],
    ["Box receipts", data.box],
    ["Pinecone memory", data.pinecone],
    ["LLM parser", data.llm],
  ];
  document.getElementById("connectors").innerHTML = rows
    .map(([label, info]) => {
      const mode = info.mode || "fallback";
      return `<li class="${modeClass(mode)}"><strong>${label}</strong><br>${mode}${info.fallback ? ` · ${info.fallback}` : ""}${info.detail ? `<br>${info.detail}` : ""}</li>`;
    })
    .join("");
  document.getElementById("orders").innerHTML = (data.orders || [])
    .map(
      (order) =>
        `<li><strong>${order.id}</strong> · ${order.status}<br>${order.pickup} → ${order.dropoff}<br>${order.riderName || ""} · ${order.priceKes} KES</li>`
    )
    .join("") || "<li>No parcels yet.</li>";
  document.getElementById("riders").innerHTML = (data.riders || [])
    .map((rider) => `<li><strong>${rider.name}</strong><br>${rider.area} · ${rider.phone}</li>`)
    .join("");
  const live = (data.orders || []).find((order) => order.id === activeOrderId) || data.orders?.[0];
  if (live?.route && live.status !== "delivered") {
    activeOrderId = live.id;
    moveRider(live);
  }
}

function startSnow() {
  const canvas = document.getElementById("snow");
  const ctx = canvas.getContext("2d");
  const flakes = Array.from({ length: 80 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1 + Math.random() * 3,
    s: 0.4 + Math.random() * 1.2,
  }));
  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener("resize", resize);
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    for (const flake of flakes) {
      flake.y += flake.s / canvas.height;
      flake.x += Math.sin(flake.y * 20) * 0.0008;
      if (flake.y > 1) flake.y = -0.02;
      ctx.beginPath();
      ctx.arc(flake.x * canvas.width, flake.y * canvas.height, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(tick);
  }
  tick();
}

startSnow();
refreshStatus();
setInterval(refreshStatus, 4000);
