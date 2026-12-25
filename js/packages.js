/* ==========================================================================
   Debian 中文软件仓库 — packages.js
   读取 /info/*.json 与上游版本表，渲染软件包列表
   ========================================================================== */
(function () {
  'use strict';

  var KNOWN_SUITES = ['bullseye', 'bookworm', 'trixie'];

  var root = document.querySelector('.package-index');
  if (!root) return;

  document.body.classList.add('package-page');
  applyPageMetadata();

  var INFO_BASE = root.getAttribute('data-info-base') || '/info/';
  var UPSTREAM_URL = root.getAttribute('data-upstream') || '/.theme/packages-upstream.json';

  var table = document.querySelector('.package-table');
  if (!table) return;

  var thead = document.getElementById('package-thead');
  var tbody = document.getElementById('package-tbody');
  var filterInput = document.getElementById('package-filter');
  var debugToggle = document.getElementById('package-show-debug');
  var countEl = document.getElementById('package-count');
  var updatedEl = document.getElementById('package-updated');
  var upstreamNoteEl = document.getElementById('package-upstream-note');

  var versionCollator = new Intl.Collator('en', {
    numeric: true,
    sensitivity: 'variant'
  });

  var state = {
    suites: [],
    releaseDates: {},
    packages: [],
    upstream: {},
    upstreamDate: null,
    upstreamNote: '',
    rows: []
  };

  init();

  function init() {
    Promise.all([loadCodenames(), loadUpstream()])
      .then(function (results) {
        var codenames = results[0];
        var upstream = results[1];

        state.suites = orderSuites(codenames);
        state.releaseDates = codenames || {};
        state.upstream = upstream.packages || {};
        state.upstreamDate = upstream.updated || null;
        state.upstreamNote = upstream.note || '';

        return Promise.all(state.suites.map(loadSuite));
      })
      .then(function (documents) {
        buildPackages(documents);
        renderHead();
        renderRows();
        bindControls();
        applyFilters();
        renderUpstreamDate();
      })
      .catch(function (error) {
        renderError(error);
      });
  }

  function fetchJSON(url) {
    return fetch(url, {
      credentials: 'same-origin',
      cache: 'no-cache'
    }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    });
  }

  function loadCodenames() {
    return fetchJSON(INFO_BASE + 'codename.json').catch(function () {
      var fallback = {};
      for (var i = 0; i < KNOWN_SUITES.length; i++) {
        fallback[KNOWN_SUITES[i]] = {};
      }
      return fallback;
    });
  }

  function loadUpstream() {
    var fallback = '/.theme/packages-upstream.json';

    return fetchJSON(UPSTREAM_URL).catch(function () {
      if (UPSTREAM_URL === fallback) throw new Error('upstream index unavailable');
      return fetchJSON(fallback);
    }).catch(function () {
      return { packages: {}, updated: null, note: '' };
    });
  }

  function loadSuite(suite) {
    return fetchJSON(INFO_BASE + suite + '.json').then(function (data) {
      return { suite: suite, data: data };
    });
  }

  function orderSuites(codenames) {
    var keys = Object.keys(codenames || {});
    if (!keys.length) keys = KNOWN_SUITES.slice();

    var ordered = [];
    for (var i = 0; i < KNOWN_SUITES.length; i++) {
      var known = KNOWN_SUITES[i];
      if (keys.indexOf(known) > -1) ordered.push(known);
    }

    var rest = keys.filter(function (name) {
      return ordered.indexOf(name) < 0;
    }).sort(function (a, b) {
      var aDate = codenames[a] && codenames[a].Date;
      var bDate = codenames[b] && codenames[b].Date;
      var aTime = aDate ? Date.parse(aDate) : Infinity;
      var bTime = bDate ? Date.parse(bDate) : Infinity;
      if (aTime !== bTime) return aTime - bTime;
      return a.localeCompare(b);
    });

    return ordered.concat(rest);
  }

  function buildPackages(documents) {
    var packages = Object.create(null);

    for (var d = 0; d < documents.length; d++) {
      var suite = documents[d].suite;
      var components = documents[d].data || {};

      for (var component in components) {
        if (!Object.prototype.hasOwnProperty.call(components, component)) continue;
        var arches = components[component];
        if (!arches || typeof arches !== 'object') continue;

        for (var arch in arches) {
          if (!Object.prototype.hasOwnProperty.call(arches, arch)) continue;
          var entries = arches[arch];
          if (!entries || !entries.length) continue;

          for (var i = 0; i < entries.length; i++) {
            var pkg = entries[i];
            if (!pkg || !pkg.Package) continue;

            var name = pkg.Package;
            var item = packages[name];
            if (!item) {
              item = packages[name] = {
                name: name,
                versions: Object.create(null),
                arches: Object.create(null),
                dir: null,
                description: null,
                homepage: null,
                debug: isDebugPackage(name)
              };
            }

            if (!item.versions[suite]) item.versions[suite] = Object.create(null);
            if (pkg.Version) item.versions[suite][pkg.Version] = true;

            if (!item.arches[suite]) item.arches[suite] = Object.create(null);
            item.arches[suite][arch] = true;

            if (!item.dir && pkg.Filename) item.dir = toDirectory(pkg.Filename);
            if (!item.description && pkg.Description) {
              item.description = firstLine(pkg.Description);
            }
            if (!item.homepage && pkg.Homepage) item.homepage = pkg.Homepage;
          }
        }
      }
    }

    var names = Object.keys(packages);
    names.forEach(function (name) {
      var item = packages[name];
      var base = baseName(name);
      if (base !== name && packages[base]) {
        if (!item.homepage) item.homepage = packages[base].homepage;
        if (!item.description) item.description = packages[base].description;
      }
    });

    names.sort(function (a, b) {
      return a.localeCompare(b);
    });

    state.packages = names.map(function (name) {
      return packages[name];
    });
  }

  function renderHead() {
    thead.textContent = '';

    var row = document.createElement('tr');

    var nameHead = document.createElement('th');
    nameHead.scope = 'col';
    nameHead.className = 'package-name-head';
    nameHead.textContent = '软件包';
    row.appendChild(nameHead);

    state.suites.forEach(function (suite) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.className = 'package-suite-head';
      th.textContent = suite;

      var release = state.releaseDates[suite];
      if (release && release.Date) {
        th.title = '索引更新于 ' + formatDate(release.Date);
      }

      row.appendChild(th);
    });

    var upstreamHead = document.createElement('th');
    upstreamHead.scope = 'col';
    upstreamHead.className = 'package-upstream-head';
    upstreamHead.textContent = '上游当前版本';
    row.appendChild(upstreamHead);

    thead.appendChild(row);
  }

  function renderRows() {
    tbody.textContent = '';
    state.rows = [];

    var fragment = document.createDocumentFragment();

    for (var i = 0; i < state.packages.length; i++) {
      var pkg = state.packages[i];
      var row = document.createElement('tr');
      row.className = 'package-row';
      if (pkg.debug) row.classList.add('package-row-debug');
      row.dataset.search = (pkg.name + ' ' +
        (pkg.description || '') + ' ' +
        (pkg.homepage || '')).toLowerCase();

      row.appendChild(renderNameCell(pkg));

      for (var s = 0; s < state.suites.length; s++) {
        row.appendChild(renderVersionCell(pkg, state.suites[s]));
      }

      row.appendChild(renderUpstreamCell(pkg));

      fragment.appendChild(row);
      state.rows.push(row);
    }

    tbody.appendChild(fragment);
  }

  function renderNameCell(pkg) {
    var cell = document.createElement('td');
    cell.className = 'package-name-cell';

    var name = document.createElement(pkg.dir ? 'a' : 'span');
    name.className = 'package-name';
    name.textContent = pkg.name;
    if (pkg.dir) name.href = pkg.dir;
    cell.appendChild(name);

    if (pkg.debug) {
      var badge = document.createElement('span');
      badge.className = 'package-badge';
      badge.textContent = '调试';
      cell.appendChild(badge);
    }

    if (pkg.description) {
      var description = document.createElement('span');
      description.className = 'package-description';
      description.textContent = pkg.description;
      cell.appendChild(description);
    }

    return cell;
  }

  function renderVersionCell(pkg, suite) {
    var cell = document.createElement('td');
    cell.className = 'package-version-cell';

    var versions = pkg.versions[suite]
      ? Object.keys(pkg.versions[suite])
      : [];

    if (!versions.length) {
      var missing = document.createElement('span');
      missing.className = 'package-missing';
      missing.textContent = '—';
      cell.appendChild(missing);
      cell.setAttribute('aria-label', suite + '：未收录');
      return cell;
    }

    versions.sort(function (a, b) {
      return versionCollator.compare(b, a);
    });

    for (var i = 0; i < versions.length; i++) {
      var version = document.createElement('span');
      version.className = 'package-version';
      version.textContent = versions[i];
      cell.appendChild(version);
    }

    var arches = pkg.arches[suite] ? Object.keys(pkg.arches[suite]).sort() : [];
    if (arches.length) {
      var archText = '架构：' + arches.join(', ');
      cell.title = archText;
      cell.setAttribute('aria-label', suite + '：' +
        versions.join(', ') + '（' + archText + '）');
    } else {
      cell.setAttribute('aria-label', suite + '：' + versions.join(', '));
    }

    return cell;
  }

  function renderUpstreamCell(pkg) {
    var cell = document.createElement('td');
    cell.className = 'package-upstream-cell';

    var version = state.upstream[pkg.name];
    if (!version && pkg.debug) {
      version = state.upstream[baseName(pkg.name)];
    }

    if (!version) {
      var missing = document.createElement('span');
      missing.className = 'package-missing';
      missing.textContent = '—';
      cell.appendChild(missing);
      return cell;
    }

    var label = document.createElement('span');
    label.className = 'package-upstream';
    label.textContent = version;

    if (pkg.homepage) {
      var link = document.createElement('a');
      link.href = pkg.homepage;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = '打开上游项目主页';
      link.appendChild(label);
      cell.appendChild(link);
    } else {
      cell.appendChild(label);
    }

    cell.setAttribute('aria-label', '上游当前版本：' + version);
    return cell;
  }

  function bindControls() {
    if (filterInput) filterInput.addEventListener('input', applyFilters);
    if (debugToggle) debugToggle.addEventListener('change', applyFilters);
  }

  function applyFilters() {
    var query = filterInput ? filterInput.value.trim().toLowerCase() : '';
    var showDebug = debugToggle ? debugToggle.checked : true;
    var shown = 0;

    for (var i = 0; i < state.rows.length; i++) {
      var row = state.rows[i];
      var pkg = state.packages[i];
      var matches = !query || row.dataset.search.indexOf(query) > -1;
      var allowed = showDebug || !pkg.debug;
      var visible = matches && allowed;

      row.hidden = !visible;
      if (visible) shown++;
    }

    updateCount(shown);
  }

  function updateCount(shown) {
    if (!countEl) return;

    var total = state.packages.length;
    var query = filterInput ? filterInput.value.trim() : '';
    var showDebug = debugToggle ? debugToggle.checked : true;

    if (!query && showDebug) {
      countEl.textContent = '共 ' + total + ' 个软件包 · ' +
        state.suites.length + ' 个发行套件';
    } else {
      countEl.textContent = '显示 ' + shown + ' / ' + total + ' 个软件包';
    }
  }

  function renderUpstreamDate() {
    if (!updatedEl) return;
    updatedEl.textContent = state.upstreamDate || '—';
    if (state.upstreamDate) updatedEl.dateTime = state.upstreamDate;
    if (state.upstreamNote) updatedEl.title = state.upstreamNote;
    if (upstreamNoteEl && state.upstreamNote) {
      upstreamNoteEl.textContent = state.upstreamNote;
    }
  }

  function applyPageMetadata() {
    var pageUrl = 'https://repo.debiancn.org/packages.html';
    var pageTitle = '软件包列表 - Debian 中文软件仓库';
    var description = 'Debian 中文社区软件仓库的软件包列表：查看各发行套件的版本与上游当前版本。';

    document.title = pageTitle;
    setMeta('name', 'description', description);
    setMeta('property', 'og:title', pageTitle);
    setMeta('property', 'og:description', description);
    setMeta('property', 'og:url', pageUrl);

    var canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute('href', pageUrl);

    var host = root.closest ? root.closest('.file-index') : null;
    if (host) host.setAttribute('aria-labelledby', 'package-title');
  }

  function setMeta(attribute, value, content) {
    var node = document.querySelector('meta[' + attribute + '="' + value + '"]');
    if (node) node.setAttribute('content', content);
  }

  function renderError(error) {
    tbody.textContent = '';

    var row = document.createElement('tr');
    var cell = document.createElement('td');
    cell.className = 'package-error';
    cell.colSpan = (state.suites.length || 3) + 2;
    cell.textContent = '读取软件包索引失败，请稍后重试。';

    var link = document.createElement('a');
    link.href = '/dists/';
    link.textContent = '查看 /dists/ 目录';

    cell.appendChild(document.createTextNode(' '));
    cell.appendChild(link);
    row.appendChild(cell);
    tbody.appendChild(row);

    if (countEl) countEl.textContent = '读取失败';
    if (window.console && window.console.error) window.console.error(error);
  }

  function toDirectory(filename) {
    var slash = filename.lastIndexOf('/');
    if (slash < 0) return '';
    return '/' + filename.slice(0, slash + 1);
  }

  function firstLine(text) {
    return String(text).split('\n')[0].replace(/\s+/g, ' ').trim();
  }

  function isDebugPackage(name) {
    return /-(dbgsym|dbg)$/.test(name);
  }

  function baseName(name) {
    return name.replace(/-(dbgsym|dbg)$/, '');
  }

  function formatDate(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return value;
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
})();
