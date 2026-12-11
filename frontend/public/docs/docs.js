// FACE documentation - shared page chrome (top bar, library navigation,
// "On this page" links, footer). Pages stay readable without it.
// Keep DOCS_VERSION in step with the app stamp (frontend/src/App.jsx).
(function () {
  var DOCS_VERSION = 'v2.22 (V2612101)';
  var CREATOR = 'Claudio Alexander Valdez';

  var LIBRARY = [
    ['Start here', [
      ['index.html', 'Documentation home'],
      ['what-to-expect.html', 'What to expect'],
      ['how-to.html', 'How-to guide']
    ]],
    ['Reference', [
      ['excel-template.html', 'Excel template field guide'],
      ['fabric-engine-9-4.html', 'Fabric Engine 9.4 command guide'],
      ['deployment-checklist.html', 'Deployment checklist'],
      ['troubleshooting.html', 'Troubleshooting, FAQ & glossary']
    ]],
    ['About', [
      ['whats-new.html', "What's new"],
      ['feedback.html', 'Feedback'],
      ['terms.html', 'Terms of use'],
      ['privacy.html', 'Privacy & your data']
    ]]
  ];

  var page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) e.setAttribute(k, attrs[k]);
    if (html != null) e.innerHTML = html;
    return e;
  }

  // Top bar
  var top = el('header', { 'class': 'd-top' },
    '<span class="mark">F</span><span class="name">FACE<span>Documentation</span></span><span class="spacer"></span>');
  var printBtn = el('button', { type: 'button', title: 'Print this page or save it as a PDF' }, 'Print / save as PDF');
  printBtn.addEventListener('click', function () { window.print(); });
  top.appendChild(printBtn);
  top.appendChild(el('a', { href: '/' }, 'Open FACE'));
  document.body.insertBefore(top, document.body.firstChild);

  // Library navigation
  var nav = document.querySelector('.d-nav');
  if (nav) {
    var html = '';
    LIBRARY.forEach(function (g) {
      html += '<h4>' + g[0] + '</h4>';
      g[1].forEach(function (p) {
        html += '<a href="' + p[0] + '"' + (p[0] === page ? ' class="on" aria-current="page"' : '') + '>' + p[1] + '</a>';
      });
    });
    nav.innerHTML = html;
  }

  // "On this page" from the h2 headings
  var main = document.querySelector('.d-main');
  if (main) {
    var heads = main.querySelectorAll('h2');
    if (heads.length > 2) {
      var toc = el('div', { 'class': 'toc' }, '<b>On this page</b>');
      heads.forEach(function (h, i) {
        if (!h.id) h.id = 's' + (i + 1) + '-' + h.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        toc.appendChild(el('a', { href: '#' + h.id }, h.textContent));
      });
      var hero = main.querySelector('.d-hero');
      main.insertBefore(toc, hero ? hero.nextSibling : main.firstChild);
    }
    main.appendChild(el('div', { 'class': 'd-foot' },
      'FACE - Fabric Auto Configuration Engine ' + DOCS_VERSION + ' &middot; &copy; 2026 ' + CREATOR +
      ' &middot; Built with Claude (Anthropic) &middot; <a href="terms.html">Terms</a> &middot; <a href="privacy.html">Privacy</a>'));
  }
})();
