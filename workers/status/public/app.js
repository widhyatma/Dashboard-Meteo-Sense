(() => {
  const STATUS_TEXT = {
    operational: "Operasional",
    degraded: "Degradasi",
    down: "Gangguan",
    unknown: "Belum Dikonfigurasi",
  };

  const OVERALL_TEXT = {
    operational: "Seluruh Layanan Berjalan Normal",
    degraded: "Sebagian Layanan Mengalami Degradasi",
    outage: "Terjadi Gangguan pada Layanan Utama",
  };

  const fmtNum = (n) => new Intl.NumberFormat("id-ID").format(Number(n || 0));

  function fmtTimeWibUtc(iso) {
    if (!iso) return "--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--";
    const wib = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(d);
    const utc = d.toISOString().slice(11, 16);
    return `${wib} WIB (${utc} UTC)`;
  }

  function fmtUnixWib(unixSec) {
    if (!unixSec) return "--";
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(unixSec * 1000)) + " WIB";
  }

  function fmtBucketRangeWib(startUnix, endUnix, fallbackLabel) {
    if (!startUnix || !endUnix) return fallbackLabel || "--";
    const startDate = new Date(startUnix * 1000);
    const endDate = new Date(endUnix * 1000);
    const datePart = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
    }).format(startDate);
    const timeFmt = new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${datePart}, ${timeFmt.format(startDate)}–${timeFmt.format(endDate)} WIB`;
  }

  function escapeText(str) {
    const div = document.createElement("div");
    div.textContent = String(str ?? "");
    return div.innerHTML;
  }

  function setupTheme() {
    const btn = document.getElementById("theme-btn");
    const saved = localStorage.getItem("ms_status_theme");
    if (saved === "dark" || saved === "light") {
      document.documentElement.setAttribute("data-theme", saved);
    }
    btn.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      const isDarkSys = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const next = current ? (current === "dark" ? "light" : "dark") : isDarkSys ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("ms_status_theme", next);
    });
  }

  const tooltip = document.getElementById("bar-tooltip");
  function showTooltip(target, text) {
    tooltip.textContent = text;
    tooltip.hidden = false;
    const rect = target.getBoundingClientRect();
    const tw = tooltip.offsetWidth;
    const left = Math.min(window.innerWidth - tw - 10, Math.max(10, rect.left + rect.width / 2 - tw / 2));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(10, rect.top - tooltip.offsetHeight - 8)}px`;
  }
  function hideTooltip() {
    tooltip.hidden = true;
  }

  function renderServices(services) {
    const container = document.getElementById("services-list");
    container.innerHTML = "";

    for (const svc of services || []) {
      const card = document.createElement("div");
      card.className = "service-card";

      const bars = svc.dailyBars || [];
      const uptimeLabel = svc.uptime90d !== null ? `${svc.uptime90d.toFixed(2)}% uptime` : "Baru mulai merekam";
      const latLabel = svc.status === "unknown" ? "--" : `${svc.latencyMs} ms`;

      card.innerHTML = `
        <div class="service-top">
          <div class="service-title-wrap">
            <span class="service-name">${escapeText(svc.name)}</span>
            <span class="service-host">${escapeText(svc.endpointLabel)}</span>
          </div>
          <div class="service-meta">
            <span class="muted">${escapeText(latLabel)}</span>
            <span class="status-label ${escapeText(svc.status)}">${escapeText(STATUS_TEXT[svc.status] || svc.status)}</span>
          </div>
        </div>
        <div class="bars" aria-label="Riwayat uptime 7 hari interval 3 jam ${escapeText(svc.name)}"></div>
        <div class="bars-legend">
          <span>7 hari lalu</span>
          <span>${escapeText(uptimeLabel)}</span>
          <span>Sekarang</span>
        </div>
      `;

      const barsEl = card.querySelector(".bars");
      barsEl.style.setProperty("--bar-count", String(bars.length || 56));
      for (const b of bars) {
        const el = document.createElement("div");
        const rangeLabel = fmtBucketRangeWib(b.startUnix, b.endUnix, b.day);
        let cls = "bar";
        let desc = `${rangeLabel}: Belum ada data`;
        if (b.checks > 0) {
          cls += b.downChecks > 0 ? " down" : b.degradedChecks > 0 ? " degraded" : " operational";
          const lat = b.avgLatencyMs !== null ? ` · avg ${b.avgLatencyMs} ms` : "";
          desc = `${rangeLabel}: ${b.uptimePct}% (${b.checks} cek${lat})`;
        }
        el.className = cls;
        el.addEventListener("mouseenter", () => showTooltip(el, desc));
        el.addEventListener("mouseleave", hideTooltip);
        barsEl.appendChild(el);
      }

      container.appendChild(card);
    }
  }

  function renderWorkload(workload, dailyLimit, pipeline) {
    const quotaVal = document.getElementById("quota-value");
    const quotaBar = document.getElementById("quota-bar");
    const quotaFoot = document.getElementById("quota-foot");
    const cpuVal = document.getElementById("cpu-value");
    const cpuFoot = document.getElementById("cpu-foot");
    const note = document.getElementById("workload-note");

    if (workload?.analyticsAvailable) {
      note.textContent = "Harian UTC · Analitik Live";
      quotaVal.textContent = `${fmtNum(workload.cfRequests)} / ${fmtNum(dailyLimit)}`;
      const pct = Math.min(100, Math.max(0, Number(workload.usagePercent || 0)));
      quotaBar.style.width = `${pct}%`;
      quotaBar.className = "progress-fill" + (pct >= 85 ? " danger" : pct >= 60 ? " warn" : "");
      quotaFoot.textContent = `${pct.toFixed(2)}% terpakai · sisa ${fmtNum(workload.remainingQuota)}`;

      cpuVal.textContent = `${workload.cpuP50Ms.toFixed(2)} / ${workload.cpuP99Ms.toFixed(2)} ms`;
      cpuFoot.textContent = `Subrequests: ${fmtNum(workload.cfSubrequests)} · Errors: ${fmtNum(workload.cfErrors)}`;
    } else {
      note.textContent = "Analitik GraphQL belum aktif";
      quotaVal.textContent = "--";
      quotaBar.style.width = "0%";
      quotaFoot.textContent = "Tambahkan secret CF_API_TOKEN untuk melihat kuota";
      cpuVal.textContent = "--";
      cpuFoot.textContent = "Subrequests: -- · Errors: --";
    }

    const pipeVal = document.getElementById("pipeline-value");
    const pipeFoot = document.getElementById("pipeline-foot");
    if (pipeline && pipeline.total > 0) {
      const lagText = pipeline.avgLagSec !== null ? ` · avg lag ${pipeline.avgLagSec}s` : "";
      if (pipeline.active > 0 || pipeline.avgLagSec !== null) {
        pipeVal.textContent = `${pipeline.active}/${pipeline.total} Node Aktif`;
        pipeFoot.textContent = `Agregat anonim${lagText}`;
      } else {
        pipeVal.textContent = `${pipeline.total} Node Terdaftar`;
        pipeFoot.textContent = "Menunggu konfigurasi kredensial Firestore";
      }
    } else {
      pipeVal.textContent = "--";
      pipeFoot.textContent = "Agregat anonim (tanpa ID perangkat)";
    }

    const tbody = document.getElementById("hosts-tbody");
    const hosts = workload?.hosts || [];
    if (!workload?.analyticsAvailable || hosts.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Data trafik subdomain belum tersedia.</td></tr>';
      return;
    }

    tbody.innerHTML = hosts
      .map(
        (h) => `
        <tr>
          <td class="host-cell">${escapeText(h.host)}</td>
          <td class="num">${fmtNum(h.requests)}</td>
          <td class="num">${fmtNum(h.httpsCount)}</td>
          <td class="num">${fmtNum(h.httpCount)}</td>
          <td class="num">${fmtNum(h.errors4xx)}</td>
          <td class="num">${fmtNum(h.errors5xx)}</td>
        </tr>`
      )
      .join("");
  }

  function renderIncidents(incidents) {
    const list = document.getElementById("incidents-list");
    if (!incidents || incidents.length === 0) {
      list.innerHTML = '<p class="muted small" style="margin:0">Tidak ada insiden tercatat dalam 30 hari terakhir.</p>';
      return;
    }

    list.innerHTML = incidents
      .map((i) => {
        const cls = i.resolvedAt ? "resolved" : i.severity === "major" ? "major" : "";
        const stateText = i.resolvedAt ? `Pulih (${fmtUnixWib(i.resolvedAt)})` : "Sedang berlangsung";
        return `
          <div class="incident-item ${cls}">
            <div class="incident-title">${escapeText(i.title)}</div>
            <div class="incident-meta">${escapeText(i.detail)} · Mulai ${escapeText(fmtUnixWib(i.startedAt))} · ${escapeText(stateText)}</div>
          </div>`;
      })
      .join("");
  }

  let loading = false;
  async function loadStatus() {
    if (loading) return;
    loading = true;
    const btn = document.getElementById("refresh-btn");
    btn.disabled = true;

    try {
      const res = await fetch("/api/status", { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const banner = document.getElementById("overall-banner");
      const dot = document.getElementById("brand-dot");
      banner.className = `banner ${data.overallStatus}`;
      dot.className = `brand-dot ${data.overallStatus}`;

      document.getElementById("overall-title").textContent = OVERALL_TEXT[data.overallStatus] || "Status Tidak Diketahui";
      document.getElementById("overall-meta").textContent = `Pembaruan terakhir: ${fmtTimeWibUtc(data.updatedAt)}`;
      document.getElementById("cache-badge").textContent = data.cache === "HIT" ? "CACHED" : "LIVE";

      renderServices(data.services);
      renderWorkload(data.workload, data.dailyLimit, data.pipeline);
      renderIncidents(data.incidents);
    } catch {
      const banner = document.getElementById("overall-banner");
      banner.className = "banner outage";
      document.getElementById("overall-title").textContent = "Gagal Memuat Data Status";
      document.getElementById("overall-meta").textContent = "Coba muat ulang beberapa saat lagi";
    } finally {
      loading = false;
      btn.disabled = false;
    }
  }

  setupTheme();
  document.getElementById("refresh-btn").addEventListener("click", loadStatus);
  loadStatus();

  // Auto-refresh every 60s only while tab is visible
  setInterval(() => {
    if (document.visibilityState === "visible") loadStatus();
  }, 60_000);
})();
