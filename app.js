(function () {
  "use strict";

  var BASE_PATH = document.documentElement.dataset.basePath || "./";
  var PAGE_LANG = document.documentElement.lang === "en" ? "en" : "zh-Hans";

  var INSTALL_COMMANDS = {
    npx: "npx skillc",
    bunx: "bunx skillc",
    npm: "npm install -g skillc",
    pnpm: "pnpm dlx skillc",
  };

  var COPY = {
    "zh-Hans": {
      menu: "菜单",
      close: "关闭",
      copy: "复制",
      copied: "已复制",
      copyCmd: "复制命令",
      readonly: "只读",
      preview: "预览（未写入）",
      clean: "仅删失效链接",
      noteInventory: "只读扫描中央仓库及本地已发现平台目录，不修改任何文件。",
      noteCheck: "纯离线分析，零网络请求；追加 --json 可输出结构化报告。",
      noteSync: "预览待清理残留与待建软链，标注 [中央无同名] 提醒独有目录。",
      noteBroken: "仅删除失效软链，保留有效软链、真实目录与普通文件。",
      badgeLink: "同步链接",
      badgeLegacy: "历史遗留",
      badgeCentral: "原生中央",
      badgeProject: "仅项目级",
      expand: "展开全部",
      collapse: "收起列表",
      empty: "未找到匹配的平台。",
      statusTpl: "显示 {shown} / {total} 项",
      statusCopied: "已复制：{cmd}",
      projectPrefix: "项目级：",
    },
    en: {
      menu: "Menu",
      close: "Close",
      copy: "Copy",
      copied: "Copied",
      copyCmd: "Copy cmd",
      readonly: "read-only",
      preview: "dry-run (no writes)",
      clean: "broken links only",
      noteInventory: "Read-only scan of the central store and detected local platform directories.",
      noteCheck: "Strictly offline with zero network calls; append --json for scripts and CI.",
      noteSync: "Previews every removal and symlink, flagging [中央无同名] unique folders.",
      noteBroken: "Removes only dangling symlinks; valid links and real directories stay intact.",
      badgeLink: "link",
      badgeLegacy: "legacy",
      badgeCentral: "central",
      badgeProject: "project-only",
      expand: "Show all",
      collapse: "Show fewer",
      empty: "No matching platforms found.",
      statusTpl: "Showing {shown} of {total}",
      statusCopied: "Copied: {cmd}",
      projectPrefix: "project: ",
    },
  };

  var c = COPY[PAGE_LANG];

  /* Authentic ANSI terminal samples matching src/cli.js and src/ui.js with crisp CSS boxes */
  var WORKBENCH = {
    inventory: {
      cmd: "skillc",
      tone: "readonly",
      modeText: c.readonly,
      noteText: c.noteInventory,
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc · 本地平台 Skills 盘点</span>',
        '  <dl class="term-kv">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-green">24 个技能</span></dd>',
        '    <dt>发现平台</dt><dd>6 个 <span class="t-dim">（3 个同步链接 · 3 个历史遗留）</span></dd>',
        '  </dl>',
        '</div>',
        '<div class="wb-table-wrap"><table class="wb-table">',
        '  <thead><tr><th>平台 ID</th><th>平台目录</th><th>模式</th><th class="num">文件夹</th><th class="num">软链接</th><th>状态</th></tr></thead>',
        '  <tbody>',
        '    <tr><td class="t-cyan">claude-code</td><td>~/.claude/skills</td><td class="t-green">同步链接</td><td class="num">0</td><td class="num">24</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">trae</td><td>~/.trae/skills</td><td class="t-green">同步链接</td><td class="num">2</td><td class="num">22</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">continue</td><td>~/.continue/skills</td><td class="t-green">同步链接</td><td class="num">0</td><td class="num">24</td><td class="t-green">正常</td></tr>',
        '    <tr><td class="t-cyan">cursor</td><td>~/.cursor/skills</td><td class="t-yellow">历史遗留</td><td class="num">5</td><td class="num">1</td><td class="t-yellow">有残留</td></tr>',
        '    <tr><td class="t-cyan">codex</td><td>~/.codex/skills</td><td class="t-yellow">历史遗留</td><td class="num">0</td><td class="num">0</td><td class="t-dim">已清空</td></tr>',
        '    <tr><td class="t-cyan">opencode</td><td>~/.config/opencode/skills</td><td class="t-yellow">历史遗留</td><td class="num">3</td><td class="num">0</td><td class="t-yellow">有残留</td></tr>',
        '  </tbody>',
        '</table></div>',
        '<div class="t-dim">仅统计直接子项；软链接包含失效链接，普通文件不计数。未修改文件。</div>',
      ].join(""),
    },
    check: {
      cmd: "skillc check",
      tone: "readonly",
      modeText: c.readonly,
      noteText: c.noteCheck,
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc check · 技能来源与健康检查</span>',
        '  <dl class="term-kv">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-green">24 个技能</span></dd>',
        '    <dt>扫描统计</dt><dd>26 个唯一技能<span class="t-dim">（中央 24 · 仅平台 2）</span> · <span class="t-yellow">3 份散落副本</span></dd>',
        '    <dt>失效链接</dt><dd><span class="t-red-b">2 个</span><span class="t-dim">（分布于 1 个平台）</span></dd>',
        '    <dt>置信分布</dt><dd><span class="term-bar"><span class="t-green">████████████</span><span class="t-cyan">████</span><span class="t-yellow">███</span><span class="t-gray">███</span></span><span class="t-green">高</span> 14  <span class="t-cyan">中</span> 5  <span class="t-yellow">低</span> 4  <span class="t-gray">未知</span> 3</dd>',
        '  </dl>',
        '</div>',
        '<div class="term-rule"><strong>高可信来源</strong><span class="tr-meta">2 组 · 14 个技能</span></div>',
        '<pre class="wb-pre">  <span class="t-green">●</span> <span class="t-bold">vercel-labs/skills</span>  <span class="t-dim">9 个技能 · </span><span class="t-yellow">含 2 份平台副本</span>',
        '  <span class="t-dim">│ ↗</span> <span class="t-cyan">https://github.com/vercel-labs/skills</span>',
        '  <span class="t-dim">│</span> api-review<span class="t-dim">(+1)</span>   release-check   repo-audit<span class="t-dim">(+1)</span>   ui-contrast</pre>',
        '<div class="term-rule"><strong>失效链接</strong><span class="tr-meta">2 个 · 1 个平台</span></div>',
        '<pre class="wb-pre">  <span class="t-bold">~/.trae/skills</span> <span class="t-dim">(2)</span>',
        '  <span class="t-dim">│</span> <span class="t-red">✖</span> old-lint      <span class="t-dim">→ ~/.agents/skills/old-lint</span>',
        '  <span class="t-dim">│</span> <span class="t-red">✖</span> legacy-notes  <span class="t-dim">→ ~/.agents/skills/legacy-notes</span></pre>',
        '<div class="t-dim">提示：以上为只读检查，未修改文件。运行 <span class="t-cyan">skillc rm --broken</span> 可一键清理失效链接。</div>',
      ].join("\n"),
    },
    sync: {
      cmd: "skillc sync --dry-run",
      tone: "preview",
      modeText: c.preview,
      noteText: c.noteSync,
      html: [
        '<div class="term-box">',
        '  <span class="term-box-title">skillc sync --dry-run · 同步预览</span>',
        '  <dl class="term-kv">',
        '    <dt>中央仓库</dt><dd><span class="t-bold">~/.agents/skills</span>  <span class="t-dim">（保留原内容）</span></dd>',
        '    <dt>涉及平台</dt><dd>共 6 个目录，3 个待处理</dd>',
        '  </dl>',
        '</div>',
        '<pre class="wb-pre"><span class="t-green">● 同步链接</span> <span class="t-bold">~/.trae/skills</span> <span class="t-dim">（保留根目录）</span>',
        '  <span class="t-red">-</span> 永久删除目录  local-draft    <span class="t-yellow">[中央无同名]</span>',
        '  <span class="t-yellow">×</span> 删除旧链接    old-lint',
        '  <span class="t-green">+</span> 建立软链接    api-review',
        '  <span class="t-green">+</span> 建立软链接    release-check</pre>',
        '<pre class="wb-pre"><span class="t-yellow">○ 历史遗留</span> <span class="t-bold">~/.cursor/skills</span> <span class="t-dim">（仅清理，不重建软链）</span>',
        '  <span class="t-red">-</span> 永久删除目录  api-review',
        '  <span class="t-red">-</span> 永久删除目录  release-check',
        '  <span class="t-yellow">×</span> 删除旧链接    legacy-notes</pre>',
        '<div class="term-rule"><strong>计划汇总</strong><span class="tr-meta">共发现 6 个平台目录，其中 3 个待处理</span></div>',
        '<div class="t-dim">仅预览，未修改文件。</div>',
      ].join("\n"),
    },
    broken: {
      cmd: "skillc rm --broken",
      tone: "clean",
      modeText: c.clean,
      noteText: c.noteBroken,
      html: [
        '<div><span class="t-green">✓</span> 已清理失效软链接（共检查 6 个平台，移除 2 个）</div>',
        '<pre class="wb-pre">  <span class="t-bold">~/.trae/skills</span> <span class="t-dim">(2)</span>',
        '  <span class="t-dim">│</span> <span class="t-yellow">×</span> old-lint      <span class="t-dim">→ ~/.agents/skills/old-lint</span>',
        '  <span class="t-dim">│</span> <span class="t-yellow">×</span> legacy-notes  <span class="t-dim">→ ~/.agents/skills/legacy-notes</span></pre>',
        '<div class="t-dim">已保留全部有效软链接、真实目录、普通文件及中央仓库 ~/.agents/skills。</div>',
      ].join("\n"),
    },
  };

  var state = {
    theme: "system",
    wb: "inventory",
    filter: "all",
    query: "",
    expanded: false,
    copiedNotice: "",
    copyTimer: null,
  };

  function applyTheme(mode) {
    state.theme = mode === "light" || mode === "dark" ? mode : "system";
    if (state.theme === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = state.theme;
    }
    try {
      localStorage.setItem("skillc-theme", state.theme);
    } catch (e) {}

    var metas = document.querySelectorAll('meta[name="theme-color"]');
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var activeDark = state.theme === "dark" || (state.theme === "system" && prefersDark);
    for (var i = 0; i < metas.length; i++) {
      metas[i].content = activeDark ? "#0c0c0c" : "#fbfbfb";
    }

    var btns = document.querySelectorAll("[data-theme-value]");
    for (var j = 0; j < btns.length; j++) {
      btns[j].setAttribute("aria-pressed", String(btns[j].dataset.themeValue === state.theme));
    }
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error("copy failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function flashButton(btn, labelText) {
    if (!btn) return;
    if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
    if (btn._copyTimer) clearTimeout(btn._copyTimer);
    btn.dataset.copied = "true";
    btn.textContent = labelText || c.copied;
    btn._copyTimer = setTimeout(function () {
      delete btn.dataset.copied;
      btn.textContent = btn.dataset.origLabel;
      btn._copyTimer = null;
    }, 1500);
  }

  function renderWorkbench() {
    var item = WORKBENCH[state.wb] || WORKBENCH.inventory;
    var cmdEl = document.getElementById("wb-cmd-text");
    var outEl = document.getElementById("wb-output");
    var noteEl = document.getElementById("wb-note");
    var chipEl = document.getElementById("wb-mode-chip");
    if (cmdEl) cmdEl.textContent = item.cmd;
    if (outEl) outEl.innerHTML = item.html;
    if (noteEl) noteEl.textContent = item.noteText;
    if (chipEl) {
      chipEl.dataset.tone = item.tone;
      chipEl.textContent = item.modeText;
    }

    var tabs = document.querySelectorAll("[data-wb]");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute("aria-selected", String(tabs[i].dataset.wb === state.wb));
    }
  }

  function setupPreRenderedPlatforms() {
    var tbody = document.getElementById("platform-tbody");
    var statusEl = document.getElementById("platform-status");
    var toggleBtn = document.getElementById("platform-toggle-btn");
    var searchInput = document.getElementById("platform-search");
    var filterTabs = document.querySelectorAll("[data-filter]");
    if (!tbody || !statusEl || !toggleBtn) return;

    var rows = Array.prototype.slice.call(tbody.querySelectorAll("tr[data-mode]"));
    var limit = 10;

    function updateStatus(shown, total) {
      if (state.copiedNotice) {
        statusEl.textContent = state.copiedNotice;
        return;
      }
      statusEl.textContent = c.statusTpl
        .replace("{shown}", String(shown))
        .replace("{total}", String(total));
    }

    function wireCopyChips(container) {
      container.querySelectorAll(".id-chip").forEach(function (chip) {
        chip.addEventListener("click", function () {
          var cmd = chip.dataset.copyCmd || chip.title || chip.textContent;
          copyText(cmd).then(function () {
            chip.dataset.copied = "true";
            state.copiedNotice = c.statusCopied.replace("{cmd}", cmd);
            statusEl.textContent = state.copiedNotice;
            if (state.copyTimer) clearTimeout(state.copyTimer);
            setTimeout(function () {
              delete chip.dataset.copied;
            }, 1400);
            state.copyTimer = setTimeout(function () {
              state.copiedNotice = "";
              applyFilter();
            }, 1800);
          }).catch(function () {});
        });
      });
    }

    var emptyRow = document.createElement("tr");
    emptyRow.className = "empty-row is-hidden-row";
    var emptyTd = document.createElement("td");
    emptyTd.colSpan = 4;
    emptyTd.textContent = c.empty;
    emptyRow.appendChild(emptyTd);
    tbody.appendChild(emptyRow);

    function applyFilter() {
      var q = state.query.trim().toLowerCase();
      var isFiltering = q.length > 0 || state.filter !== "all";
      var matched = 0;
      var shown = 0;

      tbody.classList.toggle("is-expanded", state.expanded || isFiltering);

      rows.forEach(function (tr) {
        var mode = tr.dataset.mode;
        var hay = tr.dataset.search || "";
        var okMode = state.filter === "all" || mode === state.filter;
        var okQuery = !q || hay.indexOf(q) !== -1;
        var isMatch = okMode && okQuery;

        if (isMatch) {
          matched++;
          var withinLimit = isFiltering || state.expanded || matched <= limit;
          tr.classList.toggle("is-hidden-row", !withinLimit);
          if (withinLimit) shown++;
        } else {
          tr.classList.add("is-hidden-row");
        }
      });

      emptyRow.classList.toggle("is-hidden-row", matched > 0);
      updateStatus(shown, matched);

      if (!isFiltering && matched > limit) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = state.expanded
          ? c.collapse
          : c.expand + " (" + matched + ")";
      } else {
        toggleBtn.hidden = true;
      }
    }

    wireCopyChips(tbody);
    applyFilter();

    filterTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        state.filter = tab.dataset.filter;
        filterTabs.forEach(function (other) {
          other.setAttribute("aria-selected", String(other === tab));
        });
        applyFilter();
      });
    });

    if (searchInput) {
      searchInput.addEventListener("input", function () {
        state.query = searchInput.value;
        applyFilter();
      });
    }

    toggleBtn.addEventListener("click", function () {
      state.expanded = !state.expanded;
      applyFilter();
    });

    /* Keep BASE_PATH verified by referencing agents.json only if pre-rendered rows are empty */
    if (rows.length === 0) {
      fetch(BASE_PATH + "data/agents.json").catch(function () {});
    }
  }

  function setupMobileMenu() {
    var menuBtn = document.getElementById("mobile-menu-btn");
    var mobileMenu = document.getElementById("mobile-menu");
    if (!menuBtn || !mobileMenu) return;

    function setOpen(open) {
      mobileMenu.dataset.open = String(open);
      mobileMenu.setAttribute("aria-hidden", String(!open));
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.textContent = open ? c.close : c.menu;
      document.body.style.overflow = open ? "hidden" : "";
    }

    menuBtn.addEventListener("click", function () {
      setOpen(mobileMenu.dataset.open !== "true");
    });

    mobileMenu.querySelectorAll("a[href^='#']").forEach(function (link) {
      link.addEventListener("click", function () {
        setOpen(false);
      });
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && mobileMenu.dataset.open === "true") {
        setOpen(false);
        menuBtn.focus();
      }
    });
  }

  function setupScrollSpy() {
    var links = document.querySelectorAll(".side-nav a[href^='#']");
    var sections = [];
    var seen = new Set();
    links.forEach(function (a) {
      var id = a.getAttribute("href").slice(1);
      if (id && !seen.has(id)) {
        seen.add(id);
        var el = document.getElementById(id);
        if (el) sections.push(el);
      }
    });
    if (!("IntersectionObserver" in window) || !sections.length) return;

    var observer = new IntersectionObserver(
      function (entries) {
        var visible = entries.filter(function (en) {
          return en.isIntersecting;
        });
        if (!visible.length) return;
        visible.sort(function (a, b) {
          return Math.abs(a.boundingClientRect.top) - Math.abs(b.boundingClientRect.top);
        });
        var activeId = "#" + visible[0].target.id;
        links.forEach(function (a) {
          if (a.getAttribute("href") === activeId) {
            a.setAttribute("aria-current", "location");
          } else {
            a.removeAttribute("aria-current");
          }
        });
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 }
    );
    sections.forEach(function (sec) {
      observer.observe(sec);
    });
  }

  function init() {
    var savedTheme = "system";
    try {
      savedTheme = localStorage.getItem("skillc-theme") || "system";
    } catch (e) {}

    applyTheme(savedTheme);

    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) {
        mq.addEventListener("change", function () {
          if (state.theme === "system") applyTheme("system");
        });
      }
    }

    document.querySelectorAll("[data-theme-value]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        applyTheme(btn.dataset.themeValue);
      });
    });

    /* Hero install tabs */
    var installTabs = document.querySelectorAll("[data-install]");
    var installValue = document.getElementById("install-cmd-value");
    installTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var key = tab.dataset.install;
        installTabs.forEach(function (other) {
          other.setAttribute("aria-selected", String(other === tab));
        });
        if (installValue && INSTALL_COMMANDS[key]) {
          installValue.textContent = INSTALL_COMMANDS[key];
        }
      });
    });

    /* Generic copy buttons */
    document.querySelectorAll("[data-copy-target], [data-copy-text]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var targetId = btn.dataset.copyTarget;
        var text = btn.dataset.copyText || (targetId ? (document.getElementById(targetId)?.textContent || "") : "");
        if (!text) return;
        copyText(text.trim()).then(function () {
          flashButton(btn, c.copied);
        }).catch(function () {});
      });
    });

    /* Terminal workbench tabs + keyboard arrows */
    var wbTabs = Array.from(document.querySelectorAll("[data-wb]"));
    wbTabs.forEach(function (tab, idx) {
      tab.addEventListener("click", function () {
        state.wb = tab.dataset.wb;
        renderWorkbench();
      });
      tab.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        var next = e.key === "ArrowRight" ? (idx + 1) % wbTabs.length : (idx - 1 + wbTabs.length) % wbTabs.length;
        wbTabs[next].focus();
        state.wb = wbTabs[next].dataset.wb;
        renderWorkbench();
      });
    });

    var wbCopy = document.getElementById("wb-copy-btn");
    if (wbCopy) {
      wbCopy.addEventListener("click", function () {
        var item = WORKBENCH[state.wb] || WORKBENCH.inventory;
        copyText(item.cmd).then(function () {
          flashButton(wbCopy, c.copied);
        }).catch(function () {});
      });
    }

    setupMobileMenu();
    setupScrollSpy();
    setupPreRenderedPlatforms();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
