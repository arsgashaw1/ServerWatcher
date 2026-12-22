/**
 * Dashboard: live issue list on the left, overview or the selected issue on the right.
 */
(function () {
    'use strict';

    const { icon, esc, api, toast, copy, confirmAction, count, plural, storage } = UI;
    const $ = id => document.getElementById(id);

    const SEVERITIES = [
        ['CRITICAL', 'Critical', 'criticalCount'],
        ['EXCEPTION', 'Exceptions', 'exceptionCount'],
        ['ERROR', 'Errors', 'errorCount'],
        ['WARNING', 'Warnings', 'warningCount']
    ];
    const SEVERITY_NAMES = { CRITICAL: 'Critical', EXCEPTION: 'Exception', ERROR: 'Error', WARNING: 'Warning' };
    const NO_FILTERS = { search: '', severity: '', server: '', from: '', to: '' };

    class Dashboard {
        constructor() {
            this.issues = [];
            this.selected = null;
            this.filters = { ...NO_FILTERS };
            this.page = { offset: 0, limit: 50, total: 0, filtered: 0 };
            this.stats = {};
            this.loadSeq = 0;
            this.viewerId = null;
            this.timers = [];
            this.pending = [];
            this.wasDisconnected = false;
            this.baseTitle = document.title;
            this.unseenCritical = 0;
            this.pendingNotifications = [];

            this.bind();
            this.setupNotifications();
            this.renderTabs();
            this.connect();
            this.loadAll();
            this.startPolling();
        }

        // Loading ----------------------------------------------------------

        loadAll() {
            return Promise.all([this.loadIssues(), this.loadStats(), this.loadAnalysis(), this.loadAnomalies(), this.loadServers()]);
        }

        startPolling() {
            this.stopPolling();
            this.timers = [
                setInterval(() => this.loadStats(), 10000),
                setInterval(() => this.loadAnomalies(), 30000),
                setInterval(() => this.loadAnalysis(), 60000)
            ];
        }

        stopPolling() {
            this.timers.forEach(clearInterval);
            this.timers = [];
        }

        filterParams() {
            const f = this.filters;
            const params = new URLSearchParams();
            if (f.search) params.set('q', f.search);
            if (f.severity) params.set('severity', f.severity);
            if (f.server) params.set('server', f.server);
            if (f.from) params.set('from', f.from);
            // The picker has minute precision; include the whole final minute
            if (f.to) params.set('to', f.to.length === 16 ? `${f.to}:59` : f.to);
            return params;
        }

        async loadIssues() {
            const seq = ++this.loadSeq;
            const params = this.filterParams();
            params.set('offset', this.page.offset);
            params.set('limit', this.page.limit);
            try {
                const data = await api(`/api/issues?${params}`);
                if (seq !== this.loadSeq) return; // A newer request is on its way
                this.issues = data.issues || [];
                this.page.total = data.total || 0;
                this.page.filtered = data.totalFiltered || 0;
                this.renderIssues();
                this.renderPager();
            } catch (error) {
                if (seq !== this.loadSeq) return;
                $('issuesList').innerHTML = `<div class="empty"><strong>Issues could not be loaded</strong>${esc(error.message)}<br><button class="btn" type="button" data-retry>Try again</button></div>`;
            }
        }

        async loadStats() {
            try { this.showStats(await api('/api/stats/dashboard')); } catch (e) { console.error('Stats:', e); }
        }

        /** At most one stats request every few seconds during a burst of issues. */
        scheduleStats() {
            if (this.statsTimer || document.hidden) return;
            this.statsTimer = setTimeout(() => { this.statsTimer = null; this.loadStats(); }, 3000);
        }

        async loadAnalysis() {
            try { this.showAnalysis(await api('/api/analysis')); } catch (e) { console.error('Analysis:', e); }
        }

        async loadAnomalies() {
            try { this.showAnomalies(await api('/api/analysis/anomalies')); } catch (e) { console.error('Anomalies:', e); }
        }

        async loadServers() {
            try {
                const servers = await api('/api/servers');
                const names = servers.map(s => s.name);
                if (this.filters.server && !names.includes(this.filters.server)) names.push(this.filters.server);
                $('serverFilter').innerHTML = '<option value="">All servers</option>' +
                    names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
                $('serverFilter').value = this.filters.server;
            } catch (e) { console.error('Servers:', e); }
        }

        // Live updates -----------------------------------------------------

        connect() {
            this.showConnection('connecting', 'Connecting');
            const source = this.source = new EventSource('/events');
            const on = (name, handler) => source.addEventListener(name, e => handler(JSON.parse(e.data)));

            source.onopen = () => this.showConnection('connected', 'Live');
            on('connected', data => {
                if (data.viewerId) this.viewerId = data.viewerId;
                if (this.wasDisconnected) {
                    // Issues detected while offline were not streamed
                    this.wasDisconnected = false;
                    this.loadIssues();
                    this.loadStats();
                }
            });
            on('issue', issue => this.queue(issue));
            on('occurrences', update => this.updateOccurrences(update));
            on('stats', stats => this.showStats(stats));
            on('viewers', data => this.showViewers(data));
            source.onerror = () => {
                this.wasDisconnected = true;
                this.showConnection('disconnected', 'Reconnecting');
                setTimeout(() => {
                    if (this.source === source && source.readyState === EventSource.CLOSED) this.connect();
                }, 5000);
            };
        }

        showConnection(state, label) {
            const el = $('connectionStatus');
            el.className = `link-state ${state}`;
            el.querySelector('.label').textContent = label;
        }

        showViewers(data) {
            $('viewersCount').textContent = `${data.count || 0} viewing`;
            $('viewersList').innerHTML = (data.viewers || []).map(v =>
                `<li><span>${esc(v.ip)}${v.id === this.viewerId ? ' (you)' : ''}</span><span class="muted">since ${esc(v.connectedAt)}</span></li>`).join('');
        }

        /** Collects streamed issues and applies them once per frame. */
        queue(issue) {
            this.pending.push(issue);
            if (!this.flushScheduled) {
                this.flushScheduled = true;
                const flush = () => this.flush();
                // requestAnimationFrame does not run in background tabs
                if (document.hidden) setTimeout(flush, 1000); else requestAnimationFrame(flush);
            }
            this.scheduleStats();
        }

        flush() {
            this.flushScheduled = false;
            const batch = this.pending;
            this.pending = [];
            this.page.total += batch.length;

            const matching = batch.filter(i => this.matches(i));
            this.page.filtered += matching.length;
            // Live issues only belong on the newest page
            if (this.page.offset === 0) matching.forEach(i => this.prepend(i));
            this.renderPager();
            this.alertCritical(batch.filter(i => i.severity === 'CRITICAL'));
        }

        matches(issue) {
            const f = this.filters;
            if (f.severity && issue.severity !== f.severity) return false;
            if (f.server && issue.serverName !== f.server) return false;
            if (f.search) {
                const needle = f.search.toLowerCase();
                const fields = [issue.message, issue.issueType, issue.fileName, issue.serverName, issue.fullStackTrace];
                if (!fields.some(v => v && v.toLowerCase().includes(needle))) return false;
            }
            // Same "yyyy-MM-dd HH:mm" order in both, so text comparison is enough
            const minute = issue.detectedAt.slice(0, 16).replace(' ', 'T');
            if (f.from && minute < f.from.slice(0, 16)) return false;
            if (f.to && minute > f.to.slice(0, 16)) return false;
            return true;
        }

        prepend(issue) {
            if (this.issues.some(i => i.id === issue.id)) return;
            this.issues.unshift(issue);
            this.issues.length = Math.min(this.issues.length, this.page.limit);

            const list = $('issuesList');
            const first = list.querySelector('.entry');
            if (!first) list.textContent = '';
            // Continue the banding upwards so existing rows keep their color
            const row = this.row(issue, first ? !first.classList.contains('band') : false);
            row.classList.add('fresh');
            list.prepend(row);
            while (list.children.length > this.page.limit) list.lastElementChild.remove();
        }

        updateOccurrences(update) {
            const apply = issue => {
                issue.occurrenceCount = update.occurrenceCount;
                issue.lastSeenAt = update.lastSeenAt;
            };
            [...this.issues, ...this.pending].filter(i => i.id === update.id).forEach(apply);
            this.replaceRow(update.id);
            if (this.selected && this.selected.id === update.id) {
                apply(this.selected);
                $('detailSeen').textContent = this.seenText(this.selected);
            }
        }

        // Issue list -------------------------------------------------------

        renderIssues() {
            const list = $('issuesList');
            if (this.issues.length === 0) {
                list.innerHTML = this.hasFilters()
                    ? '<div class="empty"><strong>No issues match these filters</strong>Widen the time range or remove a filter.<br><button class="btn" type="button" data-clear>Clear filters</button></div>'
                    : '<div class="empty"><strong>No issues yet</strong>New ones appear here as soon as they are logged.<br>If you expected some, check the <a href="/config.html">watch directories</a>.</div>';
                return;
            }
            list.replaceChildren(...this.issues.map((issue, i) => this.row(issue, i % 2 === 1)));
            list.scrollTop = 0;
        }

        row(issue, band) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = `entry${band ? ' band' : ''}${issue.acknowledged ? ' done' : ''}`;
            el.dataset.id = issue.id;
            if (this.selected && this.selected.id === issue.id) el.setAttribute('aria-current', 'true');
            const repeats = issue.occurrenceCount > 1
                ? `<span class="entry-count" title="Last seen ${esc(issue.lastSeenAt)}">${count(issue.occurrenceCount)} times</span>` : '';
            el.innerHTML = `
                <time title="${esc(issue.detectedAt)}">${esc(this.shortTime(issue.detectedAt))}</time>
                <span class="sev sev-${esc(issue.severity)}">${esc(SEVERITY_NAMES[issue.severity] || issue.severity)}</span>
                <span class="entry-main"><span class="entry-type">${esc(issue.issueType)}</span>${repeats}<span class="entry-text">${esc(issue.message)}</span></span>
                <span class="entry-where"><span>${esc(issue.serverName || 'Unknown')}</span><span title="${esc(issue.fileName)}:${esc(issue.lineNumber)}">${esc(issue.fileName)}:${esc(issue.lineNumber)}</span></span>`;
            return el;
        }

        findRow(id) { return document.querySelector(`#issuesList [data-id="${CSS.escape(id)}"]`); }

        replaceRow(id) {
            const old = this.findRow(id);
            const issue = this.issues.find(i => i.id === id);
            if (!old || !issue) return;
            const hadFocus = document.activeElement === old;
            const row = this.row(issue, old.classList.contains('band'));
            old.replaceWith(row);
            if (hadFocus) row.focus();
        }

        /** Time only for today's issues, otherwise the day as well. */
        shortTime(stamp) {
            const [day, time] = stamp.split(' ');
            if (day === this.isoDay(new Date())) return time;
            const [, m, d] = day.split('-').map(Number);
            return `${d} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m - 1]} ${time.slice(0, 5)}`;
        }

        isoDay(date) {
            const p = n => String(n).padStart(2, '0');
            return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
        }

        renderPager() {
            const { offset, limit, filtered, total } = this.page;
            const last = Math.min(offset + this.issues.length, filtered);
            $('paginationInfo').textContent = filtered === 0 ? ''
                : `${count(offset + 1)} to ${count(last)} of ${count(filtered)}` + (this.hasFilters() ? ` (${count(total)} in total)` : '');
            $('prevPage').disabled = offset === 0;
            $('nextPage').disabled = offset + limit >= filtered;
        }

        turnPage(step) {
            this.page.offset = Math.max(0, this.page.offset + step * this.page.limit);
            this.loadIssues();
        }

        // Issue detail -----------------------------------------------------

        seenText(issue) {
            return issue.occurrenceCount > 1
                ? `${count(issue.occurrenceCount)} times, last at ${issue.lastSeenAt}` : 'Once';
        }

        select(id) {
            const issue = this.issues.find(i => i.id === id);
            if (!issue) return;
            this.markRow(false);
            this.selected = issue;
            this.markRow(true);

            const trace = issue.fullStackTrace || '';
            $('detail').innerHTML = `
                <div class="detail-head">
                    <h2 id="detailTitle" tabindex="-1">${esc(issue.issueType)}</h2>
                    <button class="btn btn-quiet btn-icon" type="button" data-act="close" aria-label="Close issue" title="Close (Esc)">${icon('close')}</button>
                </div>
                <p class="detail-message">${esc(issue.message)}</p>
                <div class="detail-actions">
                    <button class="btn btn-primary" type="button" data-act="ack">Acknowledge</button>
                    <button class="btn" type="button" data-act="copy"${trace ? '' : ' disabled'}>${icon('copy')}Copy stack trace</button>
                </div>
                <dl class="facts">
                    <dt>Severity</dt><dd><span class="sev sev-${esc(issue.severity)}">${esc(SEVERITY_NAMES[issue.severity] || issue.severity)}</span></dd>
                    <dt>Server</dt><dd>${esc(issue.serverName || 'Unknown')}</dd>
                    <dt>File</dt><dd>${esc(issue.fileName)}, line ${esc(issue.lineNumber)}</dd>
                    <dt>Detected</dt><dd class="num">${esc(issue.detectedAt)}</dd>
                    <dt>Seen</dt><dd class="num" id="detailSeen">${esc(this.seenText(issue))}</dd>
                </dl>
                ${trace ? `
                <div class="trace-head"><h3>Stack trace</h3><label class="check"><input type="checkbox" id="wrapTrace"> Wrap lines</label></div>
                <pre class="trace" id="trace" tabindex="0">${this.traceHtml(trace)}</pre>` : ''}`;
            this.showAcknowledged();
            if (trace) {
                const wrap = $('wrapTrace');
                wrap.checked = storage.get('wrapTrace') === 'true';
                const apply = () => { $('trace').classList.toggle('wrap', wrap.checked); storage.set('wrapTrace', wrap.checked); };
                wrap.addEventListener('change', apply);
                apply();
            }
            $('detail').hidden = false;
            $('overview').hidden = true;
            $('bench').classList.add('reading');
            $('side').scrollTop = 0;
        }

        traceHtml(trace) {
            return trace.split('\n').map(line => {
                const kind = /^\s*at\s/.test(line) || /^\s*\.\.\. \d+ more/.test(line) ? 'frame-line'
                    : /^\s*Caused by:/.test(line) ? 'cause-line' : '';
                return kind ? `<span class="${kind}">${esc(line)}</span>` : esc(line);
            }).join('\n');
        }

        markRow(on) {
            const row = this.selected && this.findRow(this.selected.id);
            if (!row) return;
            if (on) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
        }

        closeDetail() {
            if (!this.selected) return;
            const row = this.findRow(this.selected.id);
            this.markRow(false);
            this.selected = null;
            $('detail').hidden = true;
            $('overview').hidden = false;
            $('bench').classList.remove('reading');
            if (row) row.focus();
        }

        showAcknowledged() {
            const button = $('detail').querySelector('[data-act="ack"]');
            if (!button || !this.selected.acknowledged) return;
            button.disabled = true;
            button.innerHTML = `${icon('check')}Acknowledged`;
        }

        async acknowledge() {
            const issue = this.selected;
            if (!issue) return;
            try {
                await api(`/api/issues/${encodeURIComponent(issue.id)}/acknowledge`, { method: 'POST' });
                issue.acknowledged = true;
                const listed = this.issues.find(i => i.id === issue.id);
                if (listed) listed.acknowledged = true;
                this.replaceRow(issue.id);
                if (this.selected === issue) this.showAcknowledged();
            } catch (error) {
                toast(`Could not acknowledge the issue. ${error.message}`, 'error');
            }
        }

        /** Moves the selection up or down the list with the keyboard. */
        step(direction) {
            const rows = [...document.querySelectorAll('#issuesList .entry')];
            if (!rows.length) return;
            const at = rows.findIndex(r => this.selected && r.dataset.id === this.selected.id);
            const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + direction))];
            this.select(next.dataset.id);
            next.focus();
        }

        // Counts and overview ----------------------------------------------

        renderTabs() {
            const s = this.stats;
            const tab = (value, label, n) => `
                <button class="tab${value ? ` sev-${value}` : ''}" type="button" data-severity="${value}" aria-pressed="${this.filters.severity === value}">
                    ${value ? '<span class="swatch"></span>' : ''}${label} <b>${count(n)}</b>
                </button>`;
            const box = $('severityTabs');
            const focused = box.contains(document.activeElement) ? document.activeElement.dataset.severity : null;
            box.innerHTML = tab('', 'All', s.totalIssues) + SEVERITIES.map(([v, label, key]) => tab(v, label, s[key])).join('');
            if (focused !== null) box.querySelector(`[data-severity="${focused}"]`).focus();
        }

        showStats(stats) {
            this.stats = { ...this.stats, ...stats };
            const s = this.stats;
            this.renderTabs();
            if (s.hourlyTrend) this.renderHours(s.hourlyTrend);
            if (s.recentTrend) this.renderMinutes(s.recentTrend);
            if (s.issuesLast24Hours !== undefined) {
                $('daySummary').innerHTML = `${plural(s.issuesLast24Hours, 'issue')}, ${count(s.issuesLastHour)} in the last hour<br>${count(s.unacknowledgedCount)} not acknowledged`;
            }
            if (s.serverBreakdown) {
                const top = Object.entries(s.serverBreakdown);
                const max = Math.max(1, ...top.map(([, n]) => n));
                this.fill('byServer', top.slice(0, 8).map(([name, n]) => `
                    <li><button type="button" data-server="${esc(name)}" title="Show only ${esc(name)}">
                        <span class="name">${esc(name)}</span><span class="num">${count(n)}</span>
                        <span class="meter"><i style="width:${(n / max * 100).toFixed(1)}%"></i></span>
                    </button></li>`));
            }
            if (s.topExceptionTypes) this.fill('byType', this.searchRows(s.topExceptionTypes));
            if (s.mostAffectedFiles) this.fill('byFile', this.searchRows(s.mostAffectedFiles));
        }

        searchRows(map) {
            return Object.entries(map).map(([name, n]) => `
                <li><button type="button" data-search="${esc(name)}" title="Search for ${esc(name)}">
                    <span class="name">${esc(name)}</span><span class="num">${count(n)}</span>
                </button></li>`);
        }

        fill(id, rows) {
            $(id).innerHTML = rows.join('') || '<li class="muted">Nothing yet</li>';
        }

        renderHours(trend) {
            const entries = Object.entries(trend); // "MM-dd HH:mm" -> count
            const max = Math.max(1, ...entries.map(([, n]) => n));
            const now = new Date();
            const box = $('hours');
            const focusedKey = box.contains(document.activeElement) ? document.activeElement.dataset.from : null;
            box.innerHTML = entries.map(([key, n]) => {
                const [day, time] = key.split(' ');
                // The server sends no year; a month ahead of now belongs to last year
                const year = now.getFullYear() - (Number(day.slice(0, 2)) > now.getMonth() + 1 ? 1 : 0);
                const from = `${year}-${day}T${time.slice(0, 2)}:00`;
                const height = n ? Math.max(4, n / max * 100) : 0;
                const label = `${time.slice(0, 2)}:00 to ${time.slice(0, 2)}:59, ${plural(n, 'issue')}`;
                return `<button class="hour" type="button" data-from="${from}" data-tip="${label}" aria-label="${label}" aria-pressed="${this.filters.from === from && this.filters.to === from.slice(0, 14) + '59'}"${n ? '' : ' disabled'}><i style="height:${height}%"></i></button>`;
            }).join('');
            $('hourLabels').innerHTML = entries.map(([key], i) => `<span>${i % 4 === 0 ? key.slice(6, 11) : ''}</span>`).join('');
            if (focusedKey) { const b = box.querySelector(`[data-from="${focusedKey}"]`); if (b) b.focus(); }
        }

        renderMinutes(trend) {
            const entries = Object.entries(trend);
            const max = Math.max(1, ...entries.map(([, n]) => n));
            $('minutes').innerHTML = entries.map(([t, n]) =>
                `<span data-tip="${esc(t)}, ${plural(n, 'issue')}"><i style="height:${n ? Math.max(4, n / max * 100) : 0}%"></i></span>`).join('');
            $('minutes').setAttribute('role', 'img');
            $('minutes').setAttribute('aria-label', `Issues per minute: ${entries.map(([t, n]) => `${t} ${n}`).join(', ')}`);
            if (entries.length) $('minutesEnds').innerHTML = `<span>${esc(entries[0][0])}</span><span>Peak ${count(Math.max(0, ...entries.map(([, n]) => n)))} per minute</span><span>${esc(entries[entries.length - 1][0])}</span>`;
        }

        showAnalysis(a) {
            const recurring = (a.recurringIssues || []).slice(0, 5);
            $('recurringSection').hidden = !recurring.length;
            this.fill('recurring', recurring.map(r => `
                <li><div class="rank-row"><span class="name mono" title="${esc(r.pattern)}">${esc(r.pattern)}</span><span class="num">${count(r.occurrences)}</span></div></li>`));
            const causes = (a.rootCauseCandidates || []).slice(0, 3);
            $('causeSection').hidden = !causes.length;
            this.fill('causes', causes.map(c => `
                <li><div class="rank-row"><span class="name mono" title="${esc(c.location)}">${esc(c.location)}</span><span class="num">${count(c.occurrences)}</span><span class="sub">${esc(c.suggestion)}</span></div></li>`));
        }

        showAnomalies(anomalies) {
            const list = Array.isArray(anomalies) ? anomalies : [];
            $('anomalySection').hidden = !list.length;
            $('anomalies').innerHTML = list.map(a => `
                <div class="alert${a.severity === 'HIGH' ? ' high' : ''}">${icon('warn')}<div>${esc(a.description)}${a.affectedServers && a.affectedServers.length ? `<br><span class="muted">${esc(a.affectedServers.join(', '))}</span>` : ''}</div></div>`).join('');
        }

        // Filters ----------------------------------------------------------

        hasFilters() { return Object.values(this.filters).some(Boolean); }

        setFilters(change) {
            Object.assign(this.filters, change);
            this.page.offset = 0;
            const f = this.filters;
            if (document.activeElement !== $('searchFilter')) $('searchFilter').value = f.search;
            $('serverFilter').value = f.server;
            if (f.server && $('serverFilter').value !== f.server) {
                $('serverFilter').add(new Option(f.server, f.server, true, true));
            }
            $('dateFrom').value = f.from;
            $('dateTo').value = f.to;
            $('clearFilters').hidden = !this.hasFilters();
            this.renderTabs();
            if (this.stats.hourlyTrend) this.renderHours(this.stats.hourlyTrend);
            this.loadIssues();
        }

        setTime(preset) {
            $('timeFilter').value = preset;
            $('customRange').hidden = preset !== 'custom';
            if (preset === 'custom') return;
            if (!preset) return this.setFilters({ from: '', to: '' });
            const start = new Date();
            start.setDate(start.getDate() - { today: 0, '7d': 6, '30d': 29 }[preset]);
            // No end date, so live issues keep arriving
            this.setFilters({ from: `${this.isoDay(start)}T00:00`, to: '' });
        }

        toggleHour(from) {
            const to = `${from.slice(0, 14)}59`;
            if (this.filters.from === from && this.filters.to === to) return this.setTime('');
            this.setTime('custom');
            this.setFilters({ from, to });
        }

        clearFilters() {
            clearTimeout(this.searchTimer);
            $('searchFilter').value = '';
            $('timeFilter').value = '';
            $('customRange').hidden = true;
            this.setFilters({ ...NO_FILTERS });
        }

        // Actions ----------------------------------------------------------

        openExport() {
            const n = this.page.filtered;
            $('exportSummary').textContent = this.hasFilters()
                ? `Exports the ${plural(n, 'issue')} matching your filters.` : `Exports all ${plural(n, 'issue')}.`;
            $('exportConfirm').disabled = n === 0;
            $('exportDialog').showModal();
        }

        exportIssues() {
            const format = document.querySelector('[name="exportFormat"]:checked').value;
            const params = this.filterParams();
            params.set('format', format);
            const a = document.createElement('a');
            a.href = `/api/export?${params}`;
            a.download = `log-issues-export.${format}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            $('exportDialog').close();
        }

        async deleteAll() {
            const yes = await confirmAction({
                title: 'Delete all issues?',
                message: `This deletes all ${plural(this.page.total, 'issue')} for everyone, not only those matching your filters. It cannot be undone. The log files are not changed.`,
                action: 'Delete all'
            });
            if (!yes) return;
            try {
                await api('/api/issues/clear', { method: 'POST' });
                this.closeDetail();
                this.page.offset = 0;
                await this.loadAll();
                toast('All issues deleted');
            } catch (error) {
                toast(`Issues were not deleted. ${error.message}`, 'error');
            }
        }

        // Critical issue notifications ---------------------------------------

        // Browsers only allow notifications on HTTPS or localhost
        canNotify() { return 'Notification' in window && window.isSecureContext; }

        setupNotifications() {
            this.notify = storage.get('notifyCritical') === 'true' && this.canNotify() && Notification.permission === 'granted';
            this.showNotifyButton();
        }

        showNotifyButton() {
            const b = $('notifyToggle');
            b.innerHTML = `${icon(this.notify ? 'bell' : 'belloff')}<span class="label">${this.notify ? 'Alerts on' : 'Alerts off'}</span>`;
            b.setAttribute('aria-pressed', String(this.notify));
            b.title = this.notify ? 'Stop desktop alerts for critical issues' : 'Get desktop alerts for critical issues';
        }

        async toggleNotifications() {
            if (!this.canNotify()) {
                toast('Desktop alerts need HTTPS or localhost. The tab title still counts new critical issues while you are away.');
                return;
            }
            if (this.notify) {
                this.notify = false;
            } else {
                const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
                this.notify = permission === 'granted';
                if (!this.notify) toast('Notifications are blocked for this site in your browser settings.');
            }
            storage.set('notifyCritical', this.notify);
            this.showNotifyButton();
        }

        alertCritical(issues) {
            if (!issues.length) return;
            if (document.hidden) {
                this.unseenCritical += issues.length;
                document.title = `(${this.unseenCritical}) ${this.baseTitle}`;
            }
            if (!this.notify) return;
            this.pendingNotifications.push(...issues);
            if (!this.notifyTimer) this.notifyTimer = setTimeout(() => this.sendNotification(), 2000);
        }

        sendNotification() {
            this.notifyTimer = null;
            const issues = this.pendingNotifications;
            this.pendingNotifications = [];
            if (!issues.length || !this.notify) return;
            const one = issues.length === 1;
            const line = i => `${i.serverName || 'Unknown'}: ${i.issueType}`;
            try {
                const n = new Notification(one ? `Critical: ${issues[0].issueType} on ${issues[0].serverName || 'Unknown'}` : `${issues.length} critical issues`, {
                    body: one ? issues[0].message : issues.slice(0, 3).map(line).join('\n'),
                    tag: 'sentinel-critical'
                });
                n.onclick = () => { window.focus(); if (one) this.select(issues[0].id); n.close(); };
            } catch (error) {
                console.warn('Could not show notification:', error);
            }
        }

        // Events -----------------------------------------------------------

        bind() {
            $('issuesList').addEventListener('click', e => {
                const row = e.target.closest('.entry');
                if (row) {
                    this.select(row.dataset.id);
                    // On narrow screens the detail covers the list, so move focus into it
                    if (getComputedStyle($('side')).position === 'fixed') $('detailTitle').focus();
                } else if (e.target.closest('[data-clear]')) this.clearFilters();
                else if (e.target.closest('[data-retry]')) this.loadIssues();
            });
            $('detail').addEventListener('click', e => {
                const act = e.target.closest('[data-act]');
                if (!act) return;
                if (act.dataset.act === 'close') this.closeDetail();
                if (act.dataset.act === 'ack') this.acknowledge();
                if (act.dataset.act === 'copy') copy(this.selected.fullStackTrace, 'Stack trace copied');
            });
            $('severityTabs').addEventListener('click', e => {
                const tab = e.target.closest('.tab');
                if (tab) this.setFilters({ severity: tab.dataset.severity });
            });
            $('hours').addEventListener('click', e => {
                const hour = e.target.closest('.hour');
                if (hour) this.toggleHour(hour.dataset.from);
            });
            $('overview').addEventListener('click', e => {
                const b = e.target.closest('button');
                if (!b) return;
                if (b.dataset.server) this.setFilters({ server: b.dataset.server });
                if (b.dataset.search) this.setFilters({ search: b.dataset.search });
            });

            $('searchFilter').addEventListener('input', e => {
                clearTimeout(this.searchTimer);
                this.searchTimer = setTimeout(() => {
                    const search = e.target.value.trim();
                    if (search !== this.filters.search) this.setFilters({ search });
                }, 300);
            });
            $('serverFilter').addEventListener('change', e => this.setFilters({ server: e.target.value }));
            $('timeFilter').addEventListener('change', e => this.setTime(e.target.value));
            $('dateFrom').addEventListener('change', e => this.setFilters({ from: e.target.value }));
            $('dateTo').addEventListener('change', e => this.setFilters({ to: e.target.value }));
            $('clearFilters').addEventListener('click', () => this.clearFilters());

            $('prevPage').addEventListener('click', () => this.turnPage(-1));
            $('nextPage').addEventListener('click', () => this.turnPage(1));
            $('pageSize').addEventListener('change', e => {
                this.page.limit = Number(e.target.value);
                this.page.offset = 0;
                this.loadIssues();
            });

            $('exportBtn').addEventListener('click', () => this.openExport());
            $('exportConfirm').addEventListener('click', () => this.exportIssues());
            $('clearBtn').addEventListener('click', () => this.deleteAll());
            $('notifyToggle').addEventListener('click', () => this.toggleNotifications());
            $('refreshBtn').addEventListener('click', async e => {
                const b = e.currentTarget;
                b.disabled = true;
                await this.loadAll();
                b.disabled = false;
            });

            const viewers = open => {
                $('viewersPop').hidden = !open;
                $('viewersBtn').setAttribute('aria-expanded', String(open));
            };
            $('viewersBtn').addEventListener('click', () => viewers($('viewersPop').hidden));
            document.addEventListener('click', e => { if (!e.target.closest('.viewers')) viewers(false); });

            // One tooltip for all bars
            const tip = document.createElement('div');
            tip.className = 'tip';
            tip.hidden = true;
            document.body.appendChild(tip);
            const showTip = e => {
                const bar = e.target.closest && e.target.closest('[data-tip]');
                tip.hidden = !bar;
                if (!bar) return;
                const box = bar.getBoundingClientRect();
                tip.textContent = bar.dataset.tip;
                const half = tip.offsetWidth / 2 + 6;
                tip.style.left = `${Math.min(innerWidth - half, Math.max(half, box.left + box.width / 2))}px`;
                tip.style.top = `${box.top < 44 ? box.bottom + 44 : box.top}px`;
            };
            document.addEventListener('mouseover', showTip);
            document.addEventListener('focusin', showTip);

            document.addEventListener('keydown', e => {
                if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
                if (e.key === 'Escape') {
                    if (!$('viewersPop').hidden) viewers(false); else this.closeDetail();
                    return;
                }
                if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
                if (e.key === '/') { e.preventDefault(); $('searchFilter').focus(); }
                const inList = $('issuesList').contains(document.activeElement);
                if (e.key === 'j' || (inList && e.key === 'ArrowDown')) { e.preventDefault(); this.step(1); }
                if (e.key === 'k' || (inList && e.key === 'ArrowUp')) { e.preventDefault(); this.step(-1); }
            });

            document.addEventListener('visibilitychange', () => {
                if (document.hidden) return this.stopPolling();
                this.unseenCritical = 0;
                document.title = this.baseTitle;
                this.loadStats();
                this.loadAnomalies();
                this.startPolling();
            });
        }
    }

    document.addEventListener('DOMContentLoaded', () => { window.dashboard = new Dashboard(); });
})();
