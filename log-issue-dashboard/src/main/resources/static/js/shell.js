/**
 * Shared page frame and helpers for every Sentinel page.
 * Loaded in <head> without defer so the theme is set before the first paint.
 */
(function () {
    'use strict';

    const storage = {
        get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private mode */ } }
    };

    const prefersDark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = storage.get('theme') || (prefersDark ? 'dark' : 'light');

    const PATHS = {
        issues: '<path d="M3 4h12M3 9h12M3 14h7"/>',
        server: '<rect x="2.5" y="3" width="13" height="5" rx="1"/><rect x="2.5" y="10" width="13" height="5" rx="1"/><path d="M5.5 5.5h.01M5.5 12.5h.01"/>',
        vm: '<rect x="2" y="3" width="14" height="9" rx="1"/><path d="M6.5 15.5h5M9 12v3.5"/>',
        dump: '<ellipse cx="9" cy="4.5" rx="6" ry="2"/><path d="M3 4.5v9c0 1.1 2.7 2 6 2s6-.9 6-2v-9M3 9c0 1.1 2.7 2 6 2s6-.9 6-2"/>',
        config: '<path d="M2.5 5h7M13.5 5h2M2.5 13h2M8.500 13h7"/><circle cx="11.500" cy="5" r="2"/><circle cx="6.500" cy="13" r="2"/>',
        search: '<circle cx="8" cy="8" r="4.500"/><path d="M11.500 11.500 15.500 15.500"/>',
        close: '<path d="m4.500 4.500 9 9M13.500 4.500l-9 9"/>',
        refresh: '<path d="M15 9a6 6 0 1 1-1.800-4.300M15 2.500v3h-3"/>',
        sun: '<circle cx="9" cy="9" r="3"/><path d="M9 1.500v2M9 14.500v2M1.500 9h2M14.500 9h2M3.700 3.700l1.400 1.400M12.900 12.900l1.400 1.400M3.700 14.300l1.400-1.400M12.900 5.100l1.400-1.400"/>',
        moon: '<path d="M15 10.500A6.500 6.500 0 0 1 7.500 3a6.500 6.500 0 1 0 7.500 7.500Z"/>',
        bell: '<path d="M4 12.500V8a5 5 0 0 1 10 0v4.500l1 1H3zM7.500 15.500h3"/>',
        belloff: '<path d="M4 12.500V8a5 5 0 0 1 .8-2.700M7 3.400A5 5 0 0 1 14 8v3M3 13.500h10.500M7.500 15.500h3M2 2l14 14"/>',
        eye: '<path d="M1.500 9S4 4 9 4s7.500 5 7.500 5-2.500 5-7.500 5S1.500 9 1.500 9Z"/><circle cx="9" cy="9" r="2"/>',
        eyeoff: '<path d="M4 5.200C2.400 6.600 1.500 9 1.500 9S4 14 9 14c1.300 0 2.500-.3 3.500-.8M7.500 4.200C8 4.100 8.500 4 9 4c5 0 7.500 5 7.500 5s-.6 1.200-1.800 2.400M2 2l14 14"/>',
        copy: '<rect x="6" y="6" width="9" height="9" rx="1"/><path d="M3 12V4a1 1 0 0 1 1-1h8"/>',
        edit: '<path d="m3 15 .8-3.500L12 3.300l2.700 2.700-8.200 8.200zM10.300 5l2.700 2.700"/>',
        trash: '<path d="M3 5h12M7 5V3h4v2M4.500 5l.7 10h7.600l.7-10M7.500 8v4.500M10.500 8v4.500"/>',
        play: '<path d="M5.500 3.500v11l9-5.500z"/>',
        plus: '<path d="M9 3.500v11M3.500 9h11"/>',
        download: '<path d="M9 2.500v8.500M5.500 8 9 11.500 12.500 8M3 15h12"/>',
        prev: '<path d="M11 4 6 9l5 5"/>',
        next: '<path d="m7 4 5 5-5 5"/>',
        up: '<path d="M9 14.500v-11M4.500 8 9 3.500 13.500 8"/>',
        folder: '<path d="M2 14V4h5l1.500 2H16v8z"/>',
        file: '<path d="M4 2h6.500L14 5.500V16H4zM10 2v4h4"/>',
        check: '<path d="m3.500 9.500 3.500 3.500 7.500-8"/>',
        warn: '<path d="M9 2.500 16.500 15h-15zM9 7v4M9 13h.01"/>',
        fail: '<circle cx="9" cy="9" r="6.500"/><path d="m6.700 6.700 4.600 4.600M11.300 6.700l-4.600 4.600"/>',
        clock: '<circle cx="9" cy="9" r="6.500"/><path d="M9 5.500V9l2.500 1.500"/>'
    };

    function icon(name) {
        return `<svg class="icon" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
    }

    /** Escapes text for element content and for quoted attributes. */
    function esc(value) {
        if (value === null || value === undefined) return '';
        return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /** Fetches JSON; rejects with the server's own error message when the request fails. */
    async function api(url, options = {}) {
        if (options.json !== undefined) {
            options = { ...options, body: JSON.stringify(options.json), headers: { 'Content-Type': 'application/json' } };
            delete options.json;
        }
        let response;
        try {
            response = await fetch(url, options);
        } catch (e) {
            throw new Error('Cannot reach the Sentinel server. Check that it is running.');
        }
        let data = null;
        try { data = await response.json(); } catch (e) { /* empty or non-JSON body */ }
        if (!response.ok || (data && data.success === false)) {
            throw new Error((data && data.error) || `The server answered with status ${response.status}`);
        }
        return data || {};
    }

    function toast(message, kind = '') {
        let box = document.querySelector('.toasts');
        if (!box) {
            box = document.createElement('div');
            box.className = 'toasts';
            box.setAttribute('role', 'status');
            // A popover is drawn above open dialogs
            if ('popover' in box) box.popover = 'manual';
            document.body.appendChild(box);
        }
        const el = document.createElement('div');
        el.className = `toast ${kind}`;
        el.textContent = message;
        box.appendChild(el);
        if (box.showPopover) {
            if (box.matches(':popover-open')) box.hidePopover();
            box.showPopover();
        }
        setTimeout(() => {
            el.remove();
            if (!box.children.length && box.hidePopover && box.matches(':popover-open')) box.hidePopover();
        }, kind === 'error' ? 8000 : 4500);
    }

    async function copy(text, done) {
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                // The Clipboard API needs HTTPS; internal deployments are usually plain HTTP
                const area = document.createElement('textarea');
                area.value = text;
                area.style.cssText = 'position:fixed;opacity:0';
                document.body.appendChild(area);
                area.select();
                const ok = document.execCommand('copy');
                area.remove();
                if (!ok) throw new Error('copy rejected');
            }
            toast(done);
        } catch (e) {
            toast('Could not copy. Select the text and copy it manually.', 'error');
        }
    }

    /** Asks before a destructive action. Resolves true only when the action button is used. */
    function confirmAction({ title, message, action }) {
        return new Promise(resolve => {
            const d = document.createElement('dialog');
            d.setAttribute('aria-labelledby', 'confirmTitle');
            d.innerHTML = `
                <div class="dialog-head"><h2 id="confirmTitle">${esc(title)}</h2></div>
                <div class="dialog-body"><p>${esc(message)}</p></div>
                <div class="dialog-foot">
                    <button class="btn" type="button" data-answer="no" autofocus>Cancel</button>
                    <button class="btn btn-danger" type="button" data-answer="yes">${esc(action)}</button>
                </div>`;
            document.body.appendChild(d);
            d.addEventListener('click', e => {
                const b = e.target.closest('[data-answer]');
                if (b) d.close(b.dataset.answer);
            });
            d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'yes'); });
            d.showModal();
        });
    }

    function bytes(n) {
        if (!n) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
        return `${parseFloat((n / Math.pow(1024, i)).toFixed(1))} ${units[i]}`;
    }

    const count = n => Number(n || 0).toLocaleString('en-US');
    const plural = (n, one, many) => `${count(n)} ${n === 1 ? one : many || one + 's'}`;

    const STATE_ICONS = { ok: 'check', warning: 'warn', error: 'fail', idle: 'clock' };
    const state = (kind, label) => `<span class="state state-${kind}">${icon(STATE_ICONS[kind])}${esc(label)}</span>`;

    const PAGES = [
        ['/', 'Dashboard', 'issues'],
        ['/servers.html', 'Servers', 'server'],
        ['/vms.html', 'VMs', 'vm'],
        ['/dump-processing.html', 'Dump processing', 'dump'],
        ['/config.html', 'Config', 'config']
    ];

    function setThemeButton(button) {
        const dark = document.documentElement.dataset.theme === 'dark';
        const label = dark ? 'Light theme' : 'Dark theme';
        button.innerHTML = `${icon(dark ? 'sun' : 'moon')}<span class="label">${label}</span>`;
        button.title = `Switch to the ${label.toLowerCase()}`;
    }

    function buildFrame() {
        document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));

        const rail = document.getElementById('rail');
        const here = location.pathname === '/index.html' ? '/' : location.pathname;
        const extras = rail.innerHTML;
        rail.innerHTML = `
            <a class="brand" href="/">
                <svg viewBox="0 0 64 64" aria-hidden="true"><path fill="#ffffff" d="M24 4 37 16H11ZM8 32H40V39H8ZM14 44H34L38 60H10Z"/><path fill="#f0b429" d="M15 19H33V28H15ZM37 19 62 10V37L37 28Z"/></svg>
                Sentinel
            </a>
            <nav aria-label="Main">
                ${PAGES.map(([href, label, i]) => `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${icon(i)}${label}</a>`).join('')}
            </nav>
            <div class="rail-foot">${extras}<button class="rail-tool" type="button" id="themeToggle"></button></div>`;

        const theme = document.getElementById('themeToggle');
        setThemeButton(theme);
        theme.addEventListener('click', () => {
            const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
            document.documentElement.dataset.theme = next;
            storage.set('theme', next);
            setThemeButton(theme);
        });

        // Any [data-close] button closes its dialog; so does a click on the backdrop
        document.addEventListener('click', e => {
            const closer = e.target.closest('[data-close]');
            if (closer) closer.closest('dialog').close();
        });
        document.querySelectorAll('dialog').forEach(d => {
            let downOnBackdrop = false;
            d.addEventListener('mousedown', e => { downOnBackdrop = e.target === d; });
            d.addEventListener('click', e => { if (e.target === d && downOnBackdrop) d.close(); });
        });
    }

    document.addEventListener('DOMContentLoaded', buildFrame);

    window.UI = { icon, esc, api, toast, copy, confirmAction, bytes, count, plural, state, storage };
})();
