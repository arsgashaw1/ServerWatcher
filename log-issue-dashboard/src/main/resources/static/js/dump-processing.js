/**
 * Dump processing page: extraction configurations and the files each one has handled.
 */
(function () {
    'use strict';

    const { icon, esc, api, toast, copy, confirmAction, bytes, count, state } = UI;
    const $ = id => document.getElementById(id);

    const FILE_STATES = {
        PENDING: ['idle', 'Queued'],
        PROCESSING: ['idle', 'Processing'],
        COMPLETED: ['ok', 'Completed'],
        COMPLETED_WITH_ERRORS: ['warning', 'With errors'],
        FAILED: ['error', 'Failed']
    };
    const FIELDS = ['serverName', 'dbType', 'dbFolder', 'dumpFolder', 'javaPath'];

    let configs = [];
    let files = [];
    let openConfig = null;
    let filter = '';
    let editing = null;

    // Loading --------------------------------------------------------------

    async function loadConfigs() {
        try {
            configs = (await api('/dump/configs')).configs || [];
            renderConfigs();
        } catch (error) {
            $('rows').innerHTML = `<tr><td colspan="7"><div class="empty"><strong>Configurations could not be loaded</strong>${esc(error.message)}</div></td></tr>`;
        }
    }

    async function loadStatus() {
        try {
            const s = await api('/dump/status');
            const item = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
            $('status').innerHTML =
                item('Watcher', s.watcherRunning ? state('ok', 'Running') : state('error', 'Stopped')) +
                item('Enabled', `${count(s.enabledConfigCount)} of ${count(s.configCount)}`) +
                item('Queued', count(s.totalPending)) +
                item('Processing', count(s.currentlyProcessing)) +
                item('Completed', count(s.totalCompleted)) +
                item('With errors', count(s.totalCompletedWithErrors)) +
                item('Failed', count(s.totalFailed));
        } catch (error) {
            console.error('Status:', error);
        }
    }

    async function loadFiles(id, reveal) {
        try {
            const data = await api(`/dump/configs/${id}/files`);
            if (openConfig !== id) filter = '';
            openConfig = id;
            files = data.files || [];
            $('filesTitle').textContent = `Files for ${data.serverName}`;
            $('filesSection').hidden = false;
            renderFiles();
            renderConfigs();
            if (reveal) $('filesTitle').focus();
        } catch (error) {
            toast(`Files could not be loaded. ${error.message}`, 'error');
        }
    }

    function refresh() {
        loadConfigs();
        loadStatus();
        if (openConfig !== null) loadFiles(openConfig);
    }

    // Rendering ------------------------------------------------------------

    function lastRun(c) {
        if (!c.lastRunTime) return '<span class="muted">Never</span>';
        const kind = { SUCCESS: ['ok', 'Succeeded'], FAILED: ['error', 'Failed'], RUNNING: ['idle', 'Running'] }[c.lastRunStatus]
            || ['warning', c.lastRunStatus || 'Unknown'];
        return `${state(...kind)}<span class="sub num">${esc(dateTime(c.lastRunTime))}</span>`;
    }

    function fileSummary(s) {
        if (!s || !s.total) return 'No files yet';
        const parts = [[s.pending, 'queued'], [s.processing, 'processing'], [s.completed, 'completed'], [s.completedWithErrors, 'with errors'], [s.failed, 'failed']];
        return parts.filter(([n]) => n).map(([n, label]) => `${count(n)} ${label}`).join(', ');
    }

    function renderConfigs() {
        $('rows').innerHTML = configs.map(c => `
            <tr aria-selected="${c.id === openConfig}">
                <td><button class="row-link" type="button" data-files="${c.id}" title="Show files">${esc(c.serverName)}</button></td>
                <td>${esc({ SQLITE: 'SQLite', DATACOM: 'Datacom' }[c.dbType] || c.dbType)}</td>
                <td class="wide mono">${esc(c.dumpFolder)}</td>
                <td class="num">${esc(c.thresholdMinutes)} min</td>
                <td>${c.enabled ? state('ok', 'Enabled') : state('idle', 'Paused')}<span class="sub">${fileSummary(c.stats)}</span></td>
                <td>${lastRun(c)}</td>
                <td class="actions">
                    <button class="btn" type="button" data-run="${c.id}">${icon('play')}Run now</button>
                    <button class="btn btn-quiet btn-icon" type="button" data-edit="${c.id}" aria-label="Edit ${esc(c.serverName)}" title="Edit">${icon('edit')}</button>
                    <button class="btn btn-quiet btn-icon" type="button" data-delete="${c.id}" aria-label="Delete ${esc(c.serverName)}" title="Delete">${icon('trash')}</button>
                </td>
            </tr>`).join('') ||
            '<tr><td colspan="7"><div class="empty"><strong>No configurations yet</strong>Add one to start extracting dumps from a folder.</div></td></tr>';
    }

    function renderFiles() {
        const counts = {};
        files.forEach(f => { counts[f.status] = (counts[f.status] || 0) + 1; });
        $('fileFilters').innerHTML = [['', 'All', files.length], ...Object.entries(FILE_STATES).map(([k, [, label]]) => [k, label, counts[k] || 0])]
            .map(([k, label, n]) => `<button type="button" data-filter="${k}" aria-pressed="${k === filter}">${label} <span class="num">${count(n)}</span></button>`).join('');

        const visible = files.filter(f => !filter || f.status === filter);
        $('fileRows').innerHTML = visible.map(f => `
            <tr>
                <td class="wide mono" title="${esc(f.filePath)}">${esc(f.fileName)}</td>
                <td class="num">${bytes(f.fileSize)}</td>
                <td class="num" title="${esc(dateTime(f.firstSeenTime))}">${timeAgo(f.firstSeenTime)}</td>
                <td>${state(...(FILE_STATES[f.status] || ['idle', f.status]))}</td>
                <td class="num">${count(f.retryCount)}${f.retryCount > 0 && f.status === 'FAILED' ? '<span class="sub">Gave up</span>' : ''}</td>
                <td class="num">${duration(f)}</td>
                <td>${f.processOutput ? `<button class="btn" type="button" data-output="${f.id}">View output</button>` : '<span class="muted">None</span>'}</td>
            </tr>`).join('') ||
            `<tr><td colspan="7"><div class="empty">${files.length ? 'No files in this state' : 'No files have arrived in this folder yet'}</div></td></tr>`;
    }

    // Any line that reports a problem, so that it stands out in long output
    const PROBLEM = /exception\b|SQL\s*Error|SQLSTATE|^\s*ERROR\b|\bFATAL\b|OutOfMemory|extraction\s+failed|connection\s+failed|unable\s+to\s+(open|read|write|connect)/i;

    function showOutput(file) {
        $('outputDialogTitle').textContent = `Output for ${file.fileName}`;
        $('output').innerHTML = file.processOutput.split('\n').map(line =>
            PROBLEM.test(line) ? `<span class="cause-line">${esc(line)}</span>`
                : /^\s*at\s/.test(line) ? `<span class="frame-line">${esc(line)}</span>` : esc(line)).join('\n');
        $('copyOutput').onclick = () => copy(file.processOutput, 'Output copied');
        $('outputDialog').showModal();
    }

    // Editing --------------------------------------------------------------

    function formValues() {
        const values = { thresholdMinutes: parseInt($('thresholdMinutes').value, 10) || 1, enabled: $('enabled').checked };
        FIELDS.forEach(f => { values[f] = $(f).value.trim(); });
        return values;
    }

    function showNote(message, kind = 'error') {
        const el = $('editor').querySelector('[data-error]');
        el.className = `note note-${kind}`;
        el.textContent = message;
        el.hidden = !message;
        if (message) el.scrollIntoView({ block: 'nearest' });
    }

    function open(config) {
        editing = config ? config.id : null;
        $('editorTitle').textContent = config ? `Edit ${config.serverName}` : 'Add configuration';
        FIELDS.forEach(f => { $(f).value = config ? config[f] || '' : ''; });
        $('thresholdMinutes').value = config ? config.thresholdMinutes || 1 : 1;
        $('enabled').checked = config ? config.enabled !== false : true;
        showNote('');
        previewCommand();
        $('editor').showModal();
        $('serverName').focus();
    }

    function previewCommand() {
        const v = formValues();
        const quote = p => `'${p.replace(/'/g, "'\\''")}'`;
        $('command').textContent = `cd ${quote(v.dbFolder || '<script folder>')} && ./ExtractMDB.do.sh ${v.dbType || '<type>'} ${quote(v.javaPath || '<java path>')} ${quote(v.dumpFolder || '<dump folder>')}`;
    }

    async function save(event) {
        event.preventDefault();
        try {
            await api(editing === null ? '/dump/configs' : `/dump/configs/${editing}`, {
                method: editing === null ? 'POST' : 'PUT', json: formValues()
            });
            $('editor').close();
            toast(editing === null ? 'Configuration added' : 'Configuration saved');
            refresh();
        } catch (error) {
            showNote(error.message);
        }
    }

    async function validate() {
        try {
            const { enabled, ...values } = formValues();
            const result = await api('/dump/validate', { method: 'POST', json: values });
            if (result.valid) showNote('These settings work.', 'ok'); else showNote(result.error || 'These settings do not work.');
        } catch (error) {
            showNote(error.message);
        }
    }

    async function remove(config) {
        const yes = await confirmAction({
            title: `Delete ${config.serverName}?`,
            message: 'New dumps in its folder will no longer be processed, and its file history is deleted. The dump files stay where they are.',
            action: 'Delete configuration'
        });
        if (!yes) return;
        try {
            await api(`/dump/configs/${config.id}`, { method: 'DELETE' });
            if (openConfig === config.id) closeFiles();
            toast('Configuration deleted');
            refresh();
        } catch (error) {
            toast(`Configuration was not deleted. ${error.message}`, 'error');
        }
    }

    async function run(config) {
        try {
            const data = await api(`/dump/configs/${config.id}/run`, { method: 'POST' });
            toast(data.message || `Started processing for ${config.serverName}`);
            setTimeout(refresh, 2000);
        } catch (error) {
            toast(`Processing did not start. ${error.message}`, 'error');
        }
    }

    function closeFiles() {
        openConfig = null;
        files = [];
        $('filesSection').hidden = true;
        renderConfigs();
    }

    // Formatting -----------------------------------------------------------

    function dateTime(value) {
        const d = new Date(value);
        return isNaN(d) ? String(value || '') : d.toLocaleString();
    }

    function timeAgo(value) {
        const mins = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
        if (isNaN(mins)) return '';
        if (mins < 1) return 'Just now';
        if (mins < 60) return `${mins} min ago`;
        const hours = Math.floor(mins / 60);
        return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
    }

    function duration(f) {
        if (f.status === 'PROCESSING') return '<span class="muted">Still running</span>';
        if (!f.processStartTime || !f.processEndTime) return '';
        const s = Math.max(0, Math.round((new Date(f.processEndTime) - new Date(f.processStartTime)) / 1000));
        if (s < 60) return `${s} s`;
        if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
        return `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('addBtn').addEventListener('click', () => open(null));
        $('editorForm').addEventListener('submit', save);
        $('editorForm').addEventListener('input', previewCommand);
        $('validateBtn').addEventListener('click', validate);
        $('closeFiles').addEventListener('click', closeFiles);
        $('rows').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            const [action, id] = Object.entries(b.dataset)[0];
            const config = configs.find(c => String(c.id) === id);
            if (!config) return;
            ({ files: () => loadFiles(config.id, true), run: () => run(config), edit: () => open(config), delete: () => remove(config) })[action]();
        });
        $('fileFilters').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            filter = b.dataset.filter;
            renderFiles();
            $('fileFilters').querySelector(`[data-filter="${filter}"]`).focus();
        });
        $('fileRows').addEventListener('click', e => {
            const b = e.target.closest('[data-output]');
            if (b) showOutput(files.find(f => String(f.id) === b.dataset.output));
        });

        refresh();
        setInterval(() => { if (!document.hidden) loadStatus(); }, 30000);
        setInterval(() => { if (!document.hidden) loadConfigs(); }, 60000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) loadStatus(); });
    });
})();
