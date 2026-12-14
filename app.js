/* UI for the Agora pricing calculator. All math lives in pricing.js. */
(function () {
    'use strict';

    const P = window.AgoraPricing;
    const { PRICING, TIERS, TIER_KEYS, TIER_BY_KEY, RESOLUTIONS } = P;
    const STORAGE_KEY = 'agoraPricingCalc.v2';          // current draft (restored on refresh)
    const QUOTES_KEY = 'agoraPricingCalc.quotes';        // saved customer quotes, keyed by name
    const $ = (sel, el) => (el || document).querySelector(sel);
    const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));

    let state = loadState();
    let period = 'session';
    let model = P.compute(effectiveState(state));

    // ------------------------------------------------------------------
    // Formatting helpers
    // ------------------------------------------------------------------
    const money = v => '$' + (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rate = v => '$' + Number(v).toFixed(2);
    const num = v => Math.round(Number(v) || 0).toLocaleString('en-US');
    const pct = v => (Math.round((Number(v) || 0) * 10) / 10) + '%';
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const tierBadge = key => key ? `<span class="tier tier-${key}">${TIER_BY_KEY[key].label}</span>` : '<span class="tier tier-none">n/a</span>';
    const PERIOD_LABEL = { session: 'per session', month: 'per month', year: 'per year' };

    // ------------------------------------------------------------------
    // State persistence (localStorage + share link)
    // ------------------------------------------------------------------
    function loadState() {
        const fromHash = readHash();
        if (fromHash) {
            // Drop the hash so later edits (saved to localStorage) aren't overwritten on reload.
            history.replaceState(null, '', location.pathname + location.search);
            return P.mergeState(P.DEFAULT_STATE, fromHash);
        }
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
            if (saved) return P.mergeState(P.DEFAULT_STATE, saved);
        } catch (e) { /* ignore */ }
        return migrateLegacy(P.clone(P.DEFAULT_STATE));
    }

    // Carry over volume tiers saved by the previous version of the calculator.
    function migrateLegacy(s) {
        try {
            const rtc = JSON.parse(localStorage.getItem('tieredDiscounts'));
            if (rtc && Array.isArray(rtc.tiers)) {
                s.adv.rtcTierCfg = { tiers: rtc.tiers, discounts: Object.assign(P.defaultTierCfg().discounts, rtc.discounts) };
                if (rtc.sessionsPerMonth) s.sessions = rtc.sessionsPerMonth;
            }
            const bs = JSON.parse(localStorage.getItem('bsTieredDiscounts'));
            if (bs && Array.isArray(bs.tiers)) {
                s.adv.bsTierCfg = { tiers: bs.tiers, discounts: Object.assign(P.defaultTierCfg().discounts, bs.discounts) };
            }
        } catch (e) { /* ignore */ }
        return s;
    }

    function readHash() {
        const m = location.hash.match(/[#&]s=([^&]+)/);
        if (!m) return null;
        try { return JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1]))))); }
        catch (e) { return null; }
    }
    function shareUrl() {
        const enc = encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(state)))));
        return location.href.split('#')[0] + '#s=' + enc;
    }
    let saveTimer = null;
    function persist() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
                localStorage.setItem(STORAGE_KEY + '.open', openQuoteKey || '');
            } catch (e) { /* ignore */ }
        }, 200);
    }

    // Quick-estimate mode only uses hosts, audience, duration and one discount.
    // Full-calculator settings stay in state (so switching back restores them)
    // but are ignored here.
    function effectiveState(s) {
        if (s.mode !== 'simple') return s;
        return Object.assign({}, s, {
            sessions: 1, screenshare: false, lowStream: 'none',
            ains: false, cloudRecording: false, webRecording: false, stt: false, translation: false,
            // The single quick-estimate discount applies to Media Gateway too.
            discounts: { rtc: s.discounts.rtc, recording: 0, services: 0, mg: s.discounts.rtc },
            adv: Object.assign({}, s.adv, { enabled: false })
        });
    }

    // ------------------------------------------------------------------
    // Saved customer quotes (browser localStorage)
    // ------------------------------------------------------------------
    function readQuotes() {
        try { return JSON.parse(localStorage.getItem(QUOTES_KEY)) || {}; } catch (e) { return {}; }
    }
    function writeQuotes(q) {
        try { localStorage.setItem(QUOTES_KEY, JSON.stringify(q)); return true; } catch (e) { return false; }
    }
    const quoteKey = name => String(name || '').trim().toLowerCase();
    const stateJson = s => JSON.stringify(s);
    let openQuoteKey = null;  // key of the saved quote the current draft came from

    function renderQuoteList() {
        const quotes = readQuotes();
        const keys = Object.keys(quotes).sort((a, b) => quotes[a].state.customer.localeCompare(quotes[b].state.customer));
        const sel = $('#saved-quotes');
        sel.innerHTML = `<option value="">${keys.length ? 'Open a saved quote… (' + keys.length + ')' : 'No saved quotes yet'}</option>` +
            keys.map(k => `<option value="${esc(k)}">${esc(quotes[k].state.customer)} · ${new Date(quotes[k].savedAt).toLocaleDateString()}</option>`).join('');
        sel.disabled = keys.length === 0;
        sel.value = openQuoteKey && quotes[openQuoteKey] ? openQuoteKey : '';
        $('#delete-quote-btn').disabled = !sel.value;
    }
    function updateQuoteStatus() {
        const el = $('#quote-status');
        const q = openQuoteKey ? readQuotes()[openQuoteKey] : null;
        if (!q) { el.textContent = state.customer.trim() ? 'Not saved yet' : ''; el.classList.remove('dirty'); return; }
        const dirty = stateJson(q.state) !== stateJson(state) || quoteKey(state.customer) !== openQuoteKey;
        el.textContent = dirty ? 'Unsaved changes' : 'Saved ' + new Date(q.savedAt).toLocaleString();
        el.classList.toggle('dirty', dirty);
    }
    function saveQuote() {
        const name = state.customer.trim();
        if (!name) { toast('Enter a customer name first'); $('[data-bind="customer"]').focus(); return; }
        const quotes = readQuotes();
        const key = quoteKey(name);
        const existed = !!quotes[key];
        state.customer = name;
        quotes[key] = { state: P.clone(state), savedAt: new Date().toISOString() };
        if (!writeQuotes(quotes)) { toast('Could not save (browser storage full or blocked)'); return; }
        openQuoteKey = key;
        renderQuoteList();
        updateQuoteStatus();
        toast(existed ? 'Quote updated' : 'Quote saved');
    }
    function loadQuote(key) {
        const q = readQuotes()[key];
        if (!q) return;
        state = P.mergeState(P.DEFAULT_STATE, q.state);
        openQuoteKey = key;
        renderHosts();
        applyStateToForm();
        renderQuoteList();
        recalc();
    }
    function deleteQuote() {
        const key = $('#saved-quotes').value;
        const quotes = readQuotes();
        if (!key || !quotes[key]) return;
        if (!confirm('Delete the saved quote for "' + quotes[key].state.customer + '"?')) return;
        delete quotes[key];
        writeQuotes(quotes);
        if (openQuoteKey === key) openQuoteKey = null;
        renderQuoteList();
        updateQuoteStatus();
        toast('Quote deleted');
    }
    function newQuote() {
        const q = openQuoteKey ? readQuotes()[openQuoteKey] : null;
        const dirty = q ? stateJson(q.state) !== stateJson(state) : !!state.customer.trim();
        if (dirty && !confirm('Start a new quote? Unsaved changes to the current one will be lost.')) return;
        const mode = state.mode;
        state = P.clone(P.DEFAULT_STATE);
        state.mode = mode;
        openQuoteKey = null;
        renderHosts();
        applyStateToForm();
        renderQuoteList();
        recalc();
    }

    // ------------------------------------------------------------------
    // Generic data binding: <input data-bind="path.to.value">
    // ------------------------------------------------------------------
    function getPath(obj, path) {
        return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
    }
    function setPath(obj, path, value) {
        const keys = path.split('.');
        let o = obj;
        for (let i = 0; i < keys.length - 1; i++) {
            if (o[keys[i]] == null) o[keys[i]] = /^\d+$/.test(keys[i + 1]) ? [] : {};
            o = o[keys[i]];
        }
        o[keys[keys.length - 1]] = value;
    }
    function readValue(el) {
        if (el.type === 'checkbox') return el.checked;
        if (el.type === 'radio') return el.checked ? el.value : undefined;
        if (el.type === 'number') {
            if (el.value === '') return 0;
            const v = Number(el.value);
            return isFinite(v) ? v : 0;
        }
        return el.value;
    }
    function applyStateToForm(root) {
        $$('[data-mg]', root).forEach(el => { el.checked = state.mediaGateway === el.dataset.mg; });
        $$('[data-bind]', root).forEach(el => {
            const v = getPath(state, el.dataset.bind);
            if (el.type === 'checkbox') el.checked = !!v;
            else if (el.type === 'radio') el.checked = (el.value === String(v));
            else el.value = (v === undefined || v === null) ? '' : v;
        });
    }
    // Expression syntax: "a.b", "!a.b", "a=v", "a!=v", joined with "&&"
    function evalExpr(expr) {
        return expr.split('&&').every(part => {
            part = part.trim();
            let m;
            if ((m = part.match(/^(.+?)!=(.*)$/))) return String(getPath(state, m[1])) !== m[2];
            if ((m = part.match(/^(.+?)=(.*)$/))) return String(getPath(state, m[1])) === m[2];
            if (part[0] === '!') return !getPath(state, part.slice(1));
            return !!getPath(state, part);
        });
    }
    function updateConditionals() {
        $$('[data-show]').forEach(el => { el.hidden = !evalExpr(el.dataset.show); });
        $$('[data-disable]').forEach(el => { el.disabled = evalExpr(el.dataset.disable); });
    }

    // ------------------------------------------------------------------
    // Static UI setup
    // ------------------------------------------------------------------
    function resOptions(keys) {
        return keys.map(k => `<option value="${k}">${RESOLUTIONS[k].label} (${RESOLUTIONS[k].w}×${RESOLUTIONS[k].h})</option>`).join('');
    }
    const HOST_RES = ['120p', '180p', '360p', '480p', '540p', '720p', '1080p', '1440p', '4k'];
    const LOW_RES = ['120p', '180p', '360p'];

    const PRESETS = [
        { label: '1:1 video call', s: { hosts: ['720p', '720p'], audience: 0, duration: 30 } },
        { label: 'Group call (6)', s: { hosts: Array(6).fill('720p'), audience: 0, lowStream: 'all', lowStreamRes: '180p', duration: 45 } },
        { label: 'Webinar', s: { hosts: ['1080p', '720p'], audience: 500, audienceMode: 'bs', screenshare: true, screenshareRes: '1080p', cloudRecording: true, duration: 60 } },
        { label: 'Live shopping', s: { hosts: ['1080p'], audience: 2000, audienceMode: 'bs', duration: 90 } },
        { label: 'Online class', s: { hosts: ['720p'], audience: 30, audienceMode: 'ils', screenshare: true, screenshareRes: '1080p', cloudRecording: true, duration: 50 } },
        { label: 'Captioned town hall', s: { hosts: ['1080p', '1080p'], audience: 1000, audienceMode: 'bs', stt: true, sttUnmutedPct: 100, translation: true, translationLanguages: 2, duration: 60 } }
    ];
    // Scenario fields reset by presets / "Reset scenario" (discounts & sessions are kept).
    const SCENARIO_KEYS = ['hosts', 'audience', 'audienceMode', 'lowStream', 'lowStreamRes', 'duration', 'screenshare', 'screenshareRes',
        'ains', 'cloudRecording', 'webRecording', 'webRes', 'stt', 'sttLanguages', 'sttUnmutedPct', 'translation', 'translationLanguages'];

    function applyScenario(overrides) {
        SCENARIO_KEYS.forEach(k => { state[k] = P.clone(P.DEFAULT_STATE[k]); });
        Object.assign(state, P.clone(overrides));
        renderHosts();
        applyStateToForm();
        recalc();
    }

    function setupStatic() {
        $('#verified-date').textContent = PRICING.verified;
        $('#source-link').href = PRICING.sourceUrl;
        $$('[data-bind="screenshareRes"]').forEach(el => { el.innerHTML = resOptions(HOST_RES); });
        $$('[data-bind="lowStreamRes"]').forEach(el => { el.innerHTML = resOptions(LOW_RES); });
        $('#mg-res').innerHTML = '<option value="audio">Audio only</option>' + resOptions(HOST_RES);
        $$('[data-price-mg]').forEach(el => { el.textContent = rate(PRICING.mediaGateway[el.dataset.priceMg]) + '/1k min'; });
        $$('[data-price]').forEach(el => { el.textContent = rate(PRICING[el.dataset.price]) + '/1k min' + (el.dataset.price === 'translation' ? ' per language' : ''); });

        $('#presets').innerHTML = PRESETS.map((p, i) => `<button type="button" class="chip" data-preset="${i}">${esc(p.label)}</button>`).join('');
        $('#presets').addEventListener('click', e => {
            const b = e.target.closest('[data-preset]');
            if (b) applyScenario(PRESETS[+b.dataset.preset].s);
        });
        $('#reset-btn').onclick = () => applyScenario({});
        $('#save-quote-btn').onclick = saveQuote;
        $('#new-quote-btn').onclick = newQuote;
        $('#delete-quote-btn').onclick = deleteQuote;
        $('#saved-quotes').addEventListener('change', e => {
            e.stopPropagation();
            if (e.target.value) loadQuote(e.target.value);
        });

        // Flat discount table
        $('#flat-discount-table tbody').innerHTML = TIERS.map(t => `
            <tr><td>${tierBadge(t.key)}</td>
            <td><input type="number" min="0" max="100" data-bind="adv.rtc.${t.key}" /> <small>base ${rate(PRICING.rtc[t.key])}</small></td>
            <td><input type="number" min="0" max="100" data-bind="adv.bs.${t.key}" /> <small>base ${rate(PRICING.bs[t.key])}</small></td></tr>`).join('');
        // Recording discount table
        $('#recording-discount-table tbody').innerHTML =
            TIERS.map(t => `<tr><td>Cloud Recording</td><td>${tierBadge(t.key)}</td><td>${rate(PRICING.cloudRecording[t.key])}</td>
                <td><input type="number" min="0" max="100" data-bind="adv.cloud.${t.key}" /></td></tr>`).join('') +
            Object.keys(PRICING.webRecording).map(r => `<tr><td>Web Page Recording</td><td>${tierBadge(r === '1080p' ? 'fullhd' : 'hd')} ${r}</td>
                <td>${rate(PRICING.webRecording[r])}</td><td><input type="number" min="0" max="100" data-bind="adv.web.${r}" /></td></tr>`).join('');

        // Tier legend
        $('#tier-legend').innerHTML = TIERS.map(t => {
            const range = t.key === 'audio' ? 'no video' : t.maxPx === Infinity ? '> 3,686,400 px' : '≤ ' + num(t.maxPx) + ' px';
            return `<span>${tierBadge(t.key)} ${range}</span>`;
        }).join('');

        // Buttons
        $('#add-host-btn').onclick = () => { state.hosts.push(state.hosts[state.hosts.length - 1] || '720p'); renderHosts(); recalc(); };
        $('#open-advanced-btn').onclick = () => { renderTierEditors(); openPopup('advanced-popup'); };
        $('#disable-advanced-btn').onclick = () => { state.adv.enabled = false; applyStateToForm(); recalc(); };
        $('#apply-master-btn').onclick = applyMaster;
        $('#details-btn').onclick = () => { renderDetails(); openPopup('details-popup'); };
        $('#line-items').addEventListener('click', e => { if (e.target.closest('[data-open-details]')) $('#details-btn').click(); });
        $('#tiers-btn').onclick = () => { renderTiers(); openPopup('tiers-popup'); };
        $('#share-btn').onclick = copyShareLink;
        $('#mobile-total').onclick = () => $('.results').scrollIntoView({ behavior: 'smooth' });
        $('#csv-btn').onclick = $('#details-csv-btn').onclick = exportCsv;
        $('#pdf-btn').onclick = $('#details-pdf-btn').onclick = exportPdf;
        $$('.period-toggle button').forEach(b => { b.onclick = () => { setPeriod(b.dataset.period); renderResults(); }; });
        $('#go-full-btn').onclick = () => { state.mode = 'full'; applyStateToForm(); recalc(); window.scrollTo({ top: 0, behavior: 'smooth' }); };

        // Popups: close on X / Done / backdrop / Escape
        $$('.popup-overlay').forEach(ov => {
            ov.addEventListener('click', e => {
                if (e.target === ov || e.target.closest('[data-close]')) closePopup(ov.id);
            });
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') $$('.popup-overlay').forEach(ov => { if (!ov.hidden) closePopup(ov.id); });
        });

        // Field changes
        const onField = e => {
            const el = e.target;
            if (el.dataset.bind) {
                const v = readValue(el);
                if (v !== undefined) setPath(state, el.dataset.bind, v);
            } else if (el.dataset.mg !== undefined) {
                // Two checkboxes, at most one on: "no transcoding" or "with transcoding"
                state.mediaGateway = el.checked ? el.dataset.mg : 'none';
                $$('[data-mg]').forEach(x => { if (x !== el) x.checked = false; });
                updateHostCount();
            } else if (el.dataset.hostIndex !== undefined) {
                state.hosts[+el.dataset.hostIndex] = el.value;
            } else if (el.dataset.tierTo !== undefined) {
                if (e.type === 'change') updateTierTo(el.dataset.pool, +el.dataset.tierTo, el.value);
                return;
            } else {
                return;
            }
            recalc();
        };
        document.addEventListener('input', onField);
        document.addEventListener('change', onField);

        // Host list remove buttons
        $('#hosts-container').addEventListener('click', e => {
            const b = e.target.closest('[data-remove-host]');
            if (!b) return;
            state.hosts.splice(+b.dataset.removeHost, 1);
            renderHosts();
            recalc();
        });

        // Tier editors add/remove
        $$('.tier-editor').forEach(ed => ed.addEventListener('click', e => {
            const pool = ed.dataset.pool;
            if (e.target.closest('[data-add-tier]')) addTier(pool);
            const rm = e.target.closest('[data-remove-tier]');
            if (rm) removeTier(pool, +rm.dataset.removeTier);
        }));
    }

    function setPeriod(p) {
        period = p;
        $$('.period-toggle button').forEach(x => x.classList.toggle('active', x.dataset.period === p));
    }

    // ------------------------------------------------------------------
    // Hosts
    // ------------------------------------------------------------------
    function renderHosts() {
        const c = $('#hosts-container');
        c.innerHTML = state.hosts.map((r, i) => `
            <div class="host-row">
                <span class="host-name">Host ${i + 1}</span>
                <select data-host-index="${i}" aria-label="Host ${i + 1} resolution">${resOptions(HOST_RES)}</select>
                <span class="host-tier" data-host-tier="${i}"></span>
                <button type="button" class="icon-btn" data-remove-host="${i}" aria-label="Remove host ${i + 1}" ${state.hosts.length <= 1 ? 'disabled' : ''}>×</button>
            </div>`).join('');
        $$('[data-host-index]', c).forEach(sel => { sel.value = state.hosts[+sel.dataset.hostIndex]; });
        updateHostCount();
    }
    function updateHostCount() {
        $('#host-count').textContent = state.mediaGateway !== 'none' ? '(replaced by Media Gateway)' : '(' + state.hosts.length + ')';
    }
    function subsText(it) {
        if (!it.subs || it.subs.length === 0) return 'Subscribes to no video, so billed at the audio rate';
        return 'Subscribes to ' + it.subs.map(x => `${x.name} ${RESOLUTIONS[x.res].label}${x.low ? ' (low)' : ''}`).join(' + ') +
            ' = ' + num(it.aggPx) + ' px';
    }
    function updateHostBadges() {
        model.items.filter(it => it.kind === 'host').forEach((it, i) => {
            const el = $(`[data-host-tier="${i}"]`);
            if (el) el.innerHTML = `${tierBadge(it.tierKey)} <span class="why" title="${esc(subsText(it))}">${num(it.aggPx)} px</span>`;
        });
    }

    // ------------------------------------------------------------------
    // Advanced discounts: volume-tier editors
    // ------------------------------------------------------------------
    function tierCfg(pool) { return pool === 'bs' ? state.adv.bsTierCfg : state.adv.rtcTierCfg; }
    function renderTierEditors() {
        ['rtc', 'bs'].forEach(pool => {
            const cfg = tierCfg(pool);
            TIER_KEYS.forEach(k => {
                cfg.discounts[k] = cfg.discounts[k] || [];
                while (cfg.discounts[k].length < cfg.tiers.length) cfg.discounts[k].push(0);
            });
            const ed = $('#' + pool + '-tier-editor');
            const head = cfg.tiers.map((t, i) => `<th>Tier ${i + 1}<br><small>${t.from}k – ${t.to === '' ? '∞' : t.to + 'k'} min</small></th>`).join('');
            const bounds = cfg.tiers.map((t, i) => `
                <td>${i === cfg.tiers.length - 1
                    ? '<span class="muted">and up</span>'
                    : `<input type="number" min="${(Number(t.from) || 0) + 1}" value="${t.to}" data-pool="${pool}" data-tier-to="${i}" class="narrow" /> k`}
                    ${i >= 2 ? `<button type="button" class="icon-btn" data-remove-tier="${i}" aria-label="Remove tier ${i + 1}">×</button>` : ''}</td>`).join('');
            const rows = TIERS.map(t => `<tr><td>${tierBadge(t.key)}</td>${cfg.tiers.map((_, i) =>
                `<td><input type="number" min="0" max="100" class="narrow" data-bind="adv.${pool}TierCfg.discounts.${t.key}.${i}" /> %</td>`).join('')}</tr>`).join('');
            ed.innerHTML = `
                <table class="grid-table">
                    <thead><tr><th>Discount</th>${head}</tr></thead>
                    <tbody><tr class="bounds"><td>Ends at</td>${bounds}</tr>${rows}</tbody>
                </table>
                <button type="button" class="btn-small" data-add-tier>+ Add tier</button>`;
        });
        applyStateToForm($('#advanced-popup'));
        updateConditionals();
    }
    function updateTierTo(pool, i, value) {
        const cfg = tierCfg(pool);
        const v = Math.max((Number(cfg.tiers[i].from) || 0) + 1, parseInt(value, 10) || 0);
        cfg.tiers[i].to = v;
        if (cfg.tiers[i + 1]) cfg.tiers[i + 1].from = v;
        renderTierEditors();
        recalc();
    }
    function addTier(pool) {
        const cfg = tierCfg(pool);
        const last = cfg.tiers[cfg.tiers.length - 1];
        const from = (Number(last.from) || 0) + 20;
        last.to = from;
        cfg.tiers.push({ from, to: '' });
        TIER_KEYS.forEach(k => cfg.discounts[k].push(Number(state.adv.master) || 0));
        renderTierEditors();
        recalc();
    }
    function removeTier(pool, i) {
        const cfg = tierCfg(pool);
        if (cfg.tiers.length <= 2) return;
        cfg.tiers.splice(i, 1);
        TIER_KEYS.forEach(k => cfg.discounts[k].splice(i, 1));
        for (let j = 1; j < cfg.tiers.length; j++) cfg.tiers[j].from = cfg.tiers[j - 1].to;
        cfg.tiers[cfg.tiers.length - 1].to = '';
        renderTierEditors();
        recalc();
    }
    function applyMaster() {
        const m = Number(state.adv.master) || 0;
        TIER_KEYS.forEach(k => {
            state.adv.rtc[k] = m;
            state.adv.bs[k] = m;
            ['rtc', 'bs'].forEach(pool => { tierCfg(pool).discounts[k] = tierCfg(pool).tiers.map(() => m); });
        });
        renderTierEditors();
        recalc();
        toast('Master discount applied');
    }

    // ------------------------------------------------------------------
    // Results
    // ------------------------------------------------------------------
    let rafPending = false;
    function recalc() {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(() => {
            rafPending = false;
            if (state.mode === 'simple' && period !== 'session') setPeriod('session');
            model = P.compute(effectiveState(state));
            updateConditionals();
            updateHostBadges();
            updateQuoteStatus();
            renderResults();
            if (!$('#details-popup').hidden) renderDetails();
            if (!$('#tiers-popup').hidden) renderTiers();
            persist();
        });
    }

    // Group line items for the summary table (hosts grouped by tier).
    function summaryRows() {
        const rows = [];
        const hostGroups = {};
        model.items.forEach(it => {
            if (it.kind === 'host') {
                const g = hostGroups[it.tierKey] || (hostGroups[it.tierKey] = { items: [] });
                g.items.push(it);
                return;
            }
            let label = it.name, sub = it.note || '';
            if (it.kind === 'audience') {
                label = `${num(it.units)} audience · ${it.mode === 'Broadcast Streaming' ? 'Broadcast' : 'Interactive'}`;
                sub = subsText(it);
            } else if (it.kind === 'cloud') {
                sub = 'Records ' + it.subs.map(x => RESOLUTIONS[x.res].label).join(' + ') + ' = ' + num(it.aggPx) + ' px';
            } else if (it.kind === 'mg') {
                label = 'Media Gateway · ' + it.mode;
                sub = it.publishes + ' · flat rate';
            } else if (it.kind === 'screenshare') {
                sub = 'Publishes only, so billed at the audio rate';
            }
            rows.push({ label, sub, items: [it] });
        });
        const hostRows = TIER_KEYS.filter(k => hostGroups[k]).map(k => {
            const items = hostGroups[k].items;
            const names = items.map(i => i.name.replace('Host ', '#')).join(', ');
            const sub = items.length === 1 ? subsText(items[0]) : `Hosts ${names}`;
            return { label: items.length === 1 ? items[0].name : `${items.length} hosts`, sub, items };
        });
        return hostRows.concat(rows);
    }

    function totalDiscountPct() {
        const list = model.items.reduce((a, i) => a + i.listMonth, 0);
        const net = model.items.reduce((a, i) => a + i.netMonth, 0);
        return list > 0 ? (1 - net / list) * 100 : 0;
    }

    function renderResults() {
        const t = model.totals[period];
        $('#hero-label').textContent = 'Estimated cost ' + PERIOD_LABEL[period];
        $('#hero-amount').textContent = money(t.net);
        $('#mobile-total-amount').textContent = money(t.net);
        $('#mobile-total-label').textContent = 'Estimated cost ' + PERIOD_LABEL[period] + ' ↓';
        $('#hero-sub').innerHTML = t.discount > 0
            ? `<span class="strike">${money(t.list)}</span> list · saving ${money(t.discount)} (${pct(totalDiscountPct())})`
            : 'List prices, no discounts applied';
        const sessLabel = model.sessions + ' session' + (model.sessions === 1 ? '' : 's') + '/mo';
        $('#mini-totals').innerHTML = ['session', 'month', 'year'].map(p =>
            `<div class="${p === period ? 'active' : ''}"><small>${PERIOD_LABEL[p]}${p === 'month' ? ' · ' + sessLabel : ''}</small><strong>${money(model.totals[p].net)}</strong></div>`).join('');

        const rows = summaryRows();
        const max = Math.max(0.01, ...rows.map(r => r.items.reduce((a, i) => a + i.r[period].net, 0)));
        $('#line-items').innerHTML = rows.length === 0
            ? '<tr><td colspan="2" class="empty">Add a host or an audience to see costs.</td></tr>'
            : rows.map(r => {
                const net = r.items.reduce((a, i) => a + i.r[period].net, 0);
                const list = r.items.reduce((a, i) => a + i.r[period].list, 0);
                const it = r.items[0];
                // Percentage from unrounded amounts: rounded cents distort it on small rows ($0.15/$0.18 ≠ 15%).
                const rawList = r.items.reduce((a, i) => a + i.listMonth, 0);
                const rawNet = r.items.reduce((a, i) => a + i.netMonth, 0);
                const disc = rawList > 0 && net < list ? (1 - rawNet / rawList) * 100 : 0;
                return `<tr title="${esc(r.sub)}">
                    <td><div class="li-name">${esc(r.label)} ${it.tierKey ? tierBadge(it.tierKey) : ''}</div>
                        <div class="bar"><span class="bg-${it.tierKey || 'none'}" style="width:${Math.max(1, net / max * 100)}%"></span></div></td>
                    <td class="num"><div class="cost">${money(net)}</div>${disc > 0.05 ? `<div class="save"><span class="strike">${money(list)}</span> −${pct(disc)}${it.tiered ? ' vol.' : ''}</div>` : ''}</td>
                </tr>`;
            }).join('') + `<tr class="total-row"><td>Total ${PERIOD_LABEL[period]}</td><td class="num">${money(t.net)}</td></tr>
                <tr><td colspan="2" class="more"><button type="button" class="link-btn" data-open-details>See rates, minutes &amp; how each tier was calculated →</button></td></tr>`;

        renderComparison();
        renderPackages();
    }

    function renderComparison() {
        const el = $('#comparison');
        if (!model.audienceItem) { el.innerHTML = ''; return; }
        const isBS = model.state.audienceMode === 'bs';
        const alt = P.compute(effectiveState(Object.assign({}, state, { audienceMode: isBS ? 'ils' : 'bs' })));
        const cur = model.totals[period].net, other = alt.totals[period].net;
        const diff = P.round2(Math.abs(cur - other));
        const ratio = cur > 0 ? diff / Math.max(cur, other) * 100 : 0;
        el.innerHTML = isBS
            ? `<div class="compare"><strong>Broadcast Streaming saves ${money(diff)}</strong> ${PERIOD_LABEL[period]} (${pct(ratio)}) compared with Interactive Live Streaming for this audience. Audience members get low latency and can't publish.</div>`
            : `<div class="compare hint"><strong>Switching the audience to Broadcast Streaming would save ${money(diff)}</strong> ${PERIOD_LABEL[period]} (${pct(ratio)}), if the audience doesn't need ultra-low latency.</div>`;
    }

    function renderPackages() {
        const pk = P.packageAnalysis(model);
        const body = $('#packages-body');
        if (pk.standardMinutes <= 0) { body.innerHTML = '<p class="help">No RTC usage.</p>'; return; }
        const saving = P.round2(pk.payg - pk.best.cost);
        body.innerHTML = `
            <p class="help">Agora's self-serve packages (since Aug 2025) are sold in <em>standard minutes</em>: audio = 1, HD = 4, Full HD = 9, 2K = 16, 2K+ = 36 (Broadcast audience 0.57 / 2 / 4.57 / 8 / 18). Overage costs ${rate(PRICING.packageOverage)} per 1,000 standard minutes.
            The comparison uses list prices and RTC usage only. Recording, STT and AINS are billed separately and negotiated discounts aren't applied.</p>
            <p><strong>${num(pk.standardMinutes)}</strong> standard minutes/month · pay-as-you-go list ${money(pk.payg)}/month</p>
            <table class="grid-table compact">
                <thead><tr><th>Package</th><th class="num">Price</th><th class="num">Included</th><th class="num">Overage</th><th class="num">Monthly cost</th></tr></thead>
                <tbody>${pk.options.map(o => `<tr class="${o === pk.best ? 'best' : ''}"><td>${o.name}${o === pk.best ? ' ★' : ''}</td><td class="num">${money(o.price)}</td>
                    <td class="num">${num(o.minutes)}</td><td class="num">${num(o.overageMinutes)}</td><td class="num">${money(o.cost)}</td></tr>`).join('')}</tbody>
            </table>
            <p>${saving > 0 ? `Best fit: <strong>${pk.best.name}</strong>, ${money(saving)}/month below pay-as-you-go list.` : 'Pay-as-you-go is cheapest at this volume.'}</p>`;
    }

    // ------------------------------------------------------------------
    // Detailed breakdown popup
    // ------------------------------------------------------------------
    function detailRow(it) {
        const what = it.subs ? (it.kind === 'cloud' ? 'Records ' : '') + (it.subs.length ? it.subs.map(x => `${x.name} ${RESOLUTIONS[x.res].label}${x.low ? ' (low)' : ''}`).join(' + ') : 'No video') : (it.note || '');
        return `<tr>
            <td><strong>${esc(it.kind === 'audience' ? `Audience (${num(it.units)}, ${it.mode})` : it.name)}</strong>${it.publishes ? `<br><small>Publishes ${esc(it.publishes)}</small>` : ''}</td>
            <td><small>${esc(what)}</small></td>
            <td class="num">${it.aggPx !== undefined ? num(it.aggPx) : 'n/a'}</td>
            <td>${tierBadge(it.tierKey)}</td>
            <td class="num">${rate(it.rate)}</td>
            <td class="num">${num(it.minutes)}</td>
            <td class="num">${money(it.r.session.list)}</td>
            <td class="num">${it.discountPct > 0.005 ? pct(it.discountPct) + (it.tiered ? ' (vol.)' : '') : 'None'}</td>
            <td class="num"><strong>${money(it.r.session.net)}</strong></td>
            <td class="num">${money(it.r.month.net)}</td>
        </tr>`;
    }

    function renderDetails() {
        const s = model.state, t = model.totals;
        const sections = [
            ['Participants', model.items.filter(i => i.category === 'rtc')],
            ['Recording', model.items.filter(i => i.category === 'recording')],
            ['AI & add-on services', model.items.filter(i => i.category === 'services' || i.category === 'addon')]
        ].filter(([, list]) => list.length);

        let html = `
            <div class="detail-summary">
                <div><small>Duration</small><strong>${num(model.duration)} min</strong></div>
                <div><small>Sessions / month</small><strong>${num(model.sessions)}</strong></div>
                <div><small>Hosts</small><strong>${model.mediaGateway ? 'Media Gateway (' + (model.mgRes === 'audio' ? 'audio' : RESOLUTIONS[model.mgRes].label) + ', ' + (model.mediaGateway === 'transcode' ? 'transcoded' : 'no transcoding') + ')' : model.hostCount}</strong></div>
                <div><small>Audience</small><strong>${num(s.audience)} (${s.audienceMode === 'bs' ? 'Broadcast' : 'Interactive'})</strong></div>
                <div><small>Low stream</small><strong>${s.lowStream === 'none' ? 'Off' : (s.lowStream === 'all' ? 'Everyone' : 'Audience') + ' · ' + RESOLUTIONS[s.lowStreamRes].label}</strong></div>
            </div>`;
        sections.forEach(([title, list]) => {
            html += `<h4>${title}</h4>
                <div class="table-wrap"><table class="grid-table details">
                <thead><tr><th>Item</th><th>Subscribes to / notes</th><th class="num">Agg. px</th><th>Tier</th><th class="num">Rate /1k</th>
                <th class="num">Min/session</th><th class="num">List/session</th><th class="num">Discount</th><th class="num">Net/session</th><th class="num">Net/month</th></tr></thead>
                <tbody>${list.map(detailRow).join('')}</tbody></table></div>`;
        });
        html += `<h4>Totals</h4>
            <table class="grid-table compact totals">
                <thead><tr><th></th><th class="num">List</th><th class="num">Discount</th><th class="num">Net</th></tr></thead>
                <tbody>${['session', 'month', 'year'].map(p => `<tr><td>${PERIOD_LABEL[p]}</td><td class="num">${money(t[p].list)}</td><td class="num">${t[p].discount > 0 ? '−' + money(t[p].discount) : 'None'}</td><td class="num"><strong>${money(t[p].net)}</strong></td></tr>`).join('')}</tbody>
            </table>`;

        model.pools.forEach(pool => {
            html += `<h4>Volume tiers: ${esc(pool.label)} (monthly)</h4>
                <table class="grid-table compact">
                <thead><tr><th>Resolution</th><th>Volume tier</th><th class="num">Range (k min)</th><th class="num">Minutes</th><th class="num">Rate /1k</th><th class="num">Discount</th><th class="num">Net</th></tr></thead>
                <tbody>${pool.rows.map(r => `<tr><td>${tierBadge(r.tierKey)}</td><td>Tier ${r.tierIdx + 1}</td>
                    <td class="num">${num(r.from / 1000)} – ${r.to === Infinity ? '∞' : num(r.to / 1000)}</td><td class="num">${num(r.minutes)}</td>
                    <td class="num">${rate(r.rate)}</td><td class="num">${pct(r.discount)}</td><td class="num">${money(r.net)}</td></tr>`).join('')}
                <tr class="total-row"><td colspan="6">Total</td><td class="num">${money(pool.net)}</td></tr></tbody></table>`;
        });

        html += `<h4>Billing assumptions</h4><ul class="notes">
            <li>Each user is billed by <strong>aggregate resolution</strong>: the sum of all video streams they subscribe to. A user who subscribes to no video is billed at the audio rate. Audio is not billed separately when video is subscribed.</li>
            <li>Hosts subscribe to every other host. The audience subscribes to every host. Screen share is published by Host 1 as a separate user billed at the audio rate.</li>
            ${model.mediaGateway ? `<li>Media Gateway replaces the hosts. It's billed at a flat ${rate(model.items.find(i => i.kind === 'mg').rate)}/1k min from start to stop, whatever the resolution, and isn't counted toward free or package minutes. The audience and recording subscribe to the ingested stream at its resolution. AI Noise Suppression doesn't apply because there's no SDK host.</li>` : ''}
            <li>With the low-quality stream enabled, subscribers are billed at the low-stream resolution they receive.</li>
            <li>Cloud Recording is billed per recording session at the aggregate resolution of the recorded streams. Idle time with no publishers (billed at the audio rate) isn't included.</li>
            <li>Speech-to-Text and Translation are billed for every minute a host's audio is published, including silence. Only muting or unpublishing stops billing. The "audio unmuted %" input covers hosts who mute when they aren't talking. Translation is charged per target language on top of STT. Language identification applies with 2+ source languages and isn't discounted.</li>
            <li>Free monthly minutes are not deducted. Prices are Agora list prices as of ${PRICING.verified}.</li>
            ${model.pools.length ? '<li>Volume tiers pool monthly minutes per resolution tier across all users of that product. The per-session figures are the monthly average.</li>' : ''}
        </ul>`;
        $('#details-content').innerHTML = html;
        $('#details-customer').textContent = s.customer.trim() ? ' · ' + s.customer.trim() : '';
    }

    // ------------------------------------------------------------------
    // Tier breakdown popup
    // ------------------------------------------------------------------
    function renderTiers() {
        const subscribers = model.items.filter(i => i.aggPx !== undefined && i.kind !== 'screenshare');
        const scaleMax = Math.max(4608000, ...subscribers.map(i => i.aggPx)) * 1.05;
        const marks = TIERS.filter(t => t.maxPx > 0 && t.maxPx !== Infinity);
        const bands = TIERS.slice(1).map((t, i) => {
            const lo = TIERS[i].maxPx, hi = Math.min(t.maxPx, scaleMax);
            return `<span class="band bg-${t.key}" style="left:${lo / scaleMax * 100}%;width:${(hi - lo) / scaleMax * 100}%"></span>`;
        }).join('');
        const rows = subscribers.map(it => {
            const tier = TIER_BY_KEY[it.tierKey];
            const next = TIERS[TIERS.indexOf(tier) + 1];
            const headroom = tier.maxPx === Infinity ? null : tier.maxPx - it.aggPx;
            const label = it.kind === 'audience' ? `Audience (${num(it.units)})` : it.name;
            return `<div class="tier-row">
                <div class="tier-row-head"><strong>${esc(label)}</strong> ${tierBadge(it.tierKey)} <span class="muted">${num(it.aggPx)} px</span></div>
                <div class="scale">${bands}<span class="marker" style="left:${Math.min(100, it.aggPx / scaleMax * 100)}%"></span></div>
                <div class="muted small">${esc(it.kind === 'cloud' ? subsText(it).replace('Subscribes to', 'Records') : subsText(it))}${headroom !== null && next && it.aggPx > 0 ? ` · ${num(headroom)} px of headroom before ${next.label}` : ''}</div>
            </div>`;
        }).join('');
        $('#tiers-content').innerHTML = `
            <p class="help">Where each subscriber's aggregate resolution falls. Moving a marker across a boundary changes that user's rate.</p>
            <div class="scale-labels">${marks.map(t => `<span style="left:${t.maxPx / scaleMax * 100}%">${num(t.maxPx)}</span>`).join('')}</div>
            ${rows || '<p class="empty">No subscribers yet.</p>'}
            <table class="grid-table compact" style="margin-top:20px">
                <thead><tr><th>Tier</th><th>Aggregate pixels</th><th class="num">Interactive</th><th class="num">Broadcast audience</th><th class="num">Cloud Recording</th></tr></thead>
                <tbody>${TIERS.map((t, i) => `<tr><td>${tierBadge(t.key)}</td>
                    <td>${t.key === 'audio' ? 'No video' : (num(TIERS[i - 1].maxPx + 1) + (t.maxPx === Infinity ? ' +' : ' – ' + num(t.maxPx)))}</td>
                    <td class="num">${rate(PRICING.rtc[t.key])}</td><td class="num">${rate(PRICING.bs[t.key])}</td><td class="num">${rate(PRICING.cloudRecording[t.key])}</td></tr>`).join('')}</tbody>
            </table>`;
    }

    // ------------------------------------------------------------------
    // Popups, toast, share, export
    // ------------------------------------------------------------------
    function openPopup(id) { $('#' + id).hidden = false; document.body.classList.add('modal-open'); }
    function closePopup(id) {
        $('#' + id).hidden = true;
        if ($$('.popup-overlay').every(o => o.hidden)) document.body.classList.remove('modal-open');
    }
    let toastTimer = null;
    function toast(msg) {
        const t = $('#toast');
        t.textContent = msg;
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
    }
    function copyShareLink() {
        const url = shareUrl();
        const done = () => toast('Share link copied');
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(done, () => prompt('Copy this link:', url));
        else prompt('Copy this link:', url);
    }

    function exportCsv() {
        const t = model.totals;
        const rows = [
            ['Agora pricing estimate', new Date().toISOString().slice(0, 10)],
            ['Customer', model.state.customer.trim()],
            ['Prices verified', PRICING.verified],
            ['Duration (min)', model.duration], ['Sessions per month', model.sessions],
            ['Hosts', model.mediaGateway ? 'Media Gateway (' + model.mediaGateway + ', ' + model.mgRes + ')' : model.hostCount], ['Audience', model.state.audience], ['Audience mode', model.state.audienceMode === 'bs' ? 'Broadcast Streaming' : 'Interactive Live Streaming'],
            [],
            ['Item', 'Subscribes to / notes', 'Aggregate px', 'Tier', 'Rate per 1k min', 'Minutes/session', 'List/session', 'Discount %', 'Net/session', 'Minutes/month', 'List/month', 'Net/month']
        ];
        model.items.forEach(it => rows.push([
            it.kind === 'audience' ? `Audience (${it.units}, ${it.mode})` : it.name,
            it.subs ? it.subs.map(x => `${x.name} ${RESOLUTIONS[x.res].label}${x.low ? ' (low)' : ''}`).join(' + ') : (it.note || ''),
            it.aggPx !== undefined ? it.aggPx : '',
            it.tierKey ? TIER_BY_KEY[it.tierKey].label : '',
            it.rate, P.round2(it.minutes), it.r.session.list, P.round2(it.discountPct), it.r.session.net,
            P.round2(it.minutesMonth), it.r.month.list, it.r.month.net
        ]));
        rows.push([]);
        rows.push(['Totals', 'List', 'Discount', 'Net']);
        ['session', 'month', 'year'].forEach(p => rows.push(['Per ' + p, t[p].list, t[p].discount, t[p].net]));
        model.pools.forEach(pool => {
            rows.push([], ['Volume tiers: ' + pool.label], ['Resolution', 'Volume tier', 'From (k min)', 'To (k min)', 'Minutes', 'Rate', 'Discount %', 'Net']);
            pool.rows.forEach(r => rows.push([TIER_BY_KEY[r.tierKey].label, r.tierIdx + 1, r.from / 1000, r.to === Infinity ? '' : r.to / 1000, r.minutes, r.rate, r.discount, P.round2(r.net)]));
        });
        const csv = rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        a.download = fileBase() + '.csv';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 100);
    }

    function fileBase() {
        const c = model.state.customer.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-');
        return 'agora-estimate' + (c ? '-' + c : '') + '-' + new Date().toISOString().slice(0, 10);
    }

    // Uses the browser's print dialog ("Save as PDF"), so the PDF has selectable text.
    function exportPdf() {
        renderDetails();
        openPopup('details-popup');
        document.body.classList.add('print-details');
        const oldTitle = document.title;
        document.title = fileBase();  // browsers use the title as the default PDF file name
        const cleanup = () => { document.body.classList.remove('print-details'); document.title = oldTitle; window.removeEventListener('afterprint', cleanup); };
        window.addEventListener('afterprint', cleanup);
        setTimeout(() => { window.print(); setTimeout(cleanup, 1000); }, 50);
    }

    // ------------------------------------------------------------------
    // Boot
    // ------------------------------------------------------------------
    try { openQuoteKey = location.hash ? null : (localStorage.getItem(STORAGE_KEY + '.open') || null); } catch (e) { /* ignore */ }
    setupStatic();
    renderQuoteList();
    renderHosts();
    applyStateToForm();
    recalc();

    // Expose for debugging
    window.pricingCalc = { get state() { return state; }, get model() { return model; } };
})();
