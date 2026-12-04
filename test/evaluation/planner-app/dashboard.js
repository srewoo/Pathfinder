/* Behaviour for dashboard.html. State lives in window.__app for ground-truth checks. */
(function () {
  var NAMES = ['Alpha Site', 'Beta Portal', 'Gamma API', 'Delta Mobile', 'Epsilon Data', 'Zeta Billing',
    'Eta Search', 'Theta Infra', 'Iota Docs', 'Kappa Ads', 'Lambda Jobs', 'Mu Analytics', 'Nu Chat',
    'Xi Onboarding', 'Omicron Store', 'Pi Payments', 'Rho Auth', 'Sigma Edge', 'Tau Media', 'Upsilon CMS',
    'Phi Forms', 'Chi Export', 'Psi Alerts', 'Omega Admin', 'Legacy CRM', 'Old Intranet', 'Pilot Kiosk',
    'Atlas Maps', 'Nova Ledger', 'Vega Notify'];
  var OWNERS = ['Dana Ruiz', 'Sam Lee', 'Priya Nair', 'Tom Hart'];
  var ARCHIVED = { 'Legacy CRM': 1, 'Old Intranet': 1, 'Pilot Kiosk': 1 };

  var app = window.__app = {
    route: 'home',
    filter: 'all',
    query: '',
    settings: { emailNotifications: true, weeklyDigest: false, darkMode: false },
    settingsSaved: null,
    editing: null,
    projects: NAMES.map(function (n, i) {
      return { id: n.toLowerCase().replace(/\s+/g, '-'), name: n, owner: OWNERS[i % 4],
        status: ARCHIVED[n] ? 'archived' : 'active', visibility: 'private', template: 'blank' };
    }),
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function toast(msg) {
    var t = $('.Toast_root__e5f6'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 4000);
  }

  function renderRows() {
    var tbody = $('[data-view="projects"] tbody'); tbody.innerHTML = '';
    app.projects.filter(function (p) {
      return (app.filter === 'all' || p.status === app.filter) &&
        p.name.toLowerCase().indexOf(app.query.toLowerCase()) !== -1;
    }).forEach(function (p) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td><a class="css-lnk-5j" href="#project/' + p.id + '"></a></td><td></td><td><span class="sc-badge-6k"></span></td>' +
        '<td><button class="jss42 sc-ic-7l" title=""><i class="bi-pencil"></i>✎</button>' +
        '<button class="jss42 sc-ic-7l"><i class="bi-archive"></i>⌫</button>' +
        '<button class="jss42 sc-ic-7l"><i class="bi-three-dots"></i>⋯</button></td>';
      tr.querySelector('a').textContent = p.name;
      tr.children[1].textContent = p.owner;
      tr.querySelector('.sc-badge-6k').textContent = p.status;
      var btns = tr.querySelectorAll('button');
      btns[0].addEventListener('click', function () { openEdit(p); });
      btns[1].addEventListener('click', function () {
        p.status = p.status === 'archived' ? 'active' : 'archived';
        renderRows(); toast('Project "' + p.name + '" ' + (p.status === 'archived' ? 'archived' : 'restored'));
      });
      tbody.appendChild(tr);
    });
  }

  function route() {
    var h = location.hash.replace('#', '') || 'home';
    app.route = h;
    var view = h.indexOf('project/') === 0 ? 'project' : h;
    document.querySelectorAll('[data-view]').forEach(function (s) { s.hidden = s.getAttribute('data-view') !== view; });
    if (view === 'projects') renderRows();
    if (view === 'project') {
      var p = app.projects.find(function (x) { return 'project/' + x.id === h; });
      $('.sc-ttl-4e').textContent = p ? p.name : 'Not found';
    }
  }

  // ── Projects toolbar ──
  $('.sc-srch-1b').addEventListener('input', function (e) { app.query = e.target.value; renderRows(); });
  $('.sc-flt-2c').addEventListener('change', function (e) { app.filter = e.target.value; renderRows(); });

  // ── Create modal ──
  var create = $('[data-modal="create"]');
  var nameIn = $('.sc-in-7b', create);
  var submit = $('.sc-sub-1f', create);
  $('.sc-btn-3d.kXyZq').addEventListener('click', function () {
    nameIn.value = ''; $('.sc-ta-8c', create).value = ''; submit.disabled = true; create.hidden = false;
  });
  nameIn.addEventListener('input', function () { submit.disabled = nameIn.value.trim() === ''; });
  $('.sc-cnl-0e', create).addEventListener('click', function () { create.hidden = true; });
  submit.addEventListener('click', function () {
    var name = nameIn.value.trim();
    app.projects.unshift({ id: name.toLowerCase().replace(/\s+/g, '-'), name: name, owner: 'Dana Ruiz', status: 'active',
      visibility: $('input[name="vis"]:checked', create).value, template: $('.sc-tpl-9d', create).value });
    create.hidden = true; renderRows(); toast('Project "' + name + '" created');
  });

  // ── Edit modal ──
  var edit = $('[data-modal="edit"]');
  function openEdit(p) { app.editing = p; $('.sc-in-2g', edit).value = p.name; edit.hidden = false; }
  $('.sc-cnl-3h', edit).addEventListener('click', function () { edit.hidden = true; app.editing = null; });
  $('.sc-sv-4i', edit).addEventListener('click', function () {
    app.editing.name = $('.sc-in-2g', edit).value.trim(); edit.hidden = true;
    renderRows(); toast('Project updated'); app.editing = null;
  });

  // ── Settings ──
  document.querySelectorAll('[role="switch"]').forEach(function (sw) {
    function flip() {
      var on = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(on)); sw.textContent = on ? '◉' : '○';
      app.settings[sw.getAttribute('data-key')] = on;
    }
    sw.addEventListener('click', flip);
    sw.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } });
  });
  $('.sc-save-6a').addEventListener('click', function () {
    app.settingsSaved = JSON.parse(JSON.stringify(app.settings)); toast('Settings saved');
  });

  window.addEventListener('hashchange', route);
  route();
})();
