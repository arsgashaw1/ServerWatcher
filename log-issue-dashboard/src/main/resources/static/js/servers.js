/**
 * Servers page: list, add, edit and remove.
 */
(function () {
    'use strict';

    const { icon, esc, api, toast, confirmAction } = UI;
    const $ = id => document.getElementById(id);
    let servers = [];
    let editing = null;

    async function load() {
        try {
            servers = (await api('/infra/servers')).servers || [];
            render();
        } catch (error) {
            $('rows').innerHTML = `<tr><td colspan="5"><div class="empty"><strong>Servers could not be loaded</strong>${esc(error.message)}</div></td></tr>`;
        }
    }

    function render() {
        $('rows').innerHTML = servers.map(s => `
            <tr>
                <td class="name">${esc(s.serverName)}</td>
                <td>${esc(s.dbType) || '<span class="muted">None</span>'}</td>
                <td class="num">${s.port || '<span class="muted">Not set</span>'}</td>
                <td class="wide">${esc(s.note)}</td>
                <td class="actions">
                    <button class="btn btn-quiet btn-icon" type="button" data-edit="${s.id}" aria-label="Edit ${esc(s.serverName)}" title="Edit">${icon('edit')}</button>
                    <button class="btn btn-quiet btn-icon" type="button" data-delete="${s.id}" aria-label="Delete ${esc(s.serverName)}" title="Delete">${icon('trash')}</button>
                </td>
            </tr>`).join('') ||
            '<tr><td colspan="5"><div class="empty"><strong>No servers yet</strong>Add the first one to share its details with your team.</div></td></tr>';
    }

    function showError(message) {
        const el = $('editor').querySelector('[data-error]');
        el.textContent = message;
        el.hidden = !message;
    }

    function open(server) {
        editing = server ? server.id : null;
        $('editorTitle').textContent = server ? 'Edit server' : 'Add server';
        $('serverName').value = server ? server.serverName || '' : '';
        $('port').value = server && server.port ? server.port : '';
        $('note').value = server ? server.note || '' : '';
        const type = server ? server.dbType || '' : '';
        const select = $('dbType');
        select.value = type;
        // Keep a type the list does not know, so that saving does not erase it
        if (type && select.value !== type) select.add(new Option(type, type, true, true));
        showError('');
        $('editor').showModal();
        $('serverName').focus();
    }

    async function save(event) {
        event.preventDefault();
        const serverName = $('serverName').value.trim();
        if (!serverName) {
            showError('Enter a name.');
            $('serverName').focus();
            return;
        }
        try {
            await api(editing === null ? '/infra/servers' : `/infra/servers/${editing}`, {
                method: editing === null ? 'POST' : 'PUT',
                json: { serverName, dbType: $('dbType').value, port: parseInt($('port').value, 10) || 0, note: $('note').value.trim() }
            });
            $('editor').close();
            toast(editing === null ? 'Server added' : 'Server saved');
            load();
        } catch (error) {
            showError(error.message);
        }
    }

    async function remove(server) {
        const yes = await confirmAction({
            title: `Delete ${server.serverName}?`,
            message: 'Its details are removed for everyone. This cannot be undone.',
            action: 'Delete server'
        });
        if (!yes) return;
        try {
            await api(`/infra/servers/${server.id}`, { method: 'DELETE' });
            toast('Server deleted');
            load();
        } catch (error) {
            toast(`Server was not deleted. ${error.message}`, 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('addBtn').addEventListener('click', () => open(null));
        $('editorForm').addEventListener('submit', save);
        $('rows').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            const server = servers.find(s => String(s.id) === (b.dataset.edit || b.dataset.delete));
            if (!server) return;
            if (b.dataset.edit) open(server); else remove(server);
        });
        load();
    });
})();
