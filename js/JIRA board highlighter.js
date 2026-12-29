// ==UserScript==
// @name         JIRA board highlighter
// @namespace    http://tampermonkey.net/
// @version      2.16
// @description  Add days in column as text, make epic clickable
// @author       You
// @match        https://tinypass.atlassian.net/jira/*
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @grant        GM_addStyle
// ==/UserScript==

(function () {
    const showDelays = true; // show value of the days in column
    const delayMin = 2;      // min days to show delays to indicate in green
    const delayMax = 5;      // max days to indicate in red
    const removeDots = true; // remove dots after showing text delays

    const clickableEpics = true; // enables opening of the epics by clicking on epics name on issue card

    let counter = 0;

    const HIGHLIGHTER_ID = 'custom_highlighter';
    const HIGHLIGHTER_MENU_ID = 'custom_highlighter_menu';

    // "days in column" badge for the new board UI. AUI lozenge classes (aui-lozenge, ghx-label-*)
    // are not styled there anymore, so the badge carries its own styles (Atlassian design tokens).
    // The badge touches the card edges in both React designs, so it has the same radius as the card.
    GM_addStyle(`
        .jbh-days { box-sizing: border-box; width: 100%; padding: 2px 8px;
                    border-radius: var(--ds-radius-large, 8px);
                    font-size: 10px; font-weight: 600; line-height: 14px; text-transform: uppercase;
                    text-align: center; white-space: nowrap; }
        .jbh-ok   { background: var(--ds-background-success, #dcfff1); color: var(--ds-text-success, #216e4e); }
        .jbh-late { background: var(--ds-background-danger, #ffeceb);  color: var(--ds-text-danger, #ae2e24); }
    `);
    // previous React design: tighter card content padding (parent of the content sections)
    GM_addStyle('div:has(> [data-component-selector="platform-card.ui.card.card-content.content-section"]) { padding: 4px !important; }');
    // current design (2026-12): the grid next to the overlay link has only a bottom padding, side paddings
    // are on every row and the top one is the margin of the first row
    const cardGrid = '[data-testid="board.content.cell.card"] > div > a[data-board-card-link] + div';
    GM_addStyle(`
        ${cardGrid} { padding-bottom: 4px !important; }
        ${cardGrid} > * { padding: 0 4px !important; }
        ${cardGrid} > :first-child { margin-top: 4px !important; }
    `);

    setInterval(onElement, 1000);

    async function onElement() {
        const content = document.getElementById(HIGHLIGHTER_ID);
        if (content == null) {
            let boardContainer = document.getElementById('ghx-pool');
            if (boardContainer != null) {
                // old JIRA UI
                let onceElement = document.createElement('div');
                onceElement.setAttribute('id', HIGHLIGHTER_ID);
                onceElement.setAttribute('counter', counter++); // just to reflect updates count
                boardContainer.appendChild(onceElement);
                onRefreshOld(boardContainer);
            } else {
                // new JIRA UI
                onRefreshNew();
            }
        }

        const menuItem = document.getElementById(HIGHLIGHTER_MENU_ID);
        if (menuItem == null) {
            // check if menu opened
            let menu = document.querySelector('[data-testid="software-board.header.menu.popup"]');
            if (menu != null) {
                let menuContainer = menu.childNodes[0];
                if (menuContainer != null) {
                    const menuItemToClone = menuContainer.childNodes[0];

                    let newMenuItem = document.createElement('div');
                    newMenuItem.setAttribute('id', HIGHLIGHTER_MENU_ID);
                    newMenuItem.setAttribute('class', menuItemToClone.getAttribute('class'));

                    // General settings
                    let settingsLink1 = document.createElement('a');
                    settingsLink1.setAttribute('href', location.origin + (location.pathname.endsWith('/') ? location.pathname.slice(0, -1) : location.pathname) + '/settings/filter?from-backlog=1');
                    
                    let newButton1 = document.createElement('div');
                    newButton1.setAttribute('class', menuItemToClone.childNodes[0].getAttribute('class'));
                    newButton1.textContent = 'Configure board: General settings';

                    settingsLink1.appendChild(newButton1);
                    newMenuItem.appendChild(settingsLink1);
                    menuContainer.appendChild(newMenuItem);

                    // Columns and statuses
                    let settingsLink2 = document.createElement('a');
                    settingsLink2.setAttribute('href', location.origin + (location.pathname.endsWith('/') ? location.pathname.slice(0, -1) : location.pathname) + '/settings/columns?from-backlog=1');
                    
                    let newButton2 = document.createElement('div');
                    newButton2.setAttribute('class', menuItemToClone.childNodes[0].getAttribute('class'));
                    newButton2.textContent = 'Configure board: Columns and statuses';

                    settingsLink2.appendChild(newButton2);
                    newMenuItem.appendChild(settingsLink2);
                    menuContainer.appendChild(newMenuItem);

                    // Swimlanes
                    let settingsLink3 = document.createElement('a');
                    settingsLink3.setAttribute('href', location.origin + (location.pathname.endsWith('/') ? location.pathname.slice(0, -1) : location.pathname) + '/settings/swimlanes?from-backlog=1');
                    
                    let newButton3 = document.createElement('div');
                    newButton3.setAttribute('class', menuItemToClone.childNodes[0].getAttribute('class'));
                    newButton3.textContent = 'Configure board: Swimlanes';

                    settingsLink3.appendChild(newButton3);
                    newMenuItem.appendChild(settingsLink3);
                    menuContainer.appendChild(newMenuItem);

                    // Quick filters
                    let settingsLink4 = document.createElement('a');
                    settingsLink4.setAttribute('href', location.origin + (location.pathname.endsWith('/') ? location.pathname.slice(0, -1) : location.pathname) + '/settings/quickFilters?from-backlog=1');
                    
                    let newButton4 = document.createElement('div');
                    newButton4.setAttribute('class', menuItemToClone.childNodes[0].getAttribute('class'));
                    newButton4.textContent = 'Configure board: Quick filters';

                    settingsLink4.appendChild(newButton4);
                    newMenuItem.appendChild(settingsLink4);
                    menuContainer.appendChild(newMenuItem);
                }
            }
        }
    }

    // Old approach: pull "days in column" from an undocumented board REST endpoint and cache it in
    // localStorage per issue key. Atlassian stopped returning some issues through this endpoint,
    // so those cards silently never got a badge. Jira's own card UI already renders the same number
    // natively (see processIssueCard), so this is no longer called - kept here for reference only.
    /*
    async function checkBoardCache() {
        if (!boardCacheChecked) {
            boardCacheChecked = true;
            const urlParts = document.URL.split('/');
            const boardIdParts = urlParts[urlParts.length - 1].split('?');
            const boardId = boardIdParts[0];
            // load board data
            const response = await fetch('/rest/boards/latest/board/' + boardId + '?hideCardExtraFields=true&moduleKey=agile-mobile-board-service&onlyUseEpicsFromIssues=true&skipEtag=true');
            if (response.status == 200) {
                const boardData = await response.json();
                const columns = boardData['columns'];
                if (columns != null) {
                    for (let i = 0; i < columns.length; i++) {
                        const column = columns[i];
                        const issues = column['issues'];
                        for (let j = 0; j < issues.length; j++) {
                            const issue = issues[j];
                            const jiraKey = issue['key'];
                            const duration = parseInt(issue['currentTimeInColumnMillis'] / (1000 * 60 * 60 * 24));
                            let epic = issue['epic'];
                            let epicKey = '';
                            if (epic != null) {
                                epicKey = epic['key'];
                            }
                            // store issue duration in cache
                            const cacheObject = {'time': now, 'duration': duration, 'epicKey': epicKey};
                            localStorage.setItem(cachePrefix + jiraKey, JSON.stringify(cacheObject));
                        }
                    }
                }
            }
        }
    }
    */

    function onRefreshNew() {
        if (!showDelays) {
            return;
        }
        // Cards are re-rendered by React (drag & drop, filters, virtualization), so every tick
        // re-checks all cards: a card is done when our badge is still inside it.

        // Current design (2026-12): div[data-testid="board.content.cell.card"] > div > a (full-card overlay link)
        //                                                                         + div (grid: summary, parent, footer rows)
        // The native indicator sits in the footer as
        // div[role="presentation"] > span[role="img"][aria-label="N days in column"] (clock icon + "Nd").
        // The badge is appended to the inner div after the grid, so it is the full-width bottom line of the card.
        document.querySelectorAll('[data-testid="board.content.cell.card"]').forEach(card => {
            const indicator = card.querySelector('[role="img"][aria-label*="in column"]');
            if (indicator != null) {
                addDaysBadge(card.querySelector(':scope > div'), indicator,
                    getIndicatorWrapper(indicator));
            }
        });

        // Previous design, still used by some boards (e.g. company-managed AI3/426):
        // button[data-testid="platform-card.ui.card.focus-container"] + div > div > div > div (card container),
        // the native indicator is the "dots" element role="tooltip" aria-label="N days in this column".
        document.querySelectorAll('[data-testid="platform-card.ui.card.focus-container"]').forEach(cardMarker => {
            const cardContainer = getChild(cardMarker.parentNode, [1, 0, 0, 0]);
            if (cardContainer != null) {
                const indicator = cardContainer.querySelector('[role="tooltip"][aria-label*="in this column"]');
                if (indicator != null) {
                    addDaysBadge(cardContainer, indicator, indicator);
                }
            }
        });
    }

    // the indicator's own div[role="presentation"] wrapper, or the indicator itself;
    // only the direct parent, so a markup change can never hide a column or the board
    function getIndicatorWrapper(indicator) {
        const wrapper = indicator.parentElement;
        return wrapper != null && wrapper.getAttribute('role') == 'presentation' ? wrapper : indicator;
    }

    function getChild(node, path) {
        let child = node;
        for (const childPosition of path) {
            child = child.children[childPosition];
            if (child == null) {
                return null;
            }
        }
        return child;
    }

    // add "N days in column" badge as the last child of container and hide the native indicator if need
    function addDaysBadge(container, indicator, nativeElement) {
        if (container == null || container.querySelector('.jbh-days') != null) {
            return;
        }
        // Jira switches units for long stays: "8 days in column", "7 months in column"
        const label = indicator.getAttribute('aria-label');
        const match = label.match(/(\d+)\s+(day|week|month|year)s?\s+in (?:this )?column/i);
        if (match == null) {
            return;
        }
        const unitDays = { day: 1, week: 7, month: 30, year: 365 };
        const daysValue = parseInt(match[1]) * unitDays[match[2].toLowerCase()];
        const element = document.createElement('div');
        element.className = 'jbh-days ' + (daysValue <= delayMax ? 'jbh-ok' : 'jbh-late');
        element.textContent = label.replace(/ in this column/i, ' in column');
        container.appendChild(element);
        // hide the native indicator (hidden, not removed: the node belongs to React)
        if (removeDots) {
            nativeElement.style.display = 'none';
        }
        // clickableEpics: not needed on the React boards - the card's epic / parent chip is native
    }

    function onRefreshOld(boardContainer) {
        // make epic clickable
        if (clickableEpics) {
            let epics = boardContainer.getElementsByClassName("aui-lozenge");
            for (let ec = 0; ec < epics.length; ec++) {
                let epic = epics[ec];
                let data_epickey = epic.getAttribute("data-epickey");
                if (data_epickey != null) {
                    // console.log(epic);
                    let epic_class = epic.getAttribute("class");
                    let epic_title = epic.getAttribute("title");
                    let parent = epic.parentNode;
                    parent.removeChild(epic);
                    let new_epic = document.createElement('span');
                    new_epic.setAttribute('class', epic_class);
                    new_epic.setAttribute('title', epic_title);
                    new_epic.setAttribute('data-epickey', data_epickey);
                    new_epic.setAttribute('onclick', 'window.open(\'https://tinypass.atlassian.net/browse/' + data_epickey + '\')');
                    new_epic.textContent = epic_title;
                    parent.appendChild(new_epic);
                }
            }
        }

        let cards = boardContainer.getElementsByClassName('ghx-issue');
        for (let i = 0; i < cards.length; i++) {
            let card = cards[i];
            // bring days count to card
            if (showDelays) {
                let daysReminders = card.getElementsByClassName('ghx-days');
                for (let j = 0; j < daysReminders.length; j++) {
                    let reminder = daysReminders[j];
                    let daysText = reminder.getAttribute('data-tooltip');
                    if (daysText == null) {
                        daysText = reminder.getAttribute('title'); // Alternative way of reporting that
                    }
                    const daysValue = parseInt(daysText);
                    if (daysValue < delayMin) {
                        continue;
                    }
                    let remiderText = document.createElement('div');
                    if (daysValue <= delayMax) {
                        remiderText.setAttribute('class', 'aui-lozenge ghx-label-6');
                    } else {
                        remiderText.setAttribute('class', 'aui-lozenge ghx-label-14');
                    }
                    remiderText.textContent = daysText;
                    card.appendChild(remiderText);
                    // remove dots
                    if (removeDots) {
                        let reminderParent = reminder.parentNode;
                        reminderParent.removeChild(reminder);
                    }
                }
            }
        }
    }
})();