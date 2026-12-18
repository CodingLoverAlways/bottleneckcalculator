"use strict";

/* Bottleneck Calculator prototype.
   Honesty rule: this catalogue holds specifications only. No licensed or
   measured gaming-performance data is loaded yet, so computeModel() returns
   a pending verdict instead of an invented bottleneck percentage or FPS.
   Every surface (calculator, compare, best match, share link) derives from
   that one function; see PERFORMANCE-MODEL-SPEC-2026-12-18.md. */

var CHIP_VARIANT = /\b(AD10[0-9]|GA10[0-9]|TU1[0-9]{2}|GP10[0-9]|GK10[0-9]|GM20[0-9])\b/;

/* Allowlisted setting values. Anything outside these (hand-edited URL,
   stale history entry, future option) falls back to the default instead of
   flowing into state, the DOM or arithmetic. */
var VALID = {
  resolution: ["720p", "1080p", "1440p", "4k", "8k"],
  ramGb: [8, 16, 32, 64, 128],
  psuWatts: [450, 550, 650, 750, 850, 1000, 1200],
  refreshHz: [60, 75, 120, 144, 165, 240, 360],
  storage: ["nvme", "sata-ssd", "hdd", "multi"],
  fans: [0, 2, 3, 4, 6],
  ramChannels: [1, 2, 4],
  targetFps: [60, 120, 144, 240]
};
var DEFAULTS = {
  resolution: "1080p", ramGb: 16, psuWatts: 650, refreshHz: 144,
  storage: "nvme", fans: 3, ramChannels: 2, targetFps: 144,
  xmp: false, rebar: false, rt: false, fg: false
};
var STORAGE_WATTS = { "nvme": 8, "sata-ssd": 5, "hdd": 10, "multi": 20 };

function normalizeText(value) {
  return String(value == null ? "" : value)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function escHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function pickValid(list, value, fallback) {
  return list.indexOf(value) !== -1 ? value : fallback;
}

/* Validate raw URL/history settings. Accepts a plain object of strings
   (URLSearchParams entries) and returns clean typed settings. */
function validateSettings(raw) {
  raw = raw || {};
  function num(key) {
    var n = Number(raw[key]);
    return isFinite(n) ? n : NaN;
  }
  function bool(key) { return raw[key] === "1" || raw[key] === true; }
  return {
    resolution: pickValid(VALID.resolution, raw.res, DEFAULTS.resolution),
    ramGb: pickValid(VALID.ramGb, num("ram"), DEFAULTS.ramGb),
    psuWatts: pickValid(VALID.psuWatts, num("psu"), DEFAULTS.psuWatts),
    refreshHz: pickValid(VALID.refreshHz, num("refresh"), DEFAULTS.refreshHz),
    storage: pickValid(VALID.storage, raw.storage, DEFAULTS.storage),
    fans: pickValid(VALID.fans, num("fans"), DEFAULTS.fans),
    ramChannels: pickValid(VALID.ramChannels, num("channels"), DEFAULTS.ramChannels),
    targetFps: pickValid(VALID.targetFps, num("target"), DEFAULTS.targetFps),
    xmp: bool("xmp"), rebar: bool("rebar"), rt: bool("rt"), fg: bool("fg")
  };
}

/* History comes from localStorage: untrusted shape, possibly hand-edited or
   written by an older build. Keep only well-formed entries. */
function sanitizeHistory(raw) {
  var list;
  try { list = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return []; }
  if (!Array.isArray(list)) return [];
  var slugOk = /^[a-z0-9][a-z0-9-]*$/;
  return list.filter(function (h) {
    return h && typeof h === "object" &&
      typeof h.cpu === "string" && slugOk.test(h.cpu) &&
      typeof h.gpu === "string" && slugOk.test(h.gpu) &&
      typeof h.cpuName === "string" && h.cpuName.length <= 120 &&
      typeof h.gpuName === "string" && h.gpuName.length <= 120;
  }).map(function (h) {
    return {
      cpu: h.cpu, gpu: h.gpu, cpuName: h.cpuName, gpuName: h.gpuName,
      res: pickValid(VALID.resolution, h.res, DEFAULTS.resolution)
    };
  }).slice(0, 8);
}

function indexPart(part) {
  if (!part._hay) {
    part._name = normalizeText(part.name);
    part._slug = normalizeText(part.slug);
    part._hay = part._name + " " + part._slug + " " + normalizeText(part.brand);
  }
  return part;
}

function searchParts(parts, query, brand, limit) {
  var q = normalizeText(query);
  var tokens = q ? q.split(" ") : [];
  var max = limit || 60;
  var scored = [];
  for (var i = 0; i < parts.length; i++) {
    var part = indexPart(parts[i]);
    if (brand && brand !== "all" && part.brand !== brand) continue;
    var ok = true;
    for (var t = 0; t < tokens.length; t++) {
      if (part._hay.indexOf(tokens[t]) === -1) { ok = false; break; }
    }
    if (!ok) continue;
    var score = 0;
    if (!q) score += 1;
    if (part._name === q || part._slug === q) score += 1000;
    if (q && part._name.indexOf(q) === 0) score += 220;
    if (q && (" " + part._name + " ").indexOf(" " + q + " ") !== -1) score += 320;
    if (q && part._name.indexOf(q) !== -1) score += 160;
    score += Math.max(0, 60 - part._name.length);
    if (part.segment === "desktop") score += 18;
    if (part.verified) score += 8;
    if (part.release_year) score += Math.min(24, Math.max(0, part.release_year - 2012));
    if (CHIP_VARIANT.test(part.name)) score -= 180;
    if (/\bAPU\b/.test(part.name)) score -= 60;
    scored.push({ part: part, score: score });
  }
  scored.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return a.part.name < b.part.name ? -1 : (a.part.name > b.part.name ? 1 : 0);
  });
  return scored.slice(0, max).map(function (row) { return row.part; });
}

function restOfSystemWatts(settings) {
  var base = 60; /* motherboard, RAM, USB, misc */
  var storage = STORAGE_WATTS[settings && settings.storage] || STORAGE_WATTS.nvme;
  var fans = (settings && VALID.fans.indexOf(settings.fans) !== -1 ? settings.fans : DEFAULTS.fans) * 3;
  return base + storage + fans;
}

function estimatePsu(cpu, gpu, psuWatts, settings) {
  function tdp(part) {
    var v = part && typeof part.tdp_w === "number" && isFinite(part.tdp_w) && part.tdp_w > 0
      ? part.tdp_w : null;
    return v;
  }
  var cpuTdp = tdp(cpu), gpuTdp = tdp(gpu);
  var restWatts = restOfSystemWatts(settings);
  var psu = VALID.psuWatts.indexOf(psuWatts) !== -1 ? psuWatts : null;
  if (cpuTdp === null || gpuTdp === null) {
    return { known: false, cpuTdp: cpuTdp, gpuTdp: gpuTdp, restWatts: restWatts,
             estimatedWatts: null, recommendedWatts: null, headroomPct: null, tight: false };
  }
  var estimated = Math.round(cpuTdp + gpuTdp + restWatts);
  var recommended = Math.ceil((estimated * 1.4) / 50) * 50;
  var headroom = psu ? Math.round(((psu - estimated) / psu) * 100) : null;
  return {
    known: true, cpuTdp: cpuTdp, gpuTdp: gpuTdp, restWatts: restWatts,
    estimatedWatts: estimated, recommendedWatts: recommended,
    headroomPct: headroom, tight: headroom !== null && headroom < 20
  };
}

/* Single plug-in point for the real model. When licensed UL data or a
   measured validation set lands, implement the two-ceiling model here and
   return { status: "ready", verdict, bottleneckPct, fpsByResolution, ... }.
   Until then it must stay pending: no invented numbers. */
function computeModel(state) {
  return {
    status: "pending",
    verdict: null,
    bottleneckPct: null,
    fpsByResolution: null,
    reason: "Performance model pending licensed or measured data.",
    unlock: "UL Benchmarks licensed game-FPS data, or a first-party measured validation set with published error rates.",
    inputs: {
      cpu: state && state.cpu ? state.cpu.slug : null,
      gpu: state && state.gpu ? state.gpu.slug : null,
      resolution: state ? state.resolution : null,
      ramGb: state ? state.ramGb : null,
      refreshHz: state ? state.refreshHz : null
    }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    normalizeText: normalizeText, escHtml: escHtml, searchParts: searchParts,
    estimatePsu: estimatePsu, computeModel: computeModel,
    validateSettings: validateSettings, sanitizeHistory: sanitizeHistory,
    restOfSystemWatts: restOfSystemWatts, VALID: VALID, DEFAULTS: DEFAULTS
  };
}

if (typeof document !== "undefined") {
  (function init() {
    var state = {
      cpu: null, gpu: null, cpu2: null, gpu2: null,
      resolution: DEFAULTS.resolution, ramGb: DEFAULTS.ramGb,
      psuWatts: DEFAULTS.psuWatts, refreshHz: DEFAULTS.refreshHz,
      storage: DEFAULTS.storage, fans: DEFAULTS.fans,
      ramChannels: DEFAULTS.ramChannels, targetFps: DEFAULTS.targetFps,
      xmp: false, rebar: false, rt: false, fg: false,
      brands: { cpu: "all", gpu: "all" }
    };
    var catalogue = { cpus: [], gpus: [], meta: null, counts: null };
    var apiMeta = null;
    var loaded = false;
    var els = {};
    ["calc-form", "cpu-input", "gpu-input", "cpu-list", "gpu-list", "cpu-clear", "gpu-clear",
     "cpu2-input", "gpu2-input", "cpu2-list", "gpu2-list", "cpu2-clear", "gpu2-clear",
     "resolution", "ram", "psu", "refresh", "storage", "fans", "ram-channels", "target-fps",
     "opt-xmp", "opt-rebar", "opt-rt", "opt-fg",
     "pairing-line", "result-status", "load-error", "retry-load", "cpu-spec", "gpu-spec",
     "psu-card", "notes-card", "provenance", "eyebrow", "copy-link", "copy-status",
     "history-wrap", "history-list", "history-clear", "compare-wrap", "theme-toggle"]
      .forEach(function (id) { els[id] = document.getElementById(id); });

    var esc = escHtml;
    function fmt(value, suffix) {
      return value === null || value === undefined || value === "" ? "Not recorded" : esc(value) + (suffix || "");
    }
    function segmentBadge(part) {
      var seg = ["desktop", "laptop", "hedt", "integrated"].indexOf(part.segment) !== -1 ? part.segment : "desktop";
      return '<span class="seg seg-' + seg + '">' + esc(part.segment) + "</span>";
    }
    function storageGet(key) {
      try { return window.localStorage.getItem(key); } catch (e) { return null; }
    }
    function storageSet(key, value) {
      try { window.localStorage.setItem(key, value); } catch (e) { /* private mode / quota */ }
    }

    /* ---------- theme ---------- */
    function syncThemeButton() {
      var dark = document.documentElement.getAttribute("data-theme") === "dark";
      els["theme-toggle"].setAttribute("aria-pressed", String(dark));
      els["theme-toggle"].textContent = dark ? "Light" : "Dark";
    }
    els["theme-toggle"].addEventListener("click", function () {
      var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      storageSet("bc-theme", next);
      syncThemeButton();
    });
    syncThemeButton();

    /* ---------- tabs ---------- */
    var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
    function selectTab(tab, focus) {
      tabs.forEach(function (t) {
        var active = t === tab;
        t.setAttribute("aria-selected", String(active));
        t.tabIndex = active ? 0 : -1;
        document.getElementById(t.getAttribute("aria-controls")).hidden = !active;
      });
      if (focus) tab.focus();
      if (tab.id === "tab-compare") renderCompare();
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () { selectTab(tab, false); });
      tab.addEventListener("keydown", function (event) {
        var next = null;
        if (event.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
        if (event.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
        if (event.key === "Home") next = tabs[0];
        if (event.key === "End") next = tabs[tabs.length - 1];
        if (next) { event.preventDefault(); selectTab(next, true); }
      });
    });

    /* ---------- rendering ---------- */
    function specCard(title, part, rows) {
      if (!part) return "<h3>" + esc(title) + "</h3><p class=\"sub\">No part selected yet. Search above to choose one.</p>";
      var dl = rows.map(function (row) {
        return "<div><dt>" + esc(row[0]) + "</dt><dd>" + row[1] + "</dd></div>";
      }).join("");
      return "<h3>" + esc(part.name) + "</h3><p class=\"sub\">" + esc(part.brand) + " &middot; " + segmentBadge(part) +
        (part.verified ? " &middot; verified record" : " &middot; unverified record") + "</p><dl>" + dl + "</dl>";
    }

    function notes() {
      var out = [];
      if (state.cpu && state.cpu.segment === "laptop") out.push("Laptop processor: real performance depends on the laptop power limit, which this catalogue does not record. Any future verdict for this part will be labelled low confidence until that is known.");
      if (state.gpu && state.gpu.segment === "laptop") out.push("Laptop graphics card: the same chip ships at very different power limits. Treat the TDP here as the catalogue figure, not your laptop's limit.");
      if (state.gpu && state.gpu.segment === "integrated") out.push("Integrated graphics share system memory, so RAM speed and dual-channel mode matter more than with a discrete card.");
      if (state.ramChannels === 1) out.push("Single-channel memory can hold back both processor and integrated graphics. Dual channel is the usual free fix if a slot is free.");
      if (state.ramGb <= 8) out.push("8 GB of RAM is tight for modern games; stutter from memory pressure is separate from a CPU/GPU bottleneck.");
      if (state.resolution === "4k" || state.resolution === "8k") out.push("At " + state.resolution.toUpperCase() + " the graphics card does most of the work and VRAM capacity matters; the processor ceiling rarely decides the result.");
      if (state.resolution === "720p" || state.resolution === "1080p") out.push("At " + state.resolution + " with a high refresh target, the processor ceiling is usually the one that decides frame rate first.");
      if (state.targetFps > state.refreshHz) out.push("Your target frame rate is above your monitor refresh rate, so extra frames beyond " + state.refreshHz + " Hz will not be displayed as distinct frames.");
      if (state.rt) out.push("Ray tracing recorded. It loads the graphics card heavily, but no numeric effect is applied until measured data exists.");
      if (state.fg) out.push("Frame generation recorded. Generated frames raise displayed frame rate without lowering input latency the same way; it is never folded into a bottleneck percentage here.");
      if (state.xmp) out.push("XMP/EXPO recorded as enabled. If it is actually off in BIOS, memory runs below its rated speed.");
      if (state.rebar) out.push("Resizable BAR recorded as enabled.");
      return out;
    }

    function render() {
      var model = computeModel(state);
      els["pairing-line"].textContent = state.cpu && state.gpu
        ? state.cpu.name + " + " + state.gpu.name + " at " + state.resolution + ", " + state.ramGb + " GB RAM, " + state.refreshHz + " Hz"
        : "Choose a processor and a graphics card to see the pairing.";
      els["result-status"].textContent = state.cpu && state.gpu
        ? "Pairing updated: " + state.cpu.name + " with " + state.gpu.name + ". Performance model pending."
        : "";
      els["cpu-spec"].innerHTML = specCard("Processor", state.cpu, state.cpu ? [
        ["Segment", segmentBadge(state.cpu)],
        ["Release year", fmt(state.cpu.release_year)],
        ["Cores / threads", fmt(state.cpu.cores) + " / " + fmt(state.cpu.threads)],
        ["TDP", fmt(state.cpu.tdp_w, " W")]
      ] : []);
      els["gpu-spec"].innerHTML = specCard("Graphics card", state.gpu, state.gpu ? [
        ["Segment", segmentBadge(state.gpu)],
        ["Release year", fmt(state.gpu.release_year)],
        ["VRAM", fmt(state.gpu.memory_gb, " GB")],
        ["TDP", fmt(state.gpu.tdp_w, " W")]
      ] : []);
      var psu = estimatePsu(state.cpu, state.gpu, state.psuWatts, state);
      if (!psu.known) {
        els["psu-card"].innerHTML = "<h3>Power supply, rough estimate</h3><p>TDP is not recorded for one of the selected parts, so no power estimate is shown rather than guessing.</p>";
      } else {
        var pct = Math.min(100, Math.round((psu.estimatedWatts / state.psuWatts) * 100));
        els["psu-card"].innerHTML =
          "<h3>Power supply, rough TDP-based estimate</h3><dl>" +
          "<div><dt>CPU TDP</dt><dd>" + esc(psu.cpuTdp) + " W</dd></div>" +
          "<div><dt>GPU TDP</dt><dd>" + esc(psu.gpuTdp) + " W</dd></div>" +
          "<div><dt>Rest of system allowance</dt><dd>" + esc(psu.restWatts) + " W</dd></div>" +
          "<div><dt>Estimated draw</dt><dd>about " + esc(psu.estimatedWatts) + " W</dd></div>" +
          "<div><dt>Your power supply</dt><dd>" + esc(state.psuWatts) + " W</dd></div>" +
          "<div><dt>Headroom</dt><dd>about " + esc(psu.headroomPct) + "%</dd></div>" +
          "<div><dt>Suggested size</dt><dd>" + esc(psu.recommendedWatts) + " W or above</dd></div>" +
          "</dl>" +
          '<div class="psu-bar" role="img" aria-label="Estimated draw is about ' + pct + ' percent of your power supply rating"><div class="psu-fill' + (psu.tight ? " is-tight" : "") + '" style="width:' + pct + '%"></div></div>' +
          "<p class=\"hint\">" + (psu.tight
            ? "Headroom looks tight on this rough estimate. Check the exact board power and transient behaviour before buying."
            : "This is a sizing aid from TDP figures, not a measurement and not a safety verdict.") + "</p>";
      }
      var list = notes();
      els["notes-card"].innerHTML = list.length
        ? "<h3>Pairing notes</h3><ul>" + list.map(function (n) { return "<li>" + esc(n) + "</li>"; }).join("") + "</ul>"
        : "";
      var meta = apiMeta || catalogue.meta;
      var counts = (apiMeta && apiMeta.counts) || catalogue.counts;
      if (meta && counts) {
        var version = (meta.attribution && meta.attribution.data_version) || meta.data_version || "";
        els.provenance.textContent = "Data: TechAPI " + version +
          " (CC BY-SA 4.0), " + Number(counts.total).toLocaleString("en-US") +
          " core parts. Model status: " + model.status + ". " + model.reason;
        els.eyebrow.textContent = Number(counts.total).toLocaleString("en-US") +
          " parts on record · updated from TechAPI " + version;
      }
      renderCompare();
    }

    function compareRow(label, a, b, delta) {
      return "<tr><th scope=\"row\">" + esc(label) + "</th><td>" + a + "</td><td>" + b + "</td><td>" + delta + "</td></tr>";
    }
    function deltaText(a, b, unit) {
      if (typeof a !== "number" || typeof b !== "number") return "Not recorded";
      var d = Math.round((b - a) * 10) / 10;
      return (d > 0 ? "+" : "") + d + unit;
    }
    function renderCompare() {
      if (!els["compare-wrap"]) return;
      var aCpu = state.cpu, aGpu = state.gpu, bCpu = state.cpu2, bGpu = state.gpu2;
      if (!aCpu || !aGpu || !bCpu || !bGpu) {
        els["compare-wrap"].innerHTML = "<p class=\"hint\">Select both builds to compare specifications and rough power.</p>";
        return;
      }
      var psuA = estimatePsu(aCpu, aGpu, state.psuWatts, state);
      var psuB = estimatePsu(bCpu, bGpu, state.psuWatts, state);
      els["compare-wrap"].innerHTML =
        "<table class=\"compare-table\"><caption>Specification and rough power comparison. No performance winner is declared while the model is pending.</caption>" +
        "<thead><tr><th scope=\"col\">Item</th><th scope=\"col\">Build A</th><th scope=\"col\">Build B</th><th scope=\"col\">B minus A</th></tr></thead><tbody>" +
        compareRow("Processor", esc(aCpu.name), esc(bCpu.name), "—") +
        compareRow("CPU cores / threads", fmt(aCpu.cores) + " / " + fmt(aCpu.threads), fmt(bCpu.cores) + " / " + fmt(bCpu.threads), deltaText(aCpu.cores, bCpu.cores, " cores")) +
        compareRow("CPU TDP", fmt(aCpu.tdp_w, " W"), fmt(bCpu.tdp_w, " W"), deltaText(aCpu.tdp_w, bCpu.tdp_w, " W")) +
        compareRow("Graphics card", esc(aGpu.name), esc(bGpu.name), "—") +
        compareRow("VRAM", fmt(aGpu.memory_gb, " GB"), fmt(bGpu.memory_gb, " GB"), deltaText(aGpu.memory_gb, bGpu.memory_gb, " GB")) +
        compareRow("GPU TDP", fmt(aGpu.tdp_w, " W"), fmt(bGpu.tdp_w, " W"), deltaText(aGpu.tdp_w, bGpu.tdp_w, " W")) +
        compareRow("Estimated draw (rough)", psuA.known ? "about " + psuA.estimatedWatts + " W" : "Not recorded",
                   psuB.known ? "about " + psuB.estimatedWatts + " W" : "Not recorded",
                   deltaText(psuA.estimatedWatts, psuB.estimatedWatts, " W")) +
        compareRow("Suggested PSU size", psuA.known ? psuA.recommendedWatts + " W+" : "Not recorded",
                   psuB.known ? psuB.recommendedWatts + " W+" : "Not recorded",
                   deltaText(psuA.recommendedWatts, psuB.recommendedWatts, " W")) +
        compareRow("Performance verdict", "Model pending", "Model pending", "—") +
        "</tbody></table>";
    }

    /* ---------- URL state: preserve unknown params and hash ---------- */
    var urlReady = false;
    function updateUrl() {
      if (!urlReady) return;
      var params = new URLSearchParams(window.location.search);
      function setOrDelete(key, value) {
        if (value === null || value === undefined || value === "" || value === false) params.delete(key);
        else params.set(key, String(value));
      }
      setOrDelete("cpu", state.cpu && state.cpu.slug);
      setOrDelete("gpu", state.gpu && state.gpu.slug);
      setOrDelete("cpu2", state.cpu2 && state.cpu2.slug);
      setOrDelete("gpu2", state.gpu2 && state.gpu2.slug);
      setOrDelete("res", state.resolution);
      setOrDelete("ram", state.ramGb);
      setOrDelete("psu", state.psuWatts);
      setOrDelete("refresh", state.refreshHz);
      setOrDelete("storage", state.storage !== DEFAULTS.storage ? state.storage : null);
      setOrDelete("fans", state.fans !== DEFAULTS.fans ? state.fans : null);
      setOrDelete("channels", state.ramChannels !== DEFAULTS.ramChannels ? state.ramChannels : null);
      setOrDelete("target", state.targetFps !== DEFAULTS.targetFps ? state.targetFps : null);
      setOrDelete("xmp", state.xmp ? "1" : null);
      setOrDelete("rebar", state.rebar ? "1" : null);
      setOrDelete("rt", state.rt ? "1" : null);
      setOrDelete("fg", state.fg ? "1" : null);
      var next = window.location.pathname + "?" + params.toString() + window.location.hash;
      if (window.location.pathname + window.location.search + window.location.hash !== next) {
        try { window.history.replaceState(null, "", next); } catch (e) { /* file:// etc. */ }
      }
    }
    function changed(record) {
      render();
      updateUrl();
      if (record) saveHistory();
    }

    /* ---------- history ---------- */
    function readHistory() { return sanitizeHistory(storageGet("bc-history") || "[]"); }
    function saveHistory() {
      if (!state.cpu || !state.gpu) return;
      var entry = { cpu: state.cpu.slug, gpu: state.gpu.slug,
                    cpuName: state.cpu.name, gpuName: state.gpu.name, res: state.resolution };
      var list = readHistory().filter(function (h) {
        return !(h.cpu === entry.cpu && h.gpu === entry.gpu && h.res === entry.res);
      });
      list.unshift(entry);
      storageSet("bc-history", JSON.stringify(list.slice(0, 8)));
      renderHistory();
    }
    function renderHistory() {
      var list = readHistory();
      els["history-wrap"].hidden = list.length === 0;
      els["history-list"].innerHTML = "";
      list.forEach(function (h) {
        var li = document.createElement("li");
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = h.cpuName + " + " + h.gpuName + " at " + h.res;
        btn.addEventListener("click", function () {
          var cpu = catalogue.cpus.find(function (p) { return p.slug === h.cpu; });
          var gpu = catalogue.gpus.find(function (p) { return p.slug === h.gpu; });
          if (cpu) { state.cpu = cpu; els["cpu-input"].value = cpu.name; }
          if (gpu) { state.gpu = gpu; els["gpu-input"].value = gpu.name; }
          state.resolution = h.res;
          els.resolution.value = h.res;
          changed(false);
        });
        li.appendChild(btn);
        els["history-list"].appendChild(li);
      });
    }
    els["history-clear"].addEventListener("click", function () {
      try { window.localStorage.removeItem("bc-history"); } catch (e) { /* ignore */ }
      renderHistory();
    });

    /* ---------- comboboxes (generic: cpu, gpu, cpu2, gpu2) ---------- */
    var KINDS = {
      cpu: { parts: function () { return catalogue.cpus; }, brand: true },
      gpu: { parts: function () { return catalogue.gpus; }, brand: true },
      cpu2: { parts: function () { return catalogue.cpus; }, brand: false, base: "cpu" },
      gpu2: { parts: function () { return catalogue.gpus; }, brand: false, base: "gpu" }
    };
    function closeList(kind) {
      els[kind + "-list"].hidden = true;
      els[kind + "-input"].setAttribute("aria-expanded", "false");
      els[kind + "-input"].removeAttribute("aria-activedescendant");
    }
    function highlight(kind, index) {
      var list = els[kind + "-list"];
      var items = list.querySelectorAll("li[role='option']");
      var clamped = items.length ? Math.max(0, Math.min(items.length - 1, index)) : -1;
      list.dataset.highlight = String(clamped);
      items.forEach(function (li, i) {
        li.classList.toggle("is-highlighted", i === clamped);
        li.setAttribute("aria-selected", String(i === clamped));
      });
      if (clamped >= 0 && items[clamped]) {
        els[kind + "-input"].setAttribute("aria-activedescendant", items[clamped].id);
        items[clamped].scrollIntoView({ block: "nearest" });
      } else {
        els[kind + "-input"].removeAttribute("aria-activedescendant");
      }
    }
    function openList(kind) {
      if (!loaded) return;
      var input = els[kind + "-input"];
      var query = state[kind] && input.value === state[kind].name ? "" : input.value;
      var brand = KINDS[kind].brand ? state.brands[kind] : "all";
      var results = searchParts(KINDS[kind].parts(), query, brand, 60);
      var list = els[kind + "-list"];
      list.innerHTML = "";
      list._results = results;
      if (!results.length) {
        var empty = document.createElement("li");
        empty.className = "opt-empty";
        empty.setAttribute("role", "presentation");
        empty.textContent = "No match. Try fewer words, for example 5600 or 4070.";
        list.appendChild(empty);
      }
      results.forEach(function (part, index) {
        var li = document.createElement("li");
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.id = kind + "-option-" + index;
        var isCpu = kind.indexOf("cpu") === 0;
        var meta = part.segment + (part.release_year ? " · " + part.release_year : "") +
          (isCpu && part.cores ? " · " + part.cores + " cores" : "") +
          (!isCpu && part.memory_gb ? " · " + part.memory_gb + " GB" : "");
        li.innerHTML = '<span class="opt-name">' + esc(part.name) + '</span><span class="opt-meta">' +
          segmentBadge(part) + " " + esc(meta) + "</span>";
        li.addEventListener("mousedown", function (event) {
          event.preventDefault();
          selectPart(kind, part, true);
        });
        li.addEventListener("mousemove", function () { highlight(kind, index); });
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      list.dataset.highlight = "-1";
      input.removeAttribute("aria-activedescendant");
    }
    function selectPart(kind, part, record) {
      state[kind] = part;
      els[kind + "-input"].value = part ? part.name : "";
      closeList(kind);
      changed(record && (kind === "cpu" || kind === "gpu"));
    }
    function wireCombobox(kind) {
      var input = els[kind + "-input"];
      var list = els[kind + "-list"];
      var raf = 0;
      input.addEventListener("focus", function () { openList(kind); });
      input.addEventListener("input", function () {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(function () { openList(kind); });
      });
      input.addEventListener("blur", function () {
        window.setTimeout(function () { closeList(kind); }, 120);
        if (state[kind]) input.value = state[kind].name;
      });
      input.addEventListener("keydown", function (event) {
        var items = list.querySelectorAll("li[role='option']");
        var current = parseInt(list.dataset.highlight || "-1", 10);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (list.hidden) { openList(kind); return; }
          if (!items.length) return;
          var next = event.key === "ArrowDown"
            ? (current < 0 ? 0 : Math.min(items.length - 1, current + 1))
            : (current < 0 ? items.length - 1 : Math.max(0, current - 1));
          highlight(kind, next);
        } else if (event.key === "Home" && !list.hidden && items.length) {
          event.preventDefault(); highlight(kind, 0);
        } else if (event.key === "End" && !list.hidden && items.length) {
          event.preventDefault(); highlight(kind, items.length - 1);
        } else if (event.key === "PageDown" && !list.hidden && items.length) {
          event.preventDefault(); highlight(kind, (current < 0 ? 0 : current) + 10);
        } else if (event.key === "PageUp" && !list.hidden && items.length) {
          event.preventDefault(); highlight(kind, (current < 0 ? 0 : current) - 10);
        } else if (event.key === "Enter") {
          event.preventDefault();
          if (list.hidden || !list._results || !list._results.length) return;
          var part = list._results[current >= 0 ? current : 0];
          if (part) selectPart(kind, part, true);
        } else if (event.key === "Escape") {
          closeList(kind);
          if (state[kind]) input.value = state[kind].name;
        } else if (event.key === "Tab") {
          closeList(kind);
          if (state[kind]) input.value = state[kind].name;
        }
      });
      els[kind + "-clear"].addEventListener("click", function () {
        selectPart(kind, null, false);
        input.focus();
        openList(kind);
      });
    }
    ["cpu", "gpu", "cpu2", "gpu2"].forEach(wireCombobox);

    document.querySelectorAll("[data-brand-for]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        var kind = chip.getAttribute("data-brand-for");
        state.brands[kind] = chip.getAttribute("data-brand");
        document.querySelectorAll('[data-brand-for="' + kind + '"]').forEach(function (c) {
          var active = c === chip;
          c.classList.toggle("is-active", active);
          c.setAttribute("aria-pressed", String(active));
        });
        els[kind + "-input"].focus();
        openList(kind);
      });
    });

    /* ---------- settings bindings ---------- */
    [["resolution", "resolution", String], ["ram", "ramGb", Number], ["psu", "psuWatts", Number],
     ["refresh", "refreshHz", Number], ["storage", "storage", String], ["fans", "fans", Number],
     ["ram-channels", "ramChannels", Number], ["target-fps", "targetFps", Number]]
      .forEach(function (binding) {
        els[binding[0]].addEventListener("change", function () {
          var raw = {};
          raw[{ resolution: "res", ramGb: "ram", psuWatts: "psu", refreshHz: "refresh",
                storage: "storage", fans: "fans", ramChannels: "channels", targetFps: "target" }[binding[1]]] =
            els[binding[0]].value;
          var clean = validateSettings(Object.assign({
            res: state.resolution, ram: state.ramGb, psu: state.psuWatts, refresh: state.refreshHz,
            storage: state.storage, fans: state.fans, channels: state.ramChannels, target: state.targetFps
          }, raw));
          state[binding[1]] = clean[binding[1]];
          changed(true);
        });
      });
    [["opt-xmp", "xmp"], ["opt-rebar", "rebar"], ["opt-rt", "rt"], ["opt-fg", "fg"]]
      .forEach(function (binding) {
        els[binding[0]].addEventListener("change", function () {
          state[binding[1]] = els[binding[0]].checked;
          changed(false);
        });
      });

    /* ---------- copy link ---------- */
    var copyTimer = 0;
    els["copy-link"].addEventListener("click", function () {
      updateUrl();
      var url = window.location.href;
      function done(message) {
        els["copy-status"].textContent = message;
        window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(function () { els["copy-status"].textContent = ""; }, 4000);
      }
      function fallback() {
        var temp = document.createElement("textarea");
        temp.value = url;
        temp.setAttribute("readonly", "");
        temp.style.position = "fixed";
        temp.style.opacity = "0";
        document.body.appendChild(temp);
        temp.select();
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        document.body.removeChild(temp);
        done(ok ? "Link copied." : "Copy failed. The link is in the address bar.");
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { done("Link copied."); }, fallback);
      } else fallback();
    });

    els["calc-form"].addEventListener("submit", function (event) { event.preventDefault(); });

    /* ---------- catalogue load with timeout, validation, retry ---------- */
    function fetchJson(url, timeoutMs) {
      var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = controller ? window.setTimeout(function () { controller.abort(); }, timeoutMs) : 0;
      return fetch(url, controller ? { signal: controller.signal } : undefined)
        .then(function (res) {
          if (timer) window.clearTimeout(timer);
          if (!res.ok) throw new Error(url + " failed: HTTP " + res.status);
          return res.json();
        }, function (err) {
          if (timer) window.clearTimeout(timer);
          throw err;
        });
    }
    function validCatalogue(data) {
      return data && Array.isArray(data.cpus) && Array.isArray(data.gpus) &&
        data.cpus.length > 0 && data.gpus.length > 0 &&
        data.cpus.every(function (p) { return p && typeof p.slug === "string" && typeof p.name === "string"; }) &&
        data.gpus.every(function (p) { return p && typeof p.slug === "string" && typeof p.name === "string"; });
    }
    function applySettingsToForm() {
      els.resolution.value = state.resolution;
      els.ram.value = String(state.ramGb);
      els.psu.value = String(state.psuWatts);
      els.refresh.value = String(state.refreshHz);
      els.storage.value = state.storage;
      els.fans.value = String(state.fans);
      els["ram-channels"].value = String(state.ramChannels);
      els["target-fps"].value = String(state.targetFps);
      els["opt-xmp"].checked = state.xmp;
      els["opt-rebar"].checked = state.rebar;
      els["opt-rt"].checked = state.rt;
      els["opt-fg"].checked = state.fg;
    }
    function loadCatalogue() {
      els["load-error"].hidden = true;
      els["retry-load"].hidden = true;
      els["pairing-line"].textContent = "Loading parts catalogue...";
      var partsPromise = fetchJson("data/parts.search.json", 15000);
      var metaPromise = fetchJson("api/v1/meta.json", 8000).catch(function () { return null; });
      return Promise.all([partsPromise, metaPromise]).then(function (both) {
        var data = both[0];
        apiMeta = both[1] && both[1].counts ? both[1] : null;
        if (!validCatalogue(data)) throw new Error("Catalogue data failed validation.");
        catalogue = data;
        catalogue.cpus.forEach(indexPart);
        catalogue.gpus.forEach(indexPart);
        var params = new URLSearchParams(window.location.search);
        var raw = {};
        params.forEach(function (v, k) { raw[k] = v; });
        var clean = validateSettings(raw);
        Object.keys(clean).forEach(function (k) { state[k] = clean[k]; });
        function pick(list, slug, fallbackSlug) {
          return list.find(function (p) { return p.slug === slug; }) ||
                 list.find(function (p) { return p.slug === fallbackSlug; }) || null;
        }
        state.cpu = pick(data.cpus, params.get("cpu"), "ryzen-5-5600");
        state.gpu = pick(data.gpus, params.get("gpu"), "geforce-rtx-4070");
        state.cpu2 = pick(data.cpus, params.get("cpu2"), "core-i7-12700k");
        state.gpu2 = pick(data.gpus, params.get("gpu2"), "radeon-rx-7800-xt");
        ["cpu", "gpu", "cpu2", "gpu2"].forEach(function (kind) {
          els[kind + "-input"].value = state[kind] ? state[kind].name : "";
          els[kind + "-input"].disabled = false;
        });
        applySettingsToForm();
        loaded = true;
        urlReady = true;
        render();
        renderHistory();
      }).catch(function (err) {
        loaded = false;
        els["pairing-line"].textContent = "The parts catalogue could not be loaded.";
        els["load-error"].hidden = false;
        els["load-error"].textContent = "Serve this folder over HTTP rather than opening the file directly, check the connection, then retry. (" +
          String(err && err.message ? err.message : err) + ")";
        els["retry-load"].hidden = false;
        els.provenance.textContent = "";
      });
    }
    els["retry-load"].addEventListener("click", loadCatalogue);
    renderCompare();
    loadCatalogue();
  })();
}
