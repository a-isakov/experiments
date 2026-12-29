// ==UserScript==
// @name         JIRA blockers
// @namespace    http://tampermonkey.net/
// @version      3.5
// @description  hide unnecessary elements, mark scope creep issues added after sprint start
// @author       You
// @match        https://tinypass.atlassian.net/jira/*
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @grant        GM_addStyle
// @grant        unsafeWindow
// ==/UserScript==

(function () {
    'use strict';
    let links = ['is blocked by', 'Successor'];
    let linksReverse = ['is blocking', 'Predecessor'];
    const cache_limit_minutes = 120; // when to refresh the cached record in the background
    const cache_max_age_days = 7;    // when to drop the cached record entirely
    let extraKeysPromise = null;   // Promise<Set<string>>, page-lifetime cache
    let extraKeysBoardId = null;   // reset the cache when the board changes
    let cacheDbPromise = null;     // Promise<IDBDatabase>, page-lifetime cache
    const pendingFetches = new Map(); // key -> in-flight fetchIssueRecord promise

    // linked-issue lozenges carry their own styles: AUI (aui-lozenge, ghx-label-*) is not loaded on the new board
    GM_addStyle(`
        .jbl-link { display: inline-block; box-sizing: border-box; max-width: 100%; overflow: hidden;
                    text-overflow: ellipsis; vertical-align: middle; padding: 0 4px; border-radius: 3px;
                    font-size: 9px; font-weight: 600; line-height: 13px; text-transform: uppercase;
                    white-space: nowrap; text-decoration: none; }
        .jbl-link:hover { text-decoration: underline; }
        .jbl-done, .jbl-done:hover { background: var(--ds-background-success, #dcfff1); color: var(--ds-text-success, #216e4e);
                    text-decoration: line-through; }
        .jbl-open { background: var(--ds-background-danger-bold, #c9372c); color: var(--ds-text-inverse, #ffffff); }
        /* one lozenge (13px) per row: the row line-height sets the gap between them (3.5px) */
        #blockers_container_left > div, #blockers_container_right > div { line-height: 16.5px; }
        /* current design: the card grid has no padding, every row brings its own */
        [data-testid="board.content.cell.card"] #blockers_container { padding: 0 12px 8px; }
    `);

    cleanupExpiredCache();

    let mainLoopRunning = false;
    setInterval(async () => {
        if (mainLoopRunning) {
            return;
        }
        mainLoopRunning = true;
        try {
            await mainLoop();
        } finally {
            mainLoopRunning = false;
        }
    }, 2000);

    // every tick re-checks all cards (React re-renders them on drag & drop, filters, scrolling);
    // a card is skipped once its container carries the blockers_processed flag
    async function mainLoop() {
        const cards = findCards();
        if (cards.length == 0) {
            return;
        }
        const extraKeys = await getExtraIssueKeys(getBoardId());
        cards.forEach(({ key, container, footerRow }) => {
            if (container.getAttribute('blockers_processed') != 'true') {
                container.setAttribute('blockers_processed', 'true');
                processIssueCard(container, key);
            }
            if (footerRow != null && extraKeys.has(key)) {
                appendExtraPill(footerRow);
            }
        });
    }

    // returns [{key, container, footerRow}] for the cards of both board designs:
    // container - where the blockers row is appended, footerRow - where the "extra" pill goes (null if unknown)
    function findCards() {
        const result = [];

        // Current design (2026-12), no data-testid inside the card:
        // div[data-testid="board.content.cell.card"] > div > a[data-board-card-link] (full-card overlay link)
        //                                                  + div (grid: summary row, parent row, footer row)
        // The footer row holds the visible key link and, as its last child, the icon group
        // (story points, days in column, development, priority, assignee).
        document.querySelectorAll('[data-testid="board.content.cell.card"]').forEach(card => {
            const grid = card.querySelector(':scope > div > div');
            // the card's own key comes from its overlay link, never from a link of another issue inside the card
            const key = getIssueKey(card.querySelector(':scope > div > a[data-board-card-link]'));
            if (grid == null || key == null) {
                return;
            }
            const footer = [...grid.children].find(child =>
                [...child.querySelectorAll('a[href*="/browse/"]')].some(link => getIssueKey(link) == key));
            result.push({ key: key, container: grid, footerRow: footer != null ? footer.lastElementChild : null });
        });

        // Previous design, still used by some boards (e.g. company-managed AI3/426)
        document.querySelectorAll('[data-testid="platform-card.ui.card.focus-container"]').forEach(cardMarker => {
            const cardRoot = cardMarker.parentNode; // card container that holds the whole card
            // exactly one key.key lives inside a card subtree; take the issue key from its browse link
            // (index-based traversal breaks now that Jira injects <style data-emotion> nodes as first children)
            const keyContainer = cardRoot.querySelector('[data-testid="platform-card.common.ui.key.key"]');
            const key = keyContainer != null ? getIssueKey(keyContainer.querySelector('a[href*="/browse/"]')) : null;
            if (key == null) {
                return;
            }
            // stable insertion point: the content column that holds the footer (and all content sections)
            const footer = cardRoot.querySelector('[data-testid="platform-card.ui.card.card-content.footer"]');
            result.push({ key: key, container: footer != null ? footer.parentNode : cardRoot, footerRow: getOldFooterRow(footer) });
        });

        return result;
    }

    // issue key from a browse link: /jira/browse/KEY-1?x -> KEY-1
    function getIssueKey(link) {
        if (link == null) {
            return null;
        }
        const key = link.getAttribute('href').split('/browse/')[1].split(/[?#]/)[0];
        return key ? key : null;
    }

    // previous design: the "extra" pill goes next to the priority icon (or the estimate)
    function getOldFooterRow(footer) {
        if (footer == null) {
            return null;
        }
        const priorityIcon = footer.querySelector('[data-testid="platform-card.common.ui.priority.icon"]');
        const estimateWrapper = footer.querySelector('[data-testid="software-board.common.fields.estimate-field.static.estimate-wrapper"]');
        if (priorityIcon != null) {
            return priorityIcon.parentNode;
        } else if (estimateWrapper != null) {
            return estimateWrapper.parentNode;
        }
        return footer;
    }

    // extract the board id from the url, either /boards/123 or ?rapidView=123
    function getBoardId() {
        let match = location.pathname.match(/\/boards\/(\d+)/);
        if (match != null) {
            return match[1];
        }
        let params = new URLSearchParams(location.search);
        let rapidView = params.get('rapidView');
        if (rapidView != null) {
            return rapidView;
        }
        return null;
    }

    // returns a Set of issue keys added to an active sprint after it started, cached for the page lifetime
    async function getExtraIssueKeys(boardId) {
        if (boardId == null) {
            return new Set();
        }
        if (boardId !== extraKeysBoardId) {
            extraKeysBoardId = boardId;
            extraKeysPromise = null;
        }
        if (extraKeysPromise != null) {
            return extraKeysPromise;
        }
        extraKeysPromise = fetchExtraIssueKeys(boardId);
        return extraKeysPromise;
    }

    // fetches the scope-creep issue keys for a board, empty Set on any failure or non-scrum board
    async function fetchExtraIssueKeys(boardId) {
        let extraKeys = new Set();
        try {
            const boardResponse = await fetch('/rest/agile/1.0/board/' + boardId);
            if (boardResponse.status != 200) {
                return extraKeys;
            }
            const board = await boardResponse.json();
            if (board['type'] != 'scrum') {
                return extraKeys;
            }

            const sprintResponse = await fetch('/rest/agile/1.0/board/' + boardId + '/sprint?state=active');
            if (sprintResponse.status != 200) {
                return extraKeys;
            }
            const sprintJson = await sprintResponse.json();
            const sprints = sprintJson['values'] || [];

            for (let i = 0; i < sprints.length; i++) {
                const sprint = sprints[i];
                const reportResponse = await fetch('/rest/greenhopper/1.0/rapid/charts/sprintreport?rapidViewId=' + boardId + '&sprintId=' + sprint['id']);
                if (reportResponse.status != 200) {
                    continue;
                }
                const reportJson = await reportResponse.json();
                const addedKeys = (reportJson['contents'] || {})['issueKeysAddedDuringSprint'] || {};
                for (let key in addedKeys) {
                    extraKeys.add(key);
                }
            }
        } catch (e) {
            return new Set();
        }
        return extraKeys;
    }

    // opens (or reuses) the IndexedDB cache database, never throws
    async function openCacheDb() {
        if (cacheDbPromise != null) {
            return cacheDbPromise;
        }
        cacheDbPromise = new Promise(resolve => {
            try {
                if (typeof indexedDB === 'undefined') {
                    resolve(null);
                    return;
                }
                const request = indexedDB.open('jira_blockers_cache', 1);
                request.onupgradeneeded = () => {
                    const db = request.result;
                    if (!db.objectStoreNames.contains('issues')) {
                        const store = db.createObjectStore('issues', { keyPath: 'key' });
                        store.createIndex('time_created', 'time_created');
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
        return cacheDbPromise;
    }

    // returns the cached record for a key, or null on a miss or any failure
    async function cacheGet(key) {
        try {
            const db = await openCacheDb();
            if (db == null) {
                return null;
            }
            return await new Promise(resolve => {
                try {
                    const tx = db.transaction('issues', 'readonly');
                    const request = tx.objectStore('issues').get(key);
                    request.onsuccess = () => resolve(request.result || null);
                    request.onerror = () => resolve(null);
                } catch (e) {
                    resolve(null);
                }
            });
        } catch (e) {
            return null;
        }
    }

    // stores a record, silently does nothing on failure
    async function cachePut(record) {
        try {
            const db = await openCacheDb();
            if (db == null) {
                return;
            }
            await new Promise(resolve => {
                try {
                    const tx = db.transaction('issues', 'readwrite');
                    tx.objectStore('issues').put(record);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch (e) {
                    resolve();
                }
            });
        } catch (e) {
            // ignore
        }
    }

    // drops records older than cache_max_age_days, silently does nothing on failure
    async function cleanupExpiredCache() {
        try {
            const db = await openCacheDb();
            if (db == null) {
                return;
            }
            const cutoff = Date.now() - cache_max_age_days * 86400000;
            await new Promise(resolve => {
                try {
                    const tx = db.transaction('issues', 'readwrite');
                    const index = tx.objectStore('issues').index('time_created');
                    const request = index.openCursor(IDBKeyRange.upperBound(cutoff));
                    request.onsuccess = () => {
                        const cursor = request.result;
                        if (cursor != null) {
                            cursor.delete();
                            cursor.continue();
                        }
                    };
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch (e) {
                    resolve();
                }
            });
        } catch (e) {
            // ignore
        }
    }

    // fetches an issue, builds a compact cache record and stores it, null on any failure; dedups in-flight requests
    async function fetchIssueRecord(key) {
        if (pendingFetches.has(key)) {
            return pendingFetches.get(key);
        }
        const promise = (async () => {
            try {
                const response = await fetch('/rest/api/2/issue/' + key + '?fields=issuelinks');
                if (response.status != 200) {
                    return null;
                }
                const jiraIssue = await response.json();
                const issuelinks = jiraIssue['fields']['issuelinks'] || [];
                const recordLinks = [];
                for (let g = 0; g < issuelinks.length; g++) {
                    let issuelink = issuelinks[g];
                    let direction = '';
                    if ('inwardIssue' in issuelink) {   // check rather we have inwardIssue or outwardIssue
                        direction = 'inward';
                    } else if ('outwardIssue' in issuelink) {
                        direction = 'outward';
                    }
                    if (direction == '') {
                        continue;
                    }
                    recordLinks.push({
                        name: issuelink['type'][direction],
                        key: issuelink[direction + 'Issue']['key'],
                        statusCategory: issuelink[direction + 'Issue']['fields']['status']['statusCategory']['key']
                    });
                }
                const record = { key: key, time_created: Date.now(), links: recordLinks };
                await cachePut(record);
                return record;
            } catch (e) {
                return null;
            }
        })();
        pendingFetches.set(key, promise);
        try {
            return await promise;
        } finally {
            pendingFetches.delete(key);
        }
    }

    async function processIssueCard(card, key) {
        let record = await cacheGet(key);
        if (record == null) {
            record = await fetchIssueRecord(key);
            if (record == null) {
                return;
            }
        } else if (Date.now() - record.time_created > cache_limit_minutes * 60000) {
            fetchIssueRecord(key); // refresh the cache in the background, render the stale record now
        }

        for (let g = 0; g < record.links.length; g++) {
            let link = record.links[g];
            for (let z = 0; z < links.length; z++) {
                if (link.name == links[z]) { // choose necessary Linked issues
                    await appendLink(card, link.key, link.statusCategory, true);
                } else if (link.name == linksReverse[z]) {
                    await appendLink(card, link.key, link.statusCategory, false);
                }
            }
        }
    }

    // append blocker to the issue card
    async function appendLink(card, linkedKey, statusCategory, forBlocker) {
        if (card != null && card.parentNode.childElementCount > 0) { // create button
            let element = document.createElement('div');
            const url = 'https://tinypass.atlassian.net/browse/' + linkedKey;
            let anchor = document.createElement('a');
            anchor.href = url;
            anchor.target = '_blank';
            anchor.rel = 'noopener';
            anchor.draggable = false;
            anchor.textContent = linkedKey;
            anchor.className = 'jbl-link ' + (statusCategory == 'done' ? 'jbl-done' : 'jbl-open');
            // the card itself is clickable (opens the card's own issue) and draggable, so keep these events
            // from bubbling up to it; the click then opens the linked issue instead
            ['pointerdown', 'mousedown', 'mouseup', 'keydown'].forEach(type => {
                anchor.addEventListener(type, e => e.stopPropagation());
            });
            anchor.addEventListener('click', e => {
                e.stopPropagation();
                if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) {
                    return; // modifier click: let the browser open the issue page in a new tab/window
                }
                e.preventDefault();
                openIssueModal(linkedKey);
            });
            element.appendChild(anchor);
            let blockersContainer = await getBlockersContainer(card, forBlocker);
            if (blockersContainer != null) {
                blockersContainer.appendChild(element);
            }
        }
    }

    // opens an issue in the board's issue modal, the same way clicking a card does (?selectedIssue=KEY)
    function openIssueModal(issueKey) {
        const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        const target = new URL(pageWindow.location.href);
        target.searchParams.set('selectedIssue', issueKey);
        // Jira's SPA router listens to popstate: change the url without a reload and let the router pick it up
        pageWindow.history.pushState(null, '', target.toString());
        pageWindow.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        // fallback: if the router did not react, load the url so the board opens with the modal
        setTimeout(() => {
            const stillTarget = new URL(pageWindow.location.href).searchParams.get('selectedIssue') == issueKey;
            // previous design / current design (2026-12)
            const modal = document.querySelector('[data-testid="issue.views.issue-details.issue-modal.modal-dialog"], [data-testid="work-item-modal.modal-dialog"]');
            if (stillTarget && modal == null) {
                pageWindow.location.assign(target.toString());
            }
        }, 2000);
    }

    // returns div of the blockers, creates it if need
    async function getBlockersContainer(card, forBlocker) {
        let div = card.querySelector("[id='blockers_container']");
        if (div == null) {
            let element = document.createElement('div');
            element.setAttribute('id', 'blockers_container');
            element.style.setProperty('max-width', 'none');
            element.style.setProperty('display', 'flex');
            element.style.setProperty('justify-content', 'space-between');
            // the card content wrapper has pointer-events:none and an invisible full-card focus button
            // lies on top of it; without these, clicks fall through to that button and open the card's own issue
            element.style.setProperty('pointer-events', 'auto');
            element.style.setProperty('position', 'relative');
            let leftDiv = document.createElement('div');
            leftDiv.setAttribute('id', 'blockers_container_left');
            leftDiv.style.setProperty('max-width', '50%');
            let rightDiv = document.createElement('div');
            rightDiv.setAttribute('id', 'blockers_container_right');
            rightDiv.style.setProperty('max-width', '50%');
            rightDiv.style.setProperty('text-align', 'right');
            element.appendChild(leftDiv);
            element.appendChild(rightDiv);
            card.appendChild(element);
            div = element;
        }
        let blockersContainer = div.querySelector(forBlocker ? "[id='blockers_container_left']" : "[id='blockers_container_right']");
        return blockersContainer;
    }

    // append an "extra" pill to a card added to the active sprint after it started
    function appendExtraPill(row) {
        if (row.querySelector('[data-extra-pill]') != null) {
            return;
        }
        let pill = document.createElement('span');
        pill.setAttribute('data-extra-pill', 'true');
        pill.textContent = 'extra';
        pill.style.setProperty('font-size', '70%');
        pill.style.setProperty('font-weight', '600');
        pill.style.setProperty('text-transform', 'uppercase');
        pill.style.setProperty('border-radius', '3px');
        pill.style.setProperty('padding', '0 4px');
        pill.style.setProperty('line-height', '1.4');
        pill.style.setProperty('white-space', 'nowrap');
        pill.style.setProperty('background', 'var(--ds-background-accent-orange-subtler, #FFF0B3)');
        pill.style.setProperty('color', 'var(--ds-text-accent-orange-bolder, #7F5F01)');
        pill.style.setProperty('align-self', 'center');
        // keep the assignee avatar the last item of the row (current design)
        const assignee = row.querySelector('[aria-label^="Assignee"]');
        const assigneeItem = assignee != null ? [...row.children].find(child => child.contains(assignee)) : null;
        row.insertBefore(pill, assigneeItem || null);
    }
})();