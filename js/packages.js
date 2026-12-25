/* ==========================================================================
   Debian 中文软件仓库 — packages.js
   读取 /info/*.json、/info/downloads.json 与上游版本表，渲染软件包列表
   ========================================================================== */
(function () {
  'use strict';

  var KNOWN_SUITES = ['bookworm', 'trixie'];

  var root = document.querySelector('.package-index');
  if (!root) return;

  document.body.classList.add('package-page');
  applyPageMetadata();

  var INFO_BASE = root.getAttribute('data-info-base') || '/info/';
  var UPSTREAM_URL = root.getAttribute('data-upstream') || '/.theme/packages-upstream.json';
  var DOWNLOADS_URL = root.getAttribute('data-downloads') || INFO_BASE + 'downloads.json';

  var table = document.querySelector('.package-table');
  if (!table) return;

  var thead = document.getElementById('package-thead');
  var tbody = document.getElementById('package-tbody');
  var filterInput = document.getElementById('package-filter');
  var debugToggle = document.getElementById('package-show-debug');
  var countEl = document.getElementById('package-count');
  var updatedEl = document.getElementById('package-updated');
  var upstreamNoteEl = document.getElementById('package-upstream-note');
  var downloadsUpdatedEl = document.getElementById('package-downloads-updated');

  var state = {
    suites: [],
    releaseDates: {},
    packages: [],
    upstream: {},
    upstreamDate: null,
    upstreamNote: '',
    downloads: {},
    downloadsAvailable: false,
    downloadsGenerated: null,
    downloadsFirstDay: null,
    downloadsLastDay: null,
    rows: []
  };

  init();

  function init() {
    Promise.all([loadCodenames(), loadUpstream(), loadDownloads()])
      .then(function (results) {
        var codenames = results[0];
        var upstream = results[1];
        var downloads = results[2];

        state.suites = orderSuites(codenames);
        state.releaseDates = codenames || {};
        state.upstream = upstream.packages || {};
        state.upstreamDate = upstream.updated || null;
        state.upstreamNote = upstream.note || '';
        state.downloads = downloads.packages || {};
        state.downloadsAvailable = downloads.available;
        state.downloadsGenerated = downloads.generated || null;
        state.downloadsFirstDay = downloads.firstDay || null;
        state.downloadsLastDay = downloads.lastDay || null;

        return Promise.all(state.suites.map(loadSuite));
      })
      .then(function (documents) {
        buildPackages(documents);
        renderHead();
        renderRows();
        bindControls();
        applyFilters();
        renderUpstreamDate();
        renderDownloadsDate();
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

  function loadDownloads() {
    return fetchJSON(DOWNLOADS_URL).then(function (data) {
      return {
        available: true,
        packages: data && data.packages ? data.packages : {},
        generated: data && data.generated ? data.generated : null,
        firstDay: data && data.first_day ? data.first_day : null,
        lastDay: data && data.last_day ? data.last_day : null
      };
    }).catch(function () {
      return {
        available: false,
        packages: {},
        generated: null,
        firstDay: null,
        lastDay: null
      };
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
      var item = packages[name];
      item.latestVersion = highestVersion(item);
      return item;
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

    var latestHead = document.createElement('th');
    latestHead.scope = 'col';
    latestHead.className = 'package-latest-head';
    latestHead.textContent = '最新';
    row.appendChild(latestHead);

    var downloadsHead = document.createElement('th');
    downloadsHead.scope = 'col';
    downloadsHead.className = 'package-downloads-head';
    downloadsHead.textContent = '下载量';
    downloadsHead.title = downloadTitle();
    row.appendChild(downloadsHead);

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

      var upstreamVersion = state.upstream[pkg.name];
      if (!upstreamVersion && pkg.debug) {
        upstreamVersion = state.upstream[baseName(pkg.name)];
      }

      row.appendChild(renderUpstreamCell(pkg, upstreamVersion));
      row.appendChild(renderLatestCell(pkg, upstreamVersion));
      row.appendChild(renderDownloadsCell(pkg));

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
      return compareVersions(b, a);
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

  function renderUpstreamCell(pkg, version) {
    var cell = document.createElement('td');
    cell.className = 'package-upstream-cell';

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

  function renderLatestCell(pkg, upstreamVersion) {
    var cell = document.createElement('td');
    cell.className = 'package-latest-cell';

    if (!upstreamVersion) {
      var missing = document.createElement('span');
      missing.className = 'package-missing';
      missing.textContent = '—';
      cell.appendChild(missing);
      return cell;
    }

    var latest = isLatestVersion(pkg.latestVersion, upstreamVersion);
    if (latest === null) {
      var unknown = document.createElement('span');
      unknown.className = 'package-missing';
      unknown.textContent = '—';
      cell.appendChild(unknown);
      return cell;
    }

    var status = document.createElement('span');
    status.className = 'package-latest ' +
      (latest ? 'package-latest-yes' : 'package-latest-no');
    status.textContent = latest ? '✔' : '✘';
    status.title = latest
      ? '已是最新'
      : '上游有更新（仓库最高版本 ' + pkg.latestVersion +
        '，上游当前版本 ' + upstreamVersion + '）';
    status.setAttribute('aria-label', latest ? '已是最新' : '上游有更新');
    cell.appendChild(status);
    cell.title = status.title;
    return cell;
  }

  function renderDownloadsCell(pkg) {
    var cell = document.createElement('td');
    cell.className = 'package-downloads-cell';

    if (!state.downloadsAvailable) {
      var missing = document.createElement('span');
      missing.className = 'package-missing';
      missing.textContent = '—';
      cell.appendChild(missing);
      cell.title = '下载统计暂不可用';
      cell.setAttribute('aria-label', '下载量：暂无数据');
      return cell;
    }

    var stats = state.downloads[pkg.name];
    var count = stats && typeof stats.downloads === 'number' ? stats.downloads : 0;
    var label = formatCount(count);
    var title = 'APT 完成下载 ' + label + ' 次';

    if (stats && typeof stats.requests === 'number') {
      title += '；成功请求 ' + formatCount(stats.requests) + ' 次';
    }
    var range = downloadRange();
    if (range) title += '；统计范围 ' + range;

    var value = document.createElement('span');
    value.className = 'package-downloads';
    value.textContent = label;
    value.title = title;

    cell.appendChild(value);
    cell.title = title;
    cell.setAttribute('aria-label', '下载量：' + label + ' 次');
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

  function renderDownloadsDate() {
    if (!downloadsUpdatedEl) return;
    if (!state.downloadsAvailable || !state.downloadsGenerated) {
      downloadsUpdatedEl.textContent = '暂无';
      return;
    }
    downloadsUpdatedEl.textContent = formatDate(state.downloadsGenerated);
    downloadsUpdatedEl.dateTime = state.downloadsGenerated;
  }

  function downloadTitle() {
    if (!state.downloadsAvailable) return '下载统计暂不可用';
    var title = '仅统计源站 APT 客户端完成的软件包下载';
    var range = downloadRange();
    if (range) title += '；统计范围 ' + range;
    return title;
  }

  function downloadRange() {
    if (!state.downloadsFirstDay || !state.downloadsLastDay) return '';
    return state.downloadsFirstDay + ' 至 ' + state.downloadsLastDay;
  }

  function applyPageMetadata() {
    var pageUrl = 'https://repo.debiancn.org/packages.html';
    var pageTitle = '软件包列表 - Debian 中文软件仓库';
    var description = 'Debian 中文社区软件仓库的软件包列表：查看各发行套件的版本、上游当前版本与 APT 下载量。';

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
    cell.colSpan = (state.suites.length || 2) + 4;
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

  function highestVersion(pkg) {
    var latest = null;
    for (var suite in pkg.versions) {
      if (!Object.prototype.hasOwnProperty.call(pkg.versions, suite)) continue;
      var versions = Object.keys(pkg.versions[suite]);
      for (var i = 0; i < versions.length; i++) {
        if (!latest || compareVersions(versions[i], latest) > 0) {
          latest = versions[i];
        }
      }
    }
    return latest;
  }

  function isLatestVersion(repoVersion, upstreamVersion) {
    if (!repoVersion || !upstreamVersion) return null;
    if (repoVersion === upstreamVersion) return true;

    var separators = ['-', '+', '~', '.'];
    var repoNoEpoch = stripEpoch(repoVersion);
    for (var i = 0; i < separators.length; i++) {
      if (repoNoEpoch.indexOf(upstreamVersion + separators[i]) === 0 &&
          compareVersions(repoVersion, upstreamVersion) >= 0) {
        return true;
      }
    }

    return compareVersions(stripDebianRevision(repoVersion), upstreamVersion) === 0;
  }

  function stripEpoch(version) {
    var value = String(version);
    var colon = value.indexOf(':');
    if (colon > 0 && /^\d+$/.test(value.slice(0, colon))) {
      return value.slice(colon + 1);
    }
    return value;
  }

  function stripDebianRevision(version) {
    var value = stripEpoch(version);
    var hyphen = value.lastIndexOf('-');
    if (hyphen >= 0) value = value.slice(0, hyphen);
    return value;
  }

  function compareVersions(a, b) {
    var left = splitVersion(a);
    var right = splitVersion(b);

    if (left.epoch !== right.epoch) {
      return left.epoch < right.epoch ? -1 : 1;
    }

    var upstream = compareVersionPart(left.upstream, right.upstream);
    if (upstream !== 0) return upstream;
    return compareVersionPart(left.revision, right.revision);
  }

  function splitVersion(version) {
    var value = String(version);
    var epoch = 0;
    var colon = value.indexOf(':');
    if (colon > 0 && /^\d+$/.test(value.slice(0, colon))) {
      epoch = parseInt(value.slice(0, colon), 10);
      value = value.slice(colon + 1);
    }

    var hyphen = value.lastIndexOf('-');
    var upstream = value;
    var revision = '';
    if (hyphen >= 0) {
      upstream = value.slice(0, hyphen);
      revision = value.slice(hyphen + 1);
    }

    return { epoch: epoch, upstream: upstream, revision: revision };
  }

  function compareVersionPart(a, b) {
    var i = 0;
    var j = 0;

    while (i < a.length || j < b.length) {
      var aNon = '';
      var bNon = '';
      while (i < a.length && !isDigit(a.charAt(i))) {
        aNon += a.charAt(i);
        i++;
      }
      while (j < b.length && !isDigit(b.charAt(j))) {
        bNon += b.charAt(j);
        j++;
      }

      var nonDigit = compareNonDigit(aNon, bNon);
      if (nonDigit !== 0) return nonDigit;

      var aNum = '';
      var bNum = '';
      while (i < a.length && isDigit(a.charAt(i))) {
        aNum += a.charAt(i);
        i++;
      }
      while (j < b.length && isDigit(b.charAt(j))) {
        bNum += b.charAt(j);
        j++;
      }
      aNum = aNum.replace(/^0+/, '') || '0';
      bNum = bNum.replace(/^0+/, '') || '0';

      if (aNum.length !== bNum.length) {
        return aNum.length < bNum.length ? -1 : 1;
      }
      if (aNum !== bNum) return aNum < bNum ? -1 : 1;
    }

    return 0;
  }

  function compareNonDigit(a, b) {
    var length = Math.max(a.length, b.length);
    for (var i = 0; i < length; i++) {
      var aChar = i < a.length ? a.charAt(i) : '';
      var bChar = i < b.length ? b.charAt(i) : '';
      if (aChar === bChar) continue;

      var aOrder = charOrder(aChar);
      var bOrder = charOrder(bChar);
      if (aOrder !== bOrder) return aOrder < bOrder ? -1 : 1;
      return aChar < bChar ? -1 : 1;
    }
    return 0;
  }

  function charOrder(character) {
    if (character === '') return 0;
    if (character === '~') return -1;
    if (/[A-Za-z]/.test(character)) return character.charCodeAt(0);
    return character.charCodeAt(0) + 256;
  }

  function isDigit(character) {
    return character >= '0' && character <= '9';
  }

  function baseName(name) {
    return name.replace(/-(dbgsym|dbg)$/, '');
  }

  function formatDate(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return value;
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }

  function formatCount(value) {
    return Number(value).toLocaleString('zh-CN');
  }
})();
