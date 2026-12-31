(() => {
  "use strict";

  const state = {
    catalog: null,
    filter: "all",
    query: "",
    os: detectOS(),
    lastFocusedEl: null,
  };

  const els = {
    catalogHead: document.getElementById("catalog-head"),
    grid: document.getElementById("games-grid"),
    search: document.getElementById("search-input"),
    osNote: document.getElementById("os-note"),
    footerMeta: document.getElementById("footer-meta"),
    repoLink: document.getElementById("repo-link"),
    releasesLink: document.getElementById("releases-link"),
    backdrop: document.getElementById("detail-backdrop"),
    modalAccent: document.getElementById("modal-accent"),
    modalBadges: document.getElementById("modal-badges"),
    modalTitle: document.getElementById("modal-title"),
    modalRepo: document.getElementById("modal-repo"),
    modalBody: document.getElementById("modal-body"),
    modalClose: document.getElementById("modal-close-btn"),
    copyLinkBtn: document.getElementById("copy-link-btn"),
  };

  function detectOS() {
    const ua = (navigator.userAgent || "").toLowerCase();
    const plat = (navigator.platform || "").toLowerCase();
    if (ua.includes("win") || plat.includes("win")) return "windows";
    if (ua.includes("mac") || plat.includes("mac")) return "macos-arm64";
    if (ua.includes("linux") || plat.includes("linux")) return "linux";
    return "windows";
  }

  function osLabel(key) {
    switch (key) {
      case "windows": return "Windows";
      case "linux": return "Linux";
      case "macos-arm64": return "macOS (ARM64)";
      case "macos-x64": return "macOS (Intel)";
      default: return "Download";
    }
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "—";
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function renderInlineMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return html;
  }

  function renderSimpleMarkdown(md) {
    if (!md) return "";
    const lines = md.split(/\r?\n/);
    const out = [];
    let inList = false;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        continue;
      }
      if (line.startsWith("### ") || line.startsWith("## ")) {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        out.push(`<h4>${renderInlineMarkdown(line.replace(/^#{2,3}\s+/, ""))}</h4>`);
      } else if (line.startsWith("- ") || line.startsWith("* ")) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        out.push(`<li>${renderInlineMarkdown(line.slice(2))}</li>`);
      } else {
        if (inList) {
          out.push("</ul>");
          inList = false;
        }
        out.push(`<p>${renderInlineMarkdown(line)}</p>`);
      }
    }
    if (inList) out.push("</ul>");
    return out.join("");
  }

  function pickPrimaryAsset(assets) {
    if (!assets || assets.length === 0) return null;
    const exact = assets.find((a) => a.platform === state.os);
    if (exact) return exact;
    if (state.os === "macos-arm64") {
      const intel = assets.find((a) => a.platform === "macos-x64");
      if (intel) return intel;
    }
    return assets[0];
  }

  function statusBadge(status) {
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(label)}</span>`;
  }

  function buildModeBadge(mode, isModal = false) {
    if (mode === "aot") {
      return `<span class="${isModal ? "badge badge-aot" : "aot-pill"}" title="Compiled with .NET Native AOT">Native AOT</span>`;
    }
    if (mode === "partial") {
      return `<span class="${isModal ? "badge badge-beta" : "aot-pill aot-pill-partial"}" title="Native AOT on some platforms, JIT fallback on others">Partial AOT</span>`;
    }
    return "";
  }

  function updateCounts() {
    const counts = state.catalog?.counts || {};
    document.getElementById("count-all").textContent = counts.total ?? 0;
    document.getElementById("count-playable").textContent = counts.playable ?? 0;
    document.getElementById("count-beta").textContent = counts.beta ?? 0;
    document.getElementById("count-experiment").textContent = counts.experiment ?? 0;
  }

  function filteredGames() {
    const games = state.catalog?.games || [];
    const q = state.query.trim().toLowerCase();
    return games.filter((g) => {
      if (state.filter !== "all" && g.status !== state.filter) return false;
      if (!q) return true;
      const hay = [
        g.display_name,
        g.repo,
        g.alias || "",
        g.slug,
        g.description || "",
        g.aot ? "aot native aot" : (g.build_mode === "partial" ? "partial aot" : "jit"),
        ...(g.tags || []),
      ].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  function renderGrid() {
    const games = filteredGames();
    els.catalogHead.hidden = games.length === 0;

    if (!games.length) {
      els.grid.innerHTML = `<div class="empty-state">No games match the current filter.</div>`;
      return;
    }

    els.grid.innerHTML = games.map((g, idx) => {
      const indexNum = String(idx + 1).padStart(2, "0");
      const accent = g.accent || "#161614";
      const latest = g.latest_release;
      const primary = latest ? pickPrimaryAsset(latest.assets) : null;
      const otherAssets = latest ? latest.assets.filter((a) => a !== primary) : [];
      const versionText = latest ? (latest.channel === "nightly" ? "nightly" : latest.version) : "No build yet";
      const dateText = latest ? formatDate(latest.published_at) : "";
      const aotLabel = g.build_mode === "aot" ? "Native AOT" : (g.build_mode === "partial" ? "Partial AOT" : "");
      const coverHtml = g.cover
        ? `<button class="entry-cover-btn" type="button" data-open-slug="${escapeHtml(g.slug)}" aria-label="View ${escapeHtml(g.display_name)} details"><img class="entry-cover" src="${escapeHtml(g.cover)}" alt="${escapeHtml(g.display_name)} cover" loading="lazy" /></button>`
        : "";
      const tagsHtml = (g.tags || []).slice(0, 4).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("");

      const specParts = [
        `<span class="entry-spec-item">${escapeHtml(versionText)}</span>`,
        aotLabel ? `<span class="entry-spec-item">${escapeHtml(aotLabel)}</span>` : "",
        dateText ? `<span class="entry-spec-item">${escapeHtml(dateText)}</span>` : "",
      ].filter(Boolean).join("");

      const actionSection = primary
        ? `
          <a class="btn-primary" href="${escapeHtml(primary.download_url)}" rel="noopener">
            <span class="btn-primary-label">↓ ${escapeHtml(osLabel(primary.platform))}</span>
            <span class="btn-primary-size">${escapeHtml(formatBytes(primary.size))}</span>
          </a>
          <div class="action-links">
            <button class="btn-secondary" type="button" data-open-slug="${escapeHtml(g.slug)}">Details</button>
            ${otherAssets.map((a) => `<a class="plat-pill" href="${escapeHtml(a.download_url)}" rel="noopener">${escapeHtml(osLabel(a.platform))}</a>`).join("")}
            ${latest.checksums_url ? `<a class="plat-pill" href="${escapeHtml(latest.checksums_url)}" rel="noopener">SHA256</a>` : ""}
            ${g.releases.length > 1 ? `<button class="plat-pill" type="button" data-open-slug="${escapeHtml(g.slug)}">${g.releases.length} versions</button>` : ""}
          </div>
        `
        : `
          <div class="awaiting-box">Awaiting first published build</div>
          <div class="action-links">
            <button class="btn-secondary" type="button" data-open-slug="${escapeHtml(g.slug)}">Details</button>
          </div>
        `;

      return `
        <article class="catalog-row" style="--game-accent:${escapeHtml(accent)};" id="card-${escapeHtml(g.slug)}">
          <div class="entry-identity">
            <div class="entry-index-row">
              <span class="entry-index">${indexNum}</span>
              <span class="entry-swatch" aria-hidden="true"></span>
              ${statusBadge(g.status)}
            </div>
            <button class="entry-title-btn" type="button" data-open-slug="${escapeHtml(g.slug)}">${escapeHtml(g.display_name)}</button>
            ${coverHtml}
            <div class="entry-spec">${specParts}</div>
          </div>
          <div class="entry-summary">
            <p class="entry-desc">${escapeHtml(g.description || "No description provided.")}</p>
            ${tagsHtml ? `<div class="tag-row">${tagsHtml}</div>` : ""}
          </div>
          <div class="entry-actions">
            ${actionSection}
          </div>
        </article>
      `;
    }).join("");

    els.grid.querySelectorAll("[data-open-slug]").forEach((el) => {
      el.addEventListener("click", () => openModal(el.getAttribute("data-open-slug")));
    });
  }

  function renderControlItem(entry) {
    const raw = String(entry ?? "");
    const sepIdx = raw.indexOf(" — ");
    if (sepIdx === -1) {
      return `<li class="control-row-plain">${escapeHtml(raw)}</li>`;
    }
    const keys = raw.slice(0, sepIdx).trim();
    const action = raw.slice(sepIdx + 3).trim();
    return `<li><kbd class="keycap">${escapeHtml(keys)}</kbd><span class="control-action">${escapeHtml(action)}</span></li>`;
  }

  function openModal(slug) {
    const game = (state.catalog?.games || []).find((g) => g.slug === slug);
    if (!game) return;

    if (els.backdrop.hidden) {
      state.lastFocusedEl = document.activeElement;
    }

    if (window.location.hash !== `#${slug}`) {
      history.replaceState(null, "", `#${slug}`);
    }

    const accent = game.accent || "#161614";
    els.modalAccent.style.background = `color-mix(in srgb, ${accent} 85%, #161614)`;
    const badges = [statusBadge(game.status)];
    const modalAot = buildModeBadge(game.build_mode, true);
    if (modalAot) badges.push(modalAot);
    if (game.latest_release?.channel === "nightly") {
      badges.push(`<span class="badge badge-nightly">Nightly</span>`);
    }
    els.modalBadges.innerHTML = badges.join("");
    els.modalTitle.textContent = game.display_name;
    els.modalRepo.textContent = `#${game.slug}`;

    const controlsHtml = (game.controls || []).length
      ? `
        <section class="modal-section">
          <h3>Controls</h3>
          <ul class="controls-list">
            ${game.controls.map(renderControlItem).join("")}
          </ul>
        </section>
      `
      : "";

    const releasesHtml = game.releases.length
      ? game.releases.map((rel) => {
          const assetsHtml = rel.assets.map((a) => `
            <div class="asset-row">
              <a href="${escapeHtml(a.download_url)}" rel="noopener">↓ ${escapeHtml(a.label)}</a>
              <div class="asset-meta">
                <span>${escapeHtml(formatBytes(a.size))}${a.build_mode ? ` · ${a.build_mode === "aot" ? "AOT" : "JIT"}` : ""}${a.download_count ? ` · ${a.download_count} dl` : ""}</span>
                ${a.sha256 ? `<button class="copy-sha" type="button" data-sha="${escapeHtml(a.sha256)}" title="${escapeHtml(a.sha256)}">Copy SHA256</button>` : ""}
              </div>
            </div>
          `).join("");

          return `
            <div class="release-item">
              <div class="release-head">
                <div class="release-title">
                  <span>${escapeHtml(rel.name)}</span>
                  ${rel.channel === "nightly" ? `<span class="badge badge-nightly">Nightly</span>` : ""}
                  ${buildModeBadge(rel.build_mode, false)}
                  ${rel.commit ? `<span class="version-chip">${escapeHtml(rel.commit)}</span>` : ""}
                </div>
                <span class="release-date">${escapeHtml(formatDate(rel.published_at))}</span>
              </div>
              <div class="release-assets">${assetsHtml}</div>
              ${rel.checksums_url ? `<div class="release-meta-links"><a class="plat-pill" href="${escapeHtml(rel.checksums_url)}" rel="noopener">SHA256SUMS.txt</a><a class="plat-pill" href="${escapeHtml(rel.html_url)}" target="_blank" rel="noopener noreferrer">Release on GitHub</a></div>` : ""}
              ${rel.body ? `<div class="release-notes">${renderSimpleMarkdown(rel.body)}</div>` : ""}
            </div>
          `;
        }).join("")
      : `<div class="awaiting-box">No binaries have been published for this game yet.</div>`;

    els.modalBody.innerHTML = `
      <section class="modal-section">
        <h3>Overview</h3>
        <p class="modal-desc">${escapeHtml(game.description || "No description provided.")}</p>
        ${(game.tags || []).length ? `<div class="tag-row" style="margin-top:0.75rem;">${game.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>` : ""}
      </section>
      ${controlsHtml}
      <section class="modal-section">
        <h3>Releases &amp; Downloads (${game.releases.length})</h3>
        ${releasesHtml}
      </section>
      <section class="modal-section">
        <h3>First-Launch Tips</h3>
        <div class="tips-grid">
          <div class="tip-card">
            <strong>Windows</strong>
            Extract the ZIP and run the <code>.exe</code>. If SmartScreen warns about an unsigned indie binary, click <em>More info → Run anyway</em>.
          </div>
          <div class="tip-card">
            <strong>Linux</strong>
            Extract and run <code>chmod +x &lt;game&gt; &amp;&amp; ./&lt;game&gt;</code>. OpenGL drivers and X11/Wayland are required.
          </div>
          <div class="tip-card">
            <strong>macOS</strong>
            Extract, then clear quarantine if Gatekeeper blocks it: <code>xattr -cr /path/to/game</code> before launching.
          </div>
        </div>
      </section>
    `;

    els.modalBody.querySelectorAll(".copy-sha").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(btn.getAttribute("data-sha"));
          btn.textContent = "Copied!";
          setTimeout(() => { btn.textContent = "Copy SHA256"; }, 1400);
        } catch {
          btn.textContent = "Failed";
        }
      });
    });

    els.backdrop.hidden = false;
    document.body.style.overflow = "hidden";
    els.modalClose.focus();
  }

  function closeModal() {
    els.backdrop.hidden = true;
    document.body.style.overflow = "";
    if (window.location.hash) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === "function") {
      state.lastFocusedEl.focus();
      state.lastFocusedEl = null;
    }
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
  }

  function bindEvents() {
    document.querySelectorAll(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((t) => {
          t.classList.remove("active");
          t.setAttribute("aria-selected", "false");
        });
        tab.classList.add("active");
        tab.setAttribute("aria-selected", "true");
        state.filter = tab.getAttribute("data-filter");
        renderGrid();
      });
    });

    els.search.addEventListener("input", (e) => {
      state.query = e.target.value;
      renderGrid();
    });

    els.search.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (els.search.value) {
          els.search.value = "";
          state.query = "";
          renderGrid();
        }
        els.search.blur();
      }
    });

    els.modalClose.addEventListener("click", closeModal);
    els.backdrop.addEventListener("click", (e) => {
      if (e.target === els.backdrop) closeModal();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !els.backdrop.hidden) {
        closeModal();
        return;
      }
      if (
        e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        els.backdrop.hidden &&
        !isEditableTarget(document.activeElement)
      ) {
        e.preventDefault();
        els.search.focus();
      }
    });

    els.copyLinkBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        els.copyLinkBtn.textContent = "Copied!";
        setTimeout(() => { els.copyLinkBtn.textContent = "Copy Link"; }, 1400);
      } catch {
        els.copyLinkBtn.textContent = "Failed";
      }
    });

    window.addEventListener("hashchange", () => {
      const slug = window.location.hash.replace(/^#/, "");
      if (slug) openModal(slug);
    });
  }

  async function init() {
    bindEvents();
    els.osNote.textContent = `Platform: ${osLabel(state.os)} · Primary downloads matched`;
    els.osNote.hidden = false;

    try {
      const resp = await fetch("catalog.json", { cache: "no-cache" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.catalog = await resp.json();

      if (state.catalog.hub_repo) {
        els.repoLink.href = `https://github.com/${state.catalog.hub_repo}`;
        els.releasesLink.href = `https://github.com/${state.catalog.hub_repo}/releases`;
      }
      if (state.catalog.generated_at) {
        const dt = formatDate(state.catalog.generated_at);
        els.footerMeta.textContent = `Self-contained builds — no .NET runtime required. Catalog built ${dt}.`;
      }

      updateCounts();
      renderGrid();

      const initialSlug = window.location.hash.replace(/^#/, "");
      if (initialSlug) openModal(initialSlug);
    } catch (err) {
      els.catalogHead.hidden = true;
      els.grid.innerHTML = `<div class="empty-state">Failed to load <code>catalog.json</code> (${escapeHtml(err.message)}).</div>`;
    }
  }

  init();
})();
