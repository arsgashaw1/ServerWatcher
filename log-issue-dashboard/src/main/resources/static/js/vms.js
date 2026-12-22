/**
 * VMs page: list, add, edit and remove. Passwords stay hidden until asked for.
 */
(function () {
    'use strict';

    const { icon, esc, api, toast, copy, confirmAction } = UI;
    const $ = id => document.getElementById(id);
    const shown = new Set();
    let vms = [];
    let editing = null;

    async function load() {
        try {
            vms = (await api('/infra/vms')).vms || [];
            render();
        } catch (error) {
            $('rows').innerHTML = `<tr><td colspan="5"><div class="empty"><strong>VMs could not be loaded</strong>${esc(error.message)}</div></td></tr>`;
        }
    }

    function passwordCell(vm) {
        if (!vm.password) return '<span class="muted">Not set</span>';
        const visible = shown.has(vm.id);
        return `<span class="secret">
            <span class="mono">${visible ? esc(vm.password) : '<span aria-label="Hidden">••••••••</span>'}</span>
            <button class="btn btn-quiet btn-icon" type="button" data-show="${vm.id}" aria-label="${visible ? 'Hide' : 'Show'} password for ${esc(vm.vmName)}" title="${visible ? 'Hide' : 'Show'}">${icon(visible ? 'eyeoff' : 'eye')}</button>
            <button class="btn btn-quiet btn-icon" type="button" data-copy="${vm.id}" aria-label="Copy password for ${esc(vm.vmName)}" title="Copy">${icon('copy')}</button>
        </span>`;
    }

    function portalCell(text) {
        const value = (text || '').trim();
        return /^https?:\/\/\S+$/i.test(value)
            ? `<a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value)}</a>` : esc(value);
    }

    function render() {
        $('rows').innerHTML = vms.map(vm => `
            <tr>
                <td class="name">${esc(vm.vmName)}</td>
                <td>${esc(vm.loginUsername) || '<span class="muted">Not set</span>'}</td>
                <td>${passwordCell(vm)}</td>
                <td class="wide">${portalCell(vm.vmStartCredentialPortal)}</td>
                <td class="actions">
                    <button class="btn btn-quiet btn-icon" type="button" data-edit="${vm.id}" aria-label="Edit ${esc(vm.vmName)}" title="Edit">${icon('edit')}</button>
                    <button class="btn btn-quiet btn-icon" type="button" data-delete="${vm.id}" aria-label="Delete ${esc(vm.vmName)}" title="Delete">${icon('trash')}</button>
                </td>
            </tr>`).join('') ||
            '<tr><td colspan="5"><div class="empty"><strong>No VMs yet</strong>Add the first one to share how to sign in to it.</div></td></tr>';
    }

    function showError(message) {
        const el = $('editor').querySelector('[data-error]');
        el.textContent = message;
        el.hidden = !message;
    }

    function setPasswordVisible(visible) {
        $('vmPassword').type = visible ? 'text' : 'password';
        $('togglePassword').innerHTML = icon(visible ? 'eyeoff' : 'eye');
        $('togglePassword').setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
    }

    function open(vm) {
        editing = vm ? vm.id : null;
        $('editorTitle').textContent = vm ? 'Edit VM' : 'Add VM';
        $('vmName').value = vm ? vm.vmName || '' : '';
        $('loginUsername').value = vm ? vm.loginUsername || '' : '';
        $('vmPassword').value = vm ? vm.password || '' : '';
        $('portal').value = vm ? vm.vmStartCredentialPortal || '' : '';
        setPasswordVisible(false);
        showError('');
        $('editor').showModal();
        $('vmName').focus();
    }

    async function save(event) {
        event.preventDefault();
        const vmName = $('vmName').value.trim();
        if (!vmName) {
            showError('Enter a name.');
            $('vmName').focus();
            return;
        }
        try {
            await api(editing === null ? '/infra/vms' : `/infra/vms/${editing}`, {
                method: editing === null ? 'POST' : 'PUT',
                json: {
                    vmName,
                    loginUsername: $('loginUsername').value.trim(),
                    password: $('vmPassword').value,
                    vmStartCredentialPortal: $('portal').value.trim()
                }
            });
            $('editor').close();
            toast(editing === null ? 'VM added' : 'VM saved');
            load();
        } catch (error) {
            showError(error.message);
        }
    }

    async function remove(vm) {
        const yes = await confirmAction({
            title: `Delete ${vm.vmName}?`,
            message: 'Its sign-in details are removed for everyone. This cannot be undone.',
            action: 'Delete VM'
        });
        if (!yes) return;
        try {
            await api(`/infra/vms/${vm.id}`, { method: 'DELETE' });
            toast('VM deleted');
            load();
        } catch (error) {
            toast(`VM was not deleted. ${error.message}`, 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('addBtn').addEventListener('click', () => open(null));
        $('editorForm').addEventListener('submit', save);
        $('togglePassword').addEventListener('click', () => setPasswordVisible($('vmPassword').type === 'password'));
        $('rows').addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            const [action, id] = Object.entries(b.dataset)[0];
            const vm = vms.find(v => String(v.id) === id);
            if (!vm) return;
            if (action === 'edit') open(vm);
            if (action === 'delete') remove(vm);
            if (action === 'copy') copy(vm.password, 'Password copied');
            if (action === 'show') {
                if (shown.has(vm.id)) shown.delete(vm.id); else shown.add(vm.id);
                render();
                document.querySelector(`[data-show="${vm.id}"]`).focus();
            }
        });
        load();
    });
})();
