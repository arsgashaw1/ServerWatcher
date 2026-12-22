/**
 * Config page: watch directories, file patterns and read-only settings.
 */
(function () {
    'use strict';

    const { icon, esc, api, toast, confirmAction, bytes, count, plural, state } = UI;
    const $ = id => document.getElementById(id);

    let directories = [];
    let patterns = [];
    let step = 1;
    let browserParent = null;
    let checkTimer = null;
    let checkSeq = 0;

    // Loading --------------------------------------------------------------

    async function loadStatus() {
        try {
            const s = await api('/config/status');
            const item = (label, value, cls = '') => `<div><dt>${label}</dt><dd${cls}>${value}</dd></div>`;
            $('status').innerHTML =
                item('Watcher', health(s.watcherHealth)) +
                item('Directories', count(s.totalWatchDirectories)) +
                item('Files watched', count(s.totalTrackedFiles)) +
                item('Checks every', `${esc(s.pollingInterval || 2)} s`) +
                item('Configuration file', esc(s.configPath), ' class="path"');
        } catch (error) {
            console.error('Status:', error);
        }
    }

    function health(h) {
        if (!h) return state('idle', 'Unknown');
        const last = h.lastPollAt ? new Date(h.lastPollAt).toLocaleTimeString() : 'never';
        const tip = `Last check: ${last}, took ${h.lastPollDurationMs || 0} ms${h.lastPollError ? `. ${h.lastPollError}` : ''}`;
        const n = h.problemPathCount || 0;
        const label = !h.running ? state('error', 'Stopped')
            : h.lastPollError ? state('error', 'Last check failed')
                : n > 0 ? state('warning', plural(n, 'path needs attention', 'paths need attention')) : state('ok', 'Running');
        return `<span title="${esc(tip)}">${label}</span>`;
    }

    async function loadDirectories() {
        try {
            directories = (await api('/config/watch-directories')).directories || [];
            renderDirectories();
        } catch (error) {
            $('directories').innerHTML = `<tr><td colspan="6"><div class="empty"><strong>Directories could not be loaded</strong>${esc(error.message)}</div></td></tr>`;
        }
    }

    async function loadPatterns() {
        try {
            patterns = (await api('/config/file-patterns')).patterns || [];
            $('patterns').innerHTML = patterns.map((p, i) => `
                <span class="chip">${esc(p)}<button class="btn btn-quiet btn-icon" type="button" data-pattern="${i}" aria-label="Remove ${esc(p)}" title="${patterns.length > 1 ? 'Remove' : 'At least one pattern is required'}"${patterns.length > 1 ? '' : ' disabled'}>${icon('close')}</button></span>`).join('');
        } catch (error) {
            $('patterns').textContent = `Patterns could not be loaded. ${error.message}`;
        }
    }

    async function loadEncodings() {
        try {
            const encodings = await api('/config/encodings');
            $('encoding').innerHTML = encodings.map(e => `<option value="${esc(e.value)}" title="${esc(e.description)}">${esc(e.label)}</option>`).join('');
        } catch (error) {
            $('encoding').innerHTML = '<option value="UTF-8">UTF-8</option>';
        }
    }

    async function loadSettings() {
        try {
            const s = await api('/config/settings');
            const max = s.maxIssuesDisplayed;
            const days = s.issueRetentionDays || 0;
            const rows = [
                ['Issues kept', max > 0 && max < 2147483647 ? `Up to ${count(max)}` : 'No limit'],
                ['Deleted when not seen for', days > 0 ? plural(days, 'day') : 'Never deleted'],
                ['Storage', (s.storageType || 'memory').toLowerCase() === 'h2' ? 'H2 database' : 'Memory, lost on restart'],
                ['Checks files every', `${s.pollingIntervalSeconds || 2} seconds`],
                ['Web port', s.webServerPort || 8080],
                ['Sound alerts', s.enableSound ? 'On' : 'Off'],
                ['Window title', s.windowTitle || 'Sentinel']
            ];
            $('settings').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
        } catch (error) {
            console.error('Settings:', error);
        }
    }

    // Directories ----------------------------------------------------------

    function watchState(d) {
        const known = {
            OK: ['ok', 'Watching'],
            EMPTY: ['warning', 'No matching files'],
            NOT_MATCHING: ['warning', 'File matches no pattern'],
            MISSING: ['error', 'Path not found'],
            ERROR: ['error', 'Cannot read path']
        }[d.watchState];
        return known || (d.exists ? ['ok', 'Watching'] : ['error', 'Path not found']);
    }

    function renderDirectories() {
        $('directories').innerHTML = directories.map((d, i) => {
            const [kind, label] = watchState(d);
            return `
            <tr>
                <td class="name">${esc(d.serverName) || '<span class="muted">Unnamed</span>'}</td>
                <td class="wide"><span class="mono">${esc(d.path)}</span>${d.description ? `<span class="sub">${esc(d.description)}</span>` : ''}</td>
                <td>${state(kind, label)}${kind !== 'ok' && d.watchMessage ? `<span class="sub">${esc(d.watchMessage)}</span>` : ''}</td>
                <td>${esc(d.encoding || 'UTF-8')}${d.useIconv ? '<span class="sub">With iconv</span>' : ''}</td>
                <td class="num">${count(d.trackedFileCount)}</td>
                <td class="actions">${d.serverName ? `<button class="btn btn-quiet btn-icon" type="button" data-remove="${i}" aria-label="Remove ${esc(d.serverName)}" title="Remove">${icon('trash')}</button>` : '<span class="muted" title="Set in watchPaths in the configuration file">From file</span>'}</td>
            </tr>`;
        }).join('') ||
            '<tr><td colspan="6"><div class="empty"><strong>Nothing is being watched</strong>Add a directory that contains log files to start.</div></td></tr>';
    }

    async function removeDirectory(d) {
        const yes = await confirmAction({
            title: `Stop watching ${d.serverName}?`,
            message: `New log lines in ${d.path} will no longer be checked. Issues already found are kept, and the files are not changed.`,
            action: 'Stop watching'
        });
        if (!yes) return;
        try {
            await api(`/config/watch-directories/${encodeURIComponent(d.serverName)}`, { method: 'DELETE' });
            toast(`Stopped watching ${d.serverName}`);
            loadDirectories();
            loadStatus();
        } catch (error) {
            toast(`The directory was not removed. ${error.message}`, 'error');
        }
    }

    // Add directory --------------------------------------------------------

    function wizardError(message) {
        const el = $('wizard').querySelector('[data-error]');
        el.textContent = message;
        el.hidden = !message;
    }

    function showStep(n) {
        step = n;
        wizardError('');
        [...$('steps').children].forEach((li, i) => {
            if (i + 1 === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
        });
        document.querySelectorAll('[data-step]').forEach(p => { p.hidden = Number(p.dataset.step) !== n; });
        $('wizardBack').hidden = n === 1;
        $('wizardNext').textContent = n === 3 ? 'Start watching' : 'Next';
        if (n === 1) $('path').focus();
        if (n === 2) $('serverName').focus();
    }

    function openWizard() {
        $('wizardForm').reset();
        $('encoding').value = 'UTF-8';
        $('pathResult').textContent = '';
        toggleBrowser(false);
        $('wizard').showModal();
        showStep(1);
    }

    /** Checks a path on the server and shows the result under the field. */
    async function checkPath() {
        const path = $('path').value.trim();
        const seq = ++checkSeq;
        const out = $('pathResult');
        if (!path) { out.textContent = ''; return null; }
        let result;
        try {
            result = await api(`/config/validate?path=${encodeURIComponent(path)}`);
        } catch (error) {
            result = { valid: false, error: error.message };
        }
        if (seq === checkSeq) {
            out.innerHTML = !result.valid ? state('error', result.error)
                : result.warning ? state('warning', result.warning)
                    : result.matchingFileCount > 0 ? state('ok', `${plural(result.matchingFileCount, 'matching file')} found`)
                        : state('warning', 'No matching files yet. New ones will be picked up.');
        }
        return result;
    }

    async function next(event) {
        event.preventDefault();
        const button = $('wizardNext');
        if (button.disabled) return;
        button.disabled = true;
        try {
            if (step === 1) {
                if (!$('path').value.trim()) return wizardError('Enter a path or browse to one.');
                const result = await checkPath();
                if (!result || !result.valid) return;
                if (!$('serverName').value) {
                    const parts = $('path').value.trim().split(/[/\\]/).filter(Boolean);
                    $('serverName').value = (parts.pop() || 'SERVER').toUpperCase().replace(/[^A-Z0-9]/g, '-');
                }
                showStep(2);
            } else if (step === 2) {
                if (!$('serverName').value.trim()) return wizardError('Enter a server name.');
                await preview();
                showStep(3);
            } else {
                await addDirectory();
            }
        } finally {
            button.disabled = false;
        }
    }

    async function preview() {
        const path = $('path').value.trim();
        const rows = [['Path', path], ['Server name', $('serverName').value.trim()], ['Encoding', $('encoding').value + ($('useIconv').checked ? ', with iconv' : '')]];
        if ($('description').value.trim()) rows.push(['Description', $('description').value.trim()]);
        $('summary').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
        try {
            const data = await api(`/config/preview?path=${encodeURIComponent(path)}`);
            const list = data.files || [];
            const total = data.totalMatchingFiles || 0;
            $('fileCount').textContent = `${plural(total, 'file')} will be watched`;
            $('fileList').hidden = !list.length;
            $('fileList').innerHTML = list.map(f => `<li><span class="mono">${esc(f.name)}</span><span class="muted num">${bytes(f.size)}</span></li>`).join('') +
                (data.truncated ? `<li class="muted">and ${count(total - list.length)} more</li>` : '');
        } catch (error) {
            $('fileCount').textContent = `Files could not be listed. ${error.message}`;
            $('fileList').hidden = true;
        }
    }

    async function addDirectory() {
        try {
            await api('/config/watch-directories/add', {
                method: 'POST',
                json: {
                    path: $('path').value.trim(),
                    serverName: $('serverName').value.trim(),
                    description: $('description').value.trim() || null,
                    encoding: $('encoding').value,
                    useIconv: $('useIconv').checked
                }
            });
            $('wizard').close();
            toast(`Now watching ${$('serverName').value.trim()}`);
            loadDirectories();
            loadStatus();
        } catch (error) {
            wizardError(error.message);
        }
    }

    // Folder browser -------------------------------------------------------

    function toggleBrowser(show) {
        $('browser').hidden = !show;
        $('browseBtn').setAttribute('aria-expanded', String(show));
        if (show) browse($('path').value.trim());
    }

    async function browse(path) {
        try {
            const data = await api(path ? `/config/browse?path=${encodeURIComponent(path)}` : '/config/browse');
            if (data.error) throw new Error(data.error);
            browserParent = data.parentPath || null;
            $('browserPath').textContent = data.currentPath;
            $('browserUp').disabled = !browserParent;
            $('browserList').innerHTML = (data.entries || []).map(e => {
                const info = e.isDirectory ? (e.logFileCount > 0 ? plural(e.logFileCount, 'log file') : '') : (e.isLogFile ? 'Log file' : '');
                return `<button type="button" data-path="${esc(e.path)}" data-dir="${e.isDirectory}">${icon(e.isDirectory ? 'folder' : 'file')}<span>${esc(e.name)}</span><span class="info">${info}</span></button>`;
            }).join('') || '<div class="empty">This folder is empty</div>';
        } catch (error) {
            $('browserList').innerHTML = `<div class="empty">${esc(error.message)}</div>`;
        }
    }

    // Patterns -------------------------------------------------------------

    function patternError(message) {
        const el = $('patternDialog').querySelector('[data-error]');
        el.textContent = message;
        el.hidden = !message;
    }

    async function addPattern(event) {
        event.preventDefault();
        const pattern = $('pattern').value.trim();
        if (!pattern) return patternError('Enter a pattern, for example *.log');
        try {
            await api('/config/file-patterns/add', { method: 'POST', json: { pattern } });
            $('patternDialog').close();
            toast(`Pattern ${pattern} added`);
            loadPatterns();
        } catch (error) {
            patternError(error.message);
        }
    }

    async function removePattern(pattern) {
        const yes = await confirmAction({
            title: `Remove ${pattern}?`,
            message: 'Files that match only this pattern will no longer be watched.',
            action: 'Remove pattern'
        });
        if (!yes) return;
        try {
            await api(`/config/file-patterns/${encodeURIComponent(pattern)}`, { method: 'DELETE' });
            toast(`Pattern ${pattern} removed`);
            loadPatterns();
        } catch (error) {
            toast(`The pattern was not removed. ${error.message}`, 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('addDirectory').addEventListener('click', openWizard);
        $('directories').addEventListener('click', e => {
            const b = e.target.closest('[data-remove]');
            if (b) removeDirectory(directories[b.dataset.remove]);
        });
        $('wizardForm').addEventListener('submit', next);
        $('wizardBack').addEventListener('click', () => showStep(step - 1));
        $('path').addEventListener('input', () => {
            clearTimeout(checkTimer);
            checkTimer = setTimeout(checkPath, 300);
        });
        $('browseBtn').addEventListener('click', () => toggleBrowser($('browser').hidden));
        $('browserUp').addEventListener('click', () => { if (browserParent) browse(browserParent); });
        $('browserList').addEventListener('click', e => {
            const b = e.target.closest('[data-path]');
            if (!b) return;
            $('path').value = b.dataset.path;
            checkPath();
            if (b.dataset.dir === 'true') browse(b.dataset.path);
        });

        $('addPattern').addEventListener('click', () => {
            $('patternForm').reset();
            patternError('');
            $('patternDialog').showModal();
            $('pattern').focus();
        });
        $('patternForm').addEventListener('submit', addPattern);
        $('patterns').addEventListener('click', e => {
            const b = e.target.closest('[data-pattern]');
            if (b) removePattern(patterns[b.dataset.pattern]);
        });

        loadStatus();
        loadDirectories();
        loadPatterns();
        loadEncodings();
        loadSettings();
        setInterval(() => {
            if (!document.hidden) {
                loadStatus();
                loadDirectories();
            }
        }, 30000);
    });
})();
