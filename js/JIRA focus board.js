// ==UserScript==
// @name         JIRA focus board
// @namespace    http://tampermonkey.net/
// @version      2.10
// @description  hide unnecessary elements
// @author       You
// @match        https://tinypass.atlassian.net/jira/*
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @grant        GM_addStyle
// ==/UserScript==

(function() {
    'use strict';

    // current design: toolbar parts found when focus mode is switched on; hidden elements have no size,
    // so they cannot be found again by position when it is switched off
    let focusToolbar = null;

    setInterval(appendButtons, 1000);

    function appendButtons() {
        const content = document.getElementById('custom_expand_button');
        if (content == null) {
            // previous design: end of the quick filters bar
            let filters = document.querySelector("[data-testid='software-filters.ui.filter-selection-bar.filter-selection-bar']");
            if (filters == null) {
                // current design (2026-12): end of the quick filters row under the toolbar,
                // or the icon group on the right of the toolbar if the quick filters are not there (yet)
                const rightGroup = findToolbarRightGroup();
                filters = findQuickFiltersRow(rightGroup) || rightGroup;
            }
            if (filters != null) {
                addExpandButton(filters);
            }
        } else if (document.querySelector("[data-testid='software-filters.ui.filter-selection-bar.filter-selection-bar']") == null) {
            // current design: the quick filters row renders later than the toolbar, move the button there once it appears;
            // not in focus mode - the toolbar is hidden then and cannot be found by position
            if (getButtonPressed(content)) {
                return;
            }
            const buttonContainer = content.parentElement;
            const quickFilters = findQuickFiltersRow(findToolbarRightGroup());
            if (quickFilters != null && buttonContainer.parentElement !== quickFilters) {
                quickFilters.appendChild(buttonContainer);
            }
        }
    }

    // Current design: the toolbar row has no data-testid, only the search field inside it does.
    // Row = [left group: search, assignees, Filter, Group by] [right group: sprint, insights, settings, ..., more].
    // Climb from the search field until an ancestor has a sibling with buttons that sits to its right on the same line
    // and is pushed to the right edge of the row; the filter controls next to the search field (assignee avatars,
    // Filter button) carry filter data-testids and are skipped.
    function findToolbarRightGroup() {
        const search = document.querySelector("[data-testid='filter-refinement.ui.search-field']");
        for (let node = search; node != null && node.parentElement != null; node = node.parentElement) {
            const box = node.getBoundingClientRect();
            if (box.height == 0) {
                continue;
            }
            const parent = node.parentElement;
            const parentRight = parent.getBoundingClientRect().right - (parseFloat(getComputedStyle(parent).paddingRight) || 0);
            for (const sibling of parent.children) {
                if (sibling === node || sibling.querySelectorAll('button').length < 2
                    || sibling.querySelector("[data-testid^='filter']") != null) {
                    continue;
                }
                const siblingBox = sibling.getBoundingClientRect();
                if (siblingBox.left >= box.right - 1 && Math.abs(siblingBox.top - box.top) < 8 && siblingBox.right >= parentRight - 2) {
                    return sibling;
                }
            }
        }
        return null;
    }

    // Current design: the quick filters row is the sibling of the toolbar row below it (same parent as the right group).
    function findQuickFiltersRow(rightGroup) {
        if (rightGroup == null) {
            return null;
        }
        const search = document.querySelector("[data-testid='filter-refinement.ui.search-field']");
        const toolbarBottom = rightGroup.getBoundingClientRect().bottom;
        for (const row of rightGroup.parentElement.children) {
            if (row !== rightGroup && !row.contains(search) && row.querySelector('button') != null
                && row.getBoundingClientRect().top >= toolbarBottom - 1) {
                return row;
            }
        }
        return null;
    }

    function addExpandButton(parent) {
        let expandButton = document.createElement('span');
        expandButton.id = 'custom_expand_button';
        expandButton.setAttribute('aria-pressed', 'false');
        expandButton.innerHTML = '<svg width="20" height="20" viewBox="0 -4 24 24" role="presentation"><path d="M16.587 6.003H15A1 1 0 0115 4h3.9l.047.001a.975.975 0 01.736.285l.032.032c.2.2.296.47.284.736l.001.048v3.896a1 1 0 11-2 0V7.411l-3.309 3.308a.977.977 0 01-1.374-.005l-.032-.032a.976.976 0 01-.005-1.374l3.307-3.305zM7.413 17.997H9A1 1 0 019 20H5.1l-.047-.001a.975.975 0 01-.736-.285l-.032-.032A.977.977 0 014 18.946a1.12 1.12 0 010-.048v-3.896a1 1 0 112 0v1.587l3.309-3.308a.977.977 0 011.374.005l.032.032a.976.976 0 01.005 1.374l-3.307 3.305z" fill="currentColor" fill-rule="evenodd"></path></svg>';
        let expandButtonContainer = document.createElement('label');
        expandButtonContainer.className = getButtonStyle();
        expandButtonContainer.appendChild(expandButton);
        expandButtonContainer.addEventListener('click', function() {
            customExpandListener()
        }, false);
        parent.appendChild(expandButtonContainer);
    }

    function getButtonStyle() {
        let className = '_uiztglyw'; // fallback style
        // take standard expand button
        const expandButton = document.querySelector("[data-testid='platform.ui.fullscreen-button.fullscreen-button']");
        if (expandButton != null) {
            className = expandButton.getAttribute('class');
            // console.log("expandButton");
        } else {
            //take release button
            const releaseButton = document.querySelector("[data-testid='software-board.header.release-version.trigger']");
            if (releaseButton != null) {
                className = releaseButton.getAttribute('class');
                // console.log("releaseButton");
            } else {
                //take sprint button
                const sprintButton = document.querySelector("[data-testid='software-board.header.complete-sprint-button']");
                if (sprintButton != null) {
                    className = sprintButton.getAttribute('class');
                    // console.log("sprintButton");
                } else {
                    //take config button
                    let configButton = document.querySelector("[data-testid='software-view-settings.ui.view-settings-button.responsive-button.expanded']");
                    if (configButton == null) {
                        configButton = document.querySelector("[data-testid='software-view-settings.ui.view-settings-button.responsive-button.collapsed']");
                    }
                    if (configButton != null) {
                        className = configButton.getAttribute('class');
                        // console.log("configButton");
                    }
                }
            }
        }
        return className;
    }

    function customExpandListener() {
        const expandButton = document.getElementById('custom_expand_button');
        let expandButtonPressed = getButtonPressed(expandButton);
        expandButtonPressed = !expandButtonPressed; // invert state after hitting the button
        setButtonPressed(expandButton, expandButtonPressed);

        let newNavigation = false;
        let topParent = null
        // remove left sidebar (new navigation)
        let navDiv = document.querySelector("[data-testid='page-layout.sidebar']");
        if (navDiv != null) {
            updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            updateSlotSizeStyle(navDiv, expandButtonPressed);
            newNavigation = true;
        }
        // remove left sidebar (old navigation)
        navDiv = document.getElementById('ak-side-navigation');
        if (navDiv != null) {
            navDiv = navDiv.parentNode
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
        }
        if (newNavigation) {
            // new navigation
            // remove left sidebar splitter
            navDiv = document.querySelector("[data-testid='page-container-v2.common.ui.sidebar.panel-splitter']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove top menu
            navDiv = document.querySelector("[data-testid='page-layout.top-nav']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
                updateSlotSizeStyle(navDiv, expandButtonPressed);
            }
            // remove project level navigation
            navDiv = document.getElementById('ak-project-view-navigation');
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove buttons in the top right corner of the page
            navDiv = document.querySelector("[data-testid='software-board.header.menu.icon-button']");
            if (navDiv != null) {
                navDiv = navDiv.parentNode.parentNode;
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove top quick filters
            let assigneeFilters = document.querySelector("[data-testid='filters.ui.filters.assignee.stateless.assignee-filter']");
            let quickFilters = document.querySelector("[data-testid='software-filters.ui.filter-selection-bar.filter-selection-bar']");
            if (assigneeFilters != null && quickFilters != null)
            {
                let assigneeFiltersParent = assigneeFilters.parentNode;
                const modified = quickFilters.getAttribute('focus_modified');
                if (modified == null || modified == '') {
                    quickFilters.insertBefore(assigneeFilters.childNodes[1], quickFilters.childNodes[1]); // move people filter before quick filters block
                    quickFilters.setAttribute('focus_modified', 'true');
                }
                updateElement(assigneeFiltersParent, 'display', expandButtonPressed ? 'none' : '', false);
            } else if (quickFilters == null) {
                // current design (2026-12): same result - one row with people avatars, quick filters and this button
                toggleCurrentToolbar(assigneeFilters, expandButtonPressed);
            }
            // remove settings button
            navDiv = document.querySelector("[data-testid='horizontal-nav-page-topbar.ui.horizontal-nav-page-topbar']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove extra space from the quick filters
            navDiv = document.querySelector("[data-testid='software-board.header.controls-bar']");
            if (navDiv != null) { // gone in the current design
                updateElement(navDiv.parentNode.parentNode, 'padding-top', expandButtonPressed ? '0' : '', false);
            }
        } else {
            // old navigation
            // remove top menu
            navDiv = document.getElementById('ak-jira-navigation');
            if (navDiv != null) {
                navDiv = navDiv.parentNode
                if (navDiv != null) {
                    let navParent = navDiv.parentNode;
                    if (navParent != null) {
                        updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
                    }
                }
            }
            // remove grid style
            if (topParent != null) {
                updateElement(topParent, 'display', expandButtonPressed ? 'flex' : '', false);
            }
            // remove navigation breadcrumbs
            navDiv = document.querySelector("[data-fullscreen-id='fullscreen-board-breadcrumbs']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            navDiv = document.querySelector("[data-fullscreen-id='fullscreen-backlog-breadcrumbs']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove sprint name
            navDiv = document.querySelector("[data-testid='software-board.header.title.container']");
            if (navDiv != null) {
                let navParent = navDiv.parentNode.parentNode;
                if (navParent != null) {
                    updateElement(navParent, 'display', expandButtonPressed ? 'none' : '', false);
                }
            }
            // remove backlog name
            navDiv = document.querySelector("[data-testid='platform.ui.fullscreen-button.fullscreen-button']");
            if (navDiv != null) {
                let navParent = navDiv.parentNode.parentNode.parentNode.parentNode.parentNode;
                if (navParent != null) {
                    updateElement(navParent, 'display', expandButtonPressed ? 'none' : '', false);
                }
            }
            // remove top quick filters
            let assigneeFilters = document.querySelector("[data-testid='filters.ui.filters.assignee.stateless.assignee-filter']");
            let quickFilters = document.querySelector("[data-testid='software-filters.ui.filter-selection-bar.filter-selection-bar']");
            if (assigneeFilters != null && quickFilters != null)
            {
                const modified = quickFilters.getAttribute('focus_modified');
                if (modified == null || modified == '') {
                    quickFilters.insertBefore(assigneeFilters.childNodes[1], quickFilters.childNodes[1]); // move people filter before quick filters block
                    quickFilters.setAttribute('focus_modified', 'true');
                }
                updateElement(quickFilters.parentNode.parentNode.parentNode, 'margin-top', expandButtonPressed ? '0' : '', false);
                updateElement(quickFilters.parentNode.parentNode, 'margin-top', expandButtonPressed ? '0' : '', false);
                updateElement(quickFilters.parentNode, 'margin-bottom', expandButtonPressed ? '0' : '', false);
            }
            navDiv = document.querySelector("[data-testid='software-board.header.controls-bar']");
            if (navDiv != null) {
                updateElement(navDiv, 'display', expandButtonPressed ? 'none' : '', false);
            }
            // remove insight button
            navDiv = document.querySelector("[data-testid='insights-show-insights-button.ui.button-test-id-hide']");
            if (navDiv != null) {
                let navParent = navDiv.parentNode.parentNode.parentNode.parentNode;
                if (navParent != null) {
                    updateElement(navParent, 'display', expandButtonPressed ? 'none' : '', false);
                }
            }
            // remove small settings button
            navDiv = document.querySelector("[data-testid='software-view-settings.ui.small-button']");
            if (navDiv != null) {
                let navParent = navDiv.parentNode.parentNode;
                if (navParent != null) {
                    updateElement(navParent, 'display', expandButtonPressed ? 'none' : '', false);
                }
            }
            // remove big settings button
            navDiv = document.querySelector("[data-testid='software-view-settings.ui.large-button']");
            if (navDiv != null) {
                let navParent = navDiv.parentNode.parentNode;
                if (navParent != null) {
                    updateElement(navParent, 'display', expandButtonPressed ? 'none' : '', false);
                }
            }
            // expand content
            updateElement(document.documentElement, '--leftSidebarWidth', expandButtonPressed ? '0px' : '', false);
            updateElement(document.documentElement, '--topNavigationHeight', expandButtonPressed ? '0px' : '', false);
        }
    }

    // Current design: rows = [toolbar left: search, avatars, Filter, Group by] [toolbar right: sprint, insights,
    // settings, ..., more] [quick filters]. Focus mode moves the people avatars to the start of the quick filters row
    // (once, like the previous design) and hides both toolbar parts, so only the quick filters row stays.
    function toggleCurrentToolbar(assigneeFilters, pressed) {
        if (pressed) {
            const rightGroup = findToolbarRightGroup();
            const quickRow = findQuickFiltersRow(rightGroup);
            if (rightGroup == null || quickRow == null) {
                focusToolbar = null; // nothing to keep the button in: leave the toolbar as is
                return;
            }
            const rows = rightGroup.parentElement;
            const search = document.querySelector("[data-testid='filter-refinement.ui.search-field']");
            const leftGroup = [...rows.children].find(child => child.contains(search));
            focusToolbar = { rows: rows, leftGroup: leftGroup, rightGroup: rightGroup };

            const button = document.getElementById('custom_expand_button');
            if (button != null && button.parentElement.parentElement !== quickRow) {
                quickRow.appendChild(button.parentElement); // the button must stay visible
            }
            if (assigneeFilters != null && quickRow.getAttribute('focus_modified') != 'true') {
                const avatars = assigneeFilters.querySelector(':scope > div'); // fieldset > legend + div with the avatars
                if (avatars != null) {
                    quickRow.insertBefore(avatars, quickRow.firstChild); // move people filter before quick filters
                    quickRow.setAttribute('focus_modified', 'true');
                }
            }
        }
        if (focusToolbar == null) {
            return;
        }
        if (focusToolbar.leftGroup != null) {
            updateElement(focusToolbar.leftGroup, 'display', pressed ? 'none' : '', false);
        }
        updateElement(focusToolbar.rightGroup, 'display', pressed ? 'none' : '', false);
        updateElement(focusToolbar.rows, 'padding-top', pressed ? '12px' : '', false);
        if (!pressed) {
            focusToolbar = null;
        }
    }

    function getButtonPressed(button) {
        const state = button.getAttribute('aria-pressed');
        return state == 'true';
    }

    function setButtonPressed(button, pressed) {
        if (pressed) {
            button.innerHTML = '<svg width="20" height="20" viewBox="0 -4 24 24" role="presentation"><path d="M16.413 8.997H18A1 1 0 0118 11h-3.9l-.047-.001a.975.975 0 01-.736-.285l-.032-.032A.977.977 0 0113 9.946a1.12 1.12 0 010-.048V6.002a1 1 0 112 0v1.587l3.309-3.308a.977.977 0 011.374.005l.032.032a.976.976 0 01.005 1.374l-3.307 3.305zm-8.826 6.006H6A1 1 0 016 13h3.9l.047.001a.975.975 0 01.736.285l.032.032c.2.2.296.47.284.736l.001.048v3.896a1 1 0 11-2 0v-1.587l-3.309 3.308a.977.977 0 01-1.374-.005l-.032-.032a.976.976 0 01-.005-1.374l3.307-3.305z" fill="currentColor" fill-rule="evenodd"></path></svg>'
            button.setAttribute('aria-pressed', 'true');
        } else {
            button.innerHTML = '<svg width="20" height="20" viewBox="0 -4 24 24" role="presentation"><path d="M16.587 6.003H15A1 1 0 0115 4h3.9l.047.001a.975.975 0 01.736.285l.032.032c.2.2.296.47.284.736l.001.048v3.896a1 1 0 11-2 0V7.411l-3.309 3.308a.977.977 0 01-1.374-.005l-.032-.032a.976.976 0 01-.005-1.374l3.307-3.305zM7.413 17.997H9A1 1 0 019 20H5.1l-.047-.001a.975.975 0 01-.736-.285l-.032-.032A.977.977 0 014 18.946a1.12 1.12 0 010-.048v-3.896a1 1 0 112 0v1.587l3.309-3.308a.977.977 0 011.374.005l.032.032a.976.976 0 01.005 1.374l-3.307 3.305z" fill="currentColor" fill-rule="evenodd"></path></svg>';
            button.setAttribute('aria-pressed', 'false');
        }
    }

    function updateSlotSizeStyle(container, pressed) {
        // Jira's page layout reserves grid space for a slot (sidebar, top-nav, ...) via an inline
        // <style> child that sets a CSS variable on #unsafe-design-system-page-layout-root, separately
        // from the slot element's own box. Hiding the slot alone leaves that reservation in place, so
        // the rest of the board doesn't expand into the freed space until this style is removed too.
        if (container == null) {
            return;
        }
        if (pressed) {
            let styleToRemove = null;
            container.childNodes.forEach(child => {
                if (child.tagName === 'STYLE' && child.innerHTML.indexOf('#unsafe-design-system-page-layout-root') != -1) {
                    styleToRemove = child;
                }
            });
            if (styleToRemove != null) {
                container.setAttribute('backup-slot-size-style', styleToRemove.innerHTML);
                container.removeChild(styleToRemove);
            }
        } else {
            const backup = container.getAttribute('backup-slot-size-style');
            if (backup) {
                let styleToReturn = document.createElement('style');
                styleToReturn.innerHTML = backup;
                container.appendChild(styleToReturn);
            }
        }
    }

    async function updateElement(element, styleName, newValue, log /* for debugging */) {
        if (newValue != '') {
            // get original value, backup it and set new
            const styleValue = window.getComputedStyle(element).getPropertyValue(styleName);
            if (log) {
                console.log(element);
                console.log('WAS: ' + styleValue + '. NOW: ' + newValue);
            }
            element.setAttribute('backup-' + styleName, styleValue);
            element.style.setProperty(styleName, newValue);
        } else {
            // get original value from backup and restore it
            const backupStyle = element.getAttribute('backup-' + styleName);
            if (log) {
                console.log('WAS: ' + element.style.getPropertyValue(styleName) + '. NOW: ' + backupStyle);
            }
            element.style.setProperty(styleName, backupStyle);
        }
    }
})();