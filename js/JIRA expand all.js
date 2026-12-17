// ==UserScript==
// @name         JIRA expand all
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  auto-expand what new Jira collapses on the issue view: child work items, linked work items, description
// @author       You
// @match        https://tinypass.atlassian.net/*
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // Every target is a toggle button: clicking it expands, clicking it again collapses. So a button
    // is clicked only while it says "collapsed", and only once per page/issue: when the user
    // collapses it by hand, it stays collapsed.
    //
    // Do not auto-load huge epics (one has 1118 children); the button stays for a manual click.
    const MAX_AUTO = 500;

    // Child and linked work items panels are server-rendered with 5 rows and a footer button:
    //   "Show more child work items  5 of 11" -> (spinner, empty text) -> "Show less child work items  11 of 11".
    // Expanding fetches and renders all rows at once (checked on an epic with 176 children).
    // The only digits in the button are the counter.
    function panelState(btn) {
        const m = btn.textContent.match(/(\d+)\D+(\d+)\D*$/);
        if (m == null) {
            return 'busy'; // loading spinner
        }
        const shown = Number(m[1]), total = Number(m[2]);
        if (shown >= total) {
            return 'expanded';
        }
        return total > MAX_AUTO ? 'busy' : 'collapsed';
    }

    // The description is clipped to max-height 480px with a "Show full description" /
    // "Hide full description" button that carries aria-expanded.
    function ariaState(btn) {
        const v = btn.getAttribute('aria-expanded');
        return v === 'true' ? 'expanded' : v === 'false' ? 'collapsed' : 'busy';
    }

    const TARGETS = [
        {selector: '[data-testid="child-issues-panel.show-all"]', state: panelState},
        {selector: '[data-testid="issue-view-content-issue-links.show-all"]', state: panelState},
        {selector: '[data-testid="description-field.description-truncation.toggle"]', state: ariaState},
    ];

    // A click on a server-rendered button before React hydrates it is a no-op (its state does
    // not change), so a click is repeated while the button still says "collapsed".
    const RETRY_MS = 2000;

    const clicks = new WeakMap(); // button -> {href, at, expanded}

    function expand() {
        TARGETS.forEach(target => document.querySelectorAll(target.selector).forEach(btn => {
            let st = clicks.get(btn);
            // the same button node may be reused when another issue opens (SPA, board modal)
            if (st == null || st.href !== location.href) {
                st = {href: location.href, at: 0, expanded: false};
                clicks.set(btn, st);
            }
            const state = target.state(btn);
            if (state === 'expanded') {
                st.expanded = true;
                return;
            }
            if (state !== 'collapsed' || st.expanded || Date.now() - st.at < RETRY_MS) {
                return;
            }
            st.at = Date.now();
            btn.click();
        }));
    }

    let scheduled = false;
    new MutationObserver(() => {
        if (!scheduled) {
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                expand();
            });
        }
    }).observe(document.documentElement, {
        childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-expanded'],
    });
    // hydration changes no DOM, so a retry needs a timer as well
    setInterval(expand, RETRY_MS);
})();
