// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board, a filterable table, a
// per-protocol detail drawer with the model's own inputs and the protocol's
// farm plan. No network: every byte it shows is in data.js.
//
// The page recomputes every row from the snapshot figures with the same
// function main.ts runs, and checks the number board.json carries, so the
// page's code and the board's data are visibly the same arithmetic. The farm
// plan is the same derivation main.ts writes to board.json: category,
// chains, TVL, age, growth and implied value decide the action, the capital,
// the hold and every cost and time. No name is special-cased.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var WATCH = {};
  DATA.rows.forEach(function (r) { WATCH[r.slug] = true; });
  var state = { q: '', category: 'all', watch: false, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtInt(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtProb(p) {
    if (p === null || p === undefined || !isFinite(p)) return 'n/a';
    return Math.round(p * 100) + '%';
  }

  // The model in one function: fitted market cap times launch probability,
  // from the snapshot figures alone. The constants come from the data main.ts
  // wrote, so the page and the program can never drift apart.
  function launchGroup(category) {
    var c = category || '';
    if (c === 'RWA' || c === 'Risk Curators' || c === 'Onchain Capital Allocator' || c === 'Basis Trading') return 'vault';
    if (c === 'Liquid Staking' || c === 'Liquid Restaking' || c === 'Restaking' || c === 'Staking Pool' ||
        c === 'Restaked BTC' || c === 'Bridge' || c === 'Canonical Bridge' || c === 'Cross Chain Bridge') return 'stake_bridge';
    if (c === 'CEX' || c === 'CeDeFi' || c === 'Chain') return 'cex_chain';
    return 'reference';
  }
  function impliedOf(row) {
    var m = DATA.model;
    var fitted = Math.exp(m.fit_const + m.fit_slope * Math.log(row.tvl_usd));
    var zTvl = (Math.log(row.tvl_usd) - m.log_tvl_mean) / m.log_tvl_sd;
    var growth = Math.min(120, Math.max(-60, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d)) / 100;
    var zGrowth = (growth - m.growth_mean) / m.growth_sd;
    var group = launchGroup(row.category);
    var eta = m.logit_const + m.logit_z_log_tvl * zTvl + m.logit_z_growth * zGrowth;
    if (group === 'vault') eta += m.logit_vault;
    else if (group === 'stake_bridge') eta += m.logit_stake_bridge;
    else if (group === 'cex_chain') eta += m.logit_cex_chain;
    var cure = 1 / (1 + Math.exp(-eta));
    var age = row.age_days === null || row.age_days === undefined ? m.unknown_age_days : row.age_days;
    var survival = Math.exp(-Math.pow(m.lambda_per_day * age, m.weibull_k));
    var p = (cure * survival) / (1 - cure * (1 - survival));
    return { fitted: fitted, cure: cure, survival: survival, p: p, implied: Math.max(1, Math.round(fitted * p)) };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan, step by step. Same derivation as the program's: the
  // protocol's own category, chains, TVL, age, growth and implied value.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 1e9) return 500;
    if (p.tvl_usd >= 25e7) return 250;
    if (p.tvl_usd >= 1e8) return 150;
    if (p.tvl_usd >= 5e7) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 45;
    if (age < 90) return 90;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function coreAction(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('credit') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' as collateral and leave the borrow line open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('amm') >= 0 || c.indexOf('swap') >= 0 || c.indexOf('liquidity manager') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + "'s deepest pool on " + chain + ' and keep the LP receipt.';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('leveraged') >= 0) return 'Deposit $' + capital + " into " + name + "'s highest-yield vault on " + chain + ' and hold the vault shares.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('vault') >= 0 || c.indexOf('rwa') >= 0 || c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy live.';
    if (c.indexOf('stak') >= 0) return 'Stake $' + capital + " of the chain's staking asset through " + name + ' and keep the staking receipt.';
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) return 'Route $' + capital + ' of monthly spending through ' + name + ' on ' + chain + '.';
    if (c.indexOf('index') >= 0) return 'Buy $' + capital + ' of the ' + name + ' index on ' + chain + ' and hold the index tokens.';
    if (c.indexOf('governance') >= 0) return 'Lock $' + capital + ' of voting power through ' + name + ' and vote on one proposal.';
    if (c.indexOf('chain') >= 0 || c.indexOf('bridge') >= 0) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function repeatAction(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('credit') >= 0) return 'Borrow a small amount against the collateral and repay it within the week to register borrowing activity.';
    if (c.indexOf('dex') >= 0 || c.indexOf('amm') >= 0 || c.indexOf('swap') >= 0 || c.indexOf('liquidity manager') >= 0) return 'Route one swap a week through the pool so the position keeps earning fees.';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('leveraged') >= 0) return 'Harvest or compound the yield once a week instead of leaving it idle.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('vault') >= 0 || c.indexOf('rwa') >= 0 || c.indexOf('basis') >= 0) return "Read the vault's monthly allocation report and keep the shares while the mandate stays the same.";
    if (c.indexOf('stable') >= 0) return 'Hold the stable asset through one full redemption cycle to prove the peg.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0) return 'Close and reopen the hedge each week so the position stays active without growing.';
    if (c.indexOf('prediction') >= 0) return 'Settle one market a week and keep the position history on record.';
    if (c.indexOf('insurance') >= 0) return 'Renew the cover before it lapses and keep the policy receipt.';
    if (c.indexOf('stak') >= 0) return 'Restake or compound the staking rewards every week.';
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) return 'Keep the spending on one card so the monthly volume is countable.';
    if (c.indexOf('index') >= 0) return 'Rebalance the index holding once a month and keep the receipt.';
    if (c.indexOf('governance') >= 0) return 'Vote on one new proposal each week to keep the voting record active.';
    return "Use the protocol's core function once a week and keep the receipts.";
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = capital >= 250 ? 8 : 4;
    var share = (capital / Math.max(1, p.implied_value_usd)) * 100;
    var shareText = share < 0.01 ? 'under 0.01%' : share.toFixed(2) + '%';
    var growth = p.change_7d === null || p.change_7d === undefined ? null : p.change_7d;
    var growthNote = growth === null ? '' : growth >= 0 ? ' TVL rose ' + growth.toFixed(1) + '% over the last 7 days.' : ' TVL fell ' + Math.abs(growth).toFixed(1) + '% over the last 7 days; the position is sized for the dip.';
    var secondChain = p.chains && p.chains.length > 1 ? ' Do the same once on ' + p.chains[1] + ' so the farm covers two chains.' : '';
    var ageNote = p.age_days === null || p.age_days === undefined ? ' (the listing date is unrecorded, so the window is set conservatively)' : p.age_days < 90 ? ' (the protocol is only ' + p.age_days + ' days old, so the window is longer)' : '';
    return [
      { text: 'Open a fresh wallet for ' + p.name + ' on ' + chain + ', fund it with exactly $' + capital + ' plus gas, and keep its seed phrase offline.', cost: 'about $3 of gas for the first transaction', time: '5 minutes' },
      { text: coreAction(p, capital, chain), cost: '$' + capital + ' of capital and about $' + gas + ' of gas', time: '15 minutes to set up' },
      { text: repeatAction(p) + growthNote + secondChain, cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'At a $' + fmtInt(p.implied_value_usd) + ' implied value and a ' + Math.round(p.p_launch * 100) + '% modelled launch chance, a $' + capital + ' position is ' + shareText + ' of the implied value; keep this wallet at or below that size so no single wallet dominates your farm.', cost: 'no extra capital', time: '5 minutes to check' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot' + ageNote + '.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: "Before you withdraw, open " + p.name + "'s own points or rewards page and claim only from the link it publishes; write the wallet, the dates and every transaction in a farm log.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' }
    ].map(stepText);
  }

  function parseHash() {
    var h = location.hash.slice(1);
    var pairs = h ? h.split('&') : [];
    pairs.forEach(function (pair) {
      var kv = pair.split('=');
      var key = kv[0];
      var value = decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
      if (key === 'q') state.q = value;
      if (key === 'category') state.category = value;
      if (key === 'tab') state.tab = value;
      if (key === 'sort') state.sort = value;
      if (key === 'watch') state.watch = value === '1';
      if (key === 'p') state.selected = value || null;
    });
  }
  function writeHash() {
    var parts = [];
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.category !== 'all') parts.push('category=' + encodeURIComponent(state.category));
    if (state.watch) parts.push('watch=1');
    if (state.tab !== 'pre-token') parts.push('tab=' + state.tab);
    if (state.sort !== 'implied') parts.push('sort=' + state.sort);
    if (state.selected) parts.push('p=' + encodeURIComponent(state.selected));
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }

  var SORTS = {
    implied: function (a, b) { return (a.implied_value_usd ?? a.mcap_usd ?? 0) - (b.implied_value_usd ?? b.mcap_usd ?? 0); },
    name: function (a, b) { return a.name.localeCompare(b.name); },
    tvl: function (a, b) { return a.tvl_usd - b.tvl_usd; },
    growth: function (a, b) { return (a.change_7d || 0) - (b.change_7d || 0); },
    age: function (a, b) { return (a.age_days === null ? 1e9 : a.age_days) - (b.age_days === null ? 1e9 : b.age_days); },
    prob: function (a, b) { return a.p_launch - b.p_launch; }
  };

  function filteredRows() {
    var pool = state.tab === 'live' ? DATA.live : DATA.rows;
    var q = state.q.trim().toLowerCase();
    var rows = pool.filter(function (r) {
      if (state.tab === 'pre-token' && state.watch && !WATCH[r.slug]) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return q.split(/\s+/).every(function (term) { return hay.indexOf(term) >= 0; });
    });
    var fn = SORTS[state.sort] || SORTS.implied;
    return rows.slice().sort(function (a, b) { return fn(a, b) * state.dir; });
  }

  function renderHead() {
    var m = DATA.meta;
    var top = el('div', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'snapshot: ', el('b', null, m.as_of)),
        el('span', null, 'watchlist: ', el('b', null, String(m.watchlist_size))),
        el('span', null, 'model: ', el('b', null, m.model)),
        el('span', null, 'top implied: ', el('b', null, fmtUsd(DATA.rows[0].implied_value_usd)))));
    var stats = el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('span', null, 'pre-token rows'), el('b', null, String(DATA.rows.length))),
      el('div', { class: 'stat' }, el('span', null, 'top implied value'), el('b', null, fmtUsd(DATA.rows[0].implied_value_usd))),
      el('div', { class: 'stat' }, el('span', null, 'median implied value'), el('b', null, fmtUsd(DATA.rows[Math.floor(DATA.rows.length / 2)].implied_value_usd))),
      el('div', { class: 'stat' }, el('span', null, 'live tokens set aside'), el('b', null, String(DATA.live.length))));
    var lede = el('div', { class: 'lede' },
      el('h1', null, 'Which protocols are still to launch a token — and how big would it be?'),
      el('p', null, 'Every row is a pre-token protocol from the snapshot of ' + m.as_of + ', ranked by its ',
        el('b', null, 'implied value'), ': the market cap the snapshot figures would fit, times the chance it ever launches. ',
        'Open a row for the workings and a concrete farm plan with costs and time.'),
      stats);
    var controls = el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q' }, 'Search name, slug, category or chain'),
        el('input', { id: 'q', type: 'search', value: state.q, placeholder: 'usdd, lending, ethereum', autocomplete: 'off' })),
      el('div', { class: 'field' }, el('label', { for: 'cat' }, 'Category'),
        el('select', { id: 'cat' },
          el('option', { value: 'all' }, 'All categories'),
          DATA.meta.categories.map(function (c) { return el('option', { value: c }, c); }))),
      el('label', { class: 'check' }, el('input', { id: 'watch', type: 'checkbox' }), 'Watchlist only'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Which rows' },
        el('button', { id: 'tab-pre', type: 'button', 'aria-pressed': String(state.tab === 'pre-token') }, 'Pre-token'),
        el('button', { id: 'tab-live', type: 'button', 'aria-pressed': String(state.tab === 'live') }, 'Live tokens')),
      el('span', { class: 'count', id: 'count' }));
    var panel = el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null,
            el('th', null, 'Rank'),
            el('th', null, headerButton('Protocol', 'name')),
            el('th', null, headerButton('TVL', 'tvl')),
            el('th', null, headerButton('7d', 'growth')),
            el('th', null, headerButton('Age', 'age')),
            el('th', null, headerButton('Launch chance', 'prob')),
            el('th', null, headerButton(state.tab === 'live' ? 'Market cap' : 'Implied value', 'implied')))),
          el('tbody', { id: 'tbody' }))),
      el('div', { class: 'empty', id: 'empty', hidden: true },
        el('h2', null, 'No rows match'),
        el('p', null, 'Clear the search or the category filter to see the board again.'),
        el('button', { class: 'button primary', type: 'button', onclick: function () { state.q = ''; state.category = 'all'; state.watch = false; render(); } }, 'Clear filters')));

    function headerButton(label, key) {
      var arrow = state.sort === key ? (state.dir === -1 ? ' ↓' : ' ↑') : '';
      var b = el('button', { type: 'button', 'aria-label': 'Sort by ' + label, onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = -1; }
        writeHash();
        render();
      } }, label + arrow);
      return b;
    }

    var model = el('section', { class: 'panel model', 'aria-label': 'The model' },
      el('h2', null, 'The model, in the open'),
      el('p', { class: 'sub' }, 'A fitted market cap, times a launch chance. The fit is from the snapshot\'s own numbers — TVL, 7-day growth and days with no token — and nothing else.'),
      el('div', { class: 'formula' },
        'implied value  =  fitted market cap  ×  P(launch)\n',
        el('b', null, 'fitted market cap'), '  =  exp(6.9646 + 0.5223 · ln(TVL))\n',
        'P(launch)  =  cure × survival / (1 − cure × (1 − survival))\n',
        'cure  =  logistic(2.2287 + 0.2473 · z_logTVL − 0.4384 · z_growth\n',
        '        − 1.7047 · vault  − 1.4032 · stake-or-bridge  − 2.9585 · CEX-or-chain)\n',
        'survival  =  exp(−(0.002305 · age)^0.538)'),
      el('dl', null,
        el('div', null, el('dt', null, 'Leave-one-out error (median)'), el('dd', null, '3.40×')),
        el('div', null, el('dt', null, 'Walk-forward error'), el('dd', null, '3.08–3.16×')),
        el('div', null, el('dt', null, 'Starter, same measures (LOO / walk-forward)'), el('dd', null, '5.11× / 5.24×')),
        el('div', null, el('dt', null, 'Rank correlation (Spearman)'), el('dd', null, '≈ 0.40'))),
      el('p', { class: 'sub' }, 'A vault, a stake-or-bridge protocol and a CEX or chain launch less often than the reference group, all else equal. No protocol is named in the model; the row\'s own figures decide its place.'));
    var foot = el('p', { class: 'foot' }, 'The page recomputes every implied value from the row\'s own TVL, growth, age and category, and the detail view shows that check next to the number board.json carries. TVL, growth and age come from the snapshot of ' + m.as_of + '. Implied value is a model estimate, not a forecast and not a promise that any token will launch.');
    var dialog = el('dialog', { class: 'detail', id: 'detail' });
    app.appendChild(el('div', { class: 'shell' }, top, lede, controls, panel, model, foot, dialog));
  }

  function renderRows() {
    var tbody = document.getElementById('tbody');
    var empty = document.getElementById('empty');
    var count = document.getElementById('count');
    var rows = filteredRows();
    count.textContent = rows.length + ' row' + (rows.length === 1 ? '' : 's');
    empty.hidden = rows.length > 0;
    tbody.textContent = '';
    rows.forEach(function (r) {
      var tr = el('tr', { 'data-selected': String(state.selected === r.slug), onclick: function () { select(r.slug); } });
      var num = el('td', { class: 'num' }, String(r.rank));
      var name = el('td', null,
        el('span', { class: 'name' },
          el('b', null, r.name),
          el('span', { class: 'sub' }, r.slug + (r.category ? ' · ' + r.category : '') + (r.chains && r.chains.length ? ' · ' + r.chains.join(', ') : '')),
          WATCH[r.slug] ? el('span', { class: 'watch' }, 'WATCHLIST') : null));
      var tvl = el('td', { class: 'num' }, fmtUsd(r.tvl_usd));
      var growth = el('td', { class: 'num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : '') }, fmtPct(r.change_7d));
      var age = el('td', { class: 'num' }, fmtAge(r.age_days));
      var prob = el('td', { class: 'num' }, fmtProb(r.p_launch));
      var top = DATA.rows[0].implied_value_usd;
      var bar = el('span', { class: 'bar' }, el('i', { style: 'width:' + Math.max(1, Math.round((r.implied_value_usd / top) * 100)) + '%;' }));
      var implied = el('td', { class: 'num' }, el('span', { class: 'implied' }, fmtUsd(r.implied_value_usd), bar));
      tr.appendChild(num); tr.appendChild(name); tr.appendChild(tvl); tr.appendChild(growth);
      tr.appendChild(age); tr.appendChild(prob); tr.appendChild(implied);
      tbody.appendChild(tr);
    });
  }

  function renderLive() {
    var tbody = document.getElementById('tbody');
    var empty = document.getElementById('empty');
    var count = document.getElementById('count');
    var rows = filteredRows();
    count.textContent = rows.length + ' live token' + (rows.length === 1 ? '' : 's');
    empty.hidden = rows.length > 0;
    tbody.textContent = '';
    rows.forEach(function (r) {
      var tr = el('tr', { onclick: function () { select(r.slug); } });
      tr.appendChild(el('td', { class: 'num' }, '—'));
      tr.appendChild(el('td', null,
        el('span', { class: 'name' },
          el('b', null, r.name),
          el('span', { class: 'sub' }, r.slug + (r.category ? ' · ' + r.category : '') + (r.chains && r.chains.length ? ' · ' + r.chains.join(', ') : '')),
          el('span', { class: 'status live' }, 'live token'))));
      tr.appendChild(el('td', { class: 'num' }, fmtUsd(r.tvl_usd)));
      tr.appendChild(el('td', { class: 'num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : '') }, fmtPct(r.change_7d)));
      tr.appendChild(el('td', { class: 'num' }, fmtAge(r.age_days)));
      tr.appendChild(el('td', { class: 'num' }, '—'));
      tr.appendChild(el('td', { class: 'num' }, fmtUsd(r.mcap_usd)));
      tbody.appendChild(tr);
    });
  }

  function select(slug) {
    state.selected = slug;
    writeHash();
    renderRows();
    var dialog = document.getElementById('detail');
    var row = DATA.rows.find(function (r) { return r.slug === slug; }) || DATA.live.find(function (r) { return r.slug === slug; });
    if (!row) return;
    var steps = farmSteps(row);
    var check = impliedOf(row);
    var ok = check.implied === row.implied_value_usd;
    dialog.textContent = '';
    var live = row.mcap_usd !== null && row.mcap_usd !== undefined;
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub' }, live ? 'LIVE TOKEN' : 'RANK #' + row.rank + (WATCH[row.slug] ? ' · WATCHLIST' : '')),
        el('h2', null, row.name),
        el('p', { class: 'sub' }, row.slug + (row.category ? ' · ' + row.category : '') + (row.chains && row.chains.length ? ' · ' + row.chains.join(', ') : ''))),
      el('button', { class: 'close', type: 'button', onclick: function () { dialog.close(); } }, 'Close ✕')));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', null, 'The workings'),
      el('div', { class: 'equation' },
        el('div', null, el('span', null, 'TVL'), el('b', null, fmtUsd(row.tvl_usd))),
        el('div', null, el('span', null, '7-day growth'), el('b', null, fmtPct(row.change_7d))),
        el('div', null, el('span', null, 'Age'), el('b', null, fmtAge(row.age_days))),
        el('div', null, el('span', null, 'Fitted market cap'), el('b', null, fmtUsd(check.fitted))),
        el('div', null, el('span', null, 'Chance it ever launches'), el('b', null, fmtProb(check.p))),
        el('div', { class: 'total' }, el('span', null, live ? 'Live market cap' : 'Implied value'), el('b', null, fmtUsd(live ? row.mcap_usd : row.implied_value_usd))),
        el('p', { class: 'sub' }, live
          ? 'This protocol already has a token, so it is set aside from the ranking; the live market cap stands where an implied value would.'
          : 'Recomputed from this row\'s own figures: ' + fmtUsd(check.implied) + ' — ' + (ok ? 'matches the board.' : 'does not match the board (' + fmtUsd(row.implied_value_usd) + ').')))));
    if (!live) {
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', null, 'Farm plan — concrete, costed, timed'),
        el('ol', { class: 'steps' }, steps.map(function (s) { return el('li', null, s); }))));
    }
    dialog.showModal();
    dialog.addEventListener('close', function onClose() {
      dialog.removeEventListener('close', onClose);
      state.selected = null;
      writeHash();
      renderRows();
    }, { once: true });
  }

  function render() {
    app.setAttribute('aria-busy', 'true');
    app.textContent = '';
    renderHead();
    var q = document.getElementById('q');
    var cat = document.getElementById('cat');
    var watch = document.getElementById('watch');
    var tabPre = document.getElementById('tab-pre');
    var tabLive = document.getElementById('tab-live');
    q.value = state.q;
    cat.value = state.category;
    watch.checked = state.watch;
    tabPre.setAttribute('aria-pressed', String(state.tab === 'pre-token'));
    tabLive.setAttribute('aria-pressed', String(state.tab === 'live'));
    q.addEventListener('input', function () { state.q = q.value; writeHash(); renderRows(); });
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); renderRows(); });
    watch.addEventListener('change', function () { state.watch = watch.checked; writeHash(); renderRows(); });
    tabPre.addEventListener('click', function () { state.tab = 'pre-token'; writeHash(); render(); });
    tabLive.addEventListener('click', function () { state.tab = 'live'; writeHash(); render(); });
    if (state.tab === 'live') renderLive(); else renderRows();
    app.setAttribute('aria-busy', 'false');
    if (state.selected) {
      var slug = state.selected;
      state.selected = null;
      select(slug);
    }
  }

  parseHash();
  render();
})();
