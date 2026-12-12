import eventSystem from './eventSystem.js';

/**
 * Touch input controller.
 *
 * HTML5 drag & drop never fires on touch devices, so this module translates
 * touch gestures into the same controller-level events the mouse drag path
 * emits in main.js (drag-start-card / drag-update / drag-over-pile /
 * drop-over-pile / drop-over-bg), letting the model and renderer stay input
 * agnostic.
 *
 * Gestures:
 *  - drag (move > threshold):  pick up the card and drag it like a mouse drag
 *  - tap on a card:            select it (tap-to-move); tap again to deselect
 *  - tap a pile while a card
 *    is selected:              move the selected card there
 *  - double-tap on a card:     auto-collect to a foundation (try-collect-card)
 *  - tap on deck / icons:      left to the native click handlers
 */

const DRAG_THRESHOLD = 8;       // px of movement before a touch becomes a drag
const DOUBLE_TAP_WINDOW = 350;  // ms between two taps to count as a double-tap

export default function setupTouchInput(gameArea, { isBlocked }) {
    let activeTouch = null;     // in-flight touch gesture
    let selection = null;       // { pileId, cardIdx } of the tap-selected card
    let lastTap = { time: 0, pileId: null, cardIdx: -1 };

    // the model only accepts a drag when it validates the card; mirror that here
    let dragValidated = false;
    eventSystem.listen('validated-drag-start-card', () => { dragValidated = true; });

    const touchOf = (evt) => Array.from(evt.changedTouches).find(t => t.identifier === activeTouch?.id);

    // resolve the drop-target pile id under a point (foundation/tableau only,
    // mirroring the mouse dragover logic in main.js)
    function resolvePileId(x, y) {
        const el = document.elementFromPoint(x, y);
        if (!el || !el.closest) return null;
        const pileEl = el.closest('.foundation, .tableau');
        if (pileEl) return pileEl.id;
        const card = el.closest('.card');
        if (card && (card.classList.contains('on-tableau') || card.classList.contains('on-foundation')))
            return card.parentNode.id;
        return null;
    }

    function clearSelection() {
        if (!selection) return;
        selection = null;
        eventSystem.trigger('drop-over-bg');
    }

    function startSelection(cardEl, x, y) {
        const pileEl = cardEl.parentNode;
        const pileId = pileEl.id;
        const cardIdx = Array.from(pileEl.children).indexOf(cardEl);
        dragValidated = false;
        eventSystem.trigger('drag-start-card', {
            action: 'controller',
            cardIdx,
            fromPile: pileId,
            eventData: { clientX: x, clientY: y, dataTransfer: null }
        });
        if (!dragValidated) return false;
        selection = { pileId, cardIdx };
        return true;
    }

    function startDrag(x, y) {
        const cardEl = activeTouch.cardEl;
        const pileEl = cardEl.parentNode;
        const pileId = pileEl.id;
        const cardIdx = Array.from(pileEl.children).indexOf(cardEl);
        clearSelection();
        dragValidated = false;
        eventSystem.trigger('drag-start-card', {
            action: 'controller',
            cardIdx,
            fromPile: pileId,
            eventData: { clientX: x, clientY: y, dataTransfer: null }
        });
        if (!dragValidated) return false;
        activeTouch.dragging = true;
        return true;
    }

    function endDrag(x, y) {
        const pileId = resolvePileId(x, y);
        if (pileId) {
            eventSystem.trigger('drop-over-pile', {
                action: 'controller',
                onPile: pileId,
                eventData: { clientX: x, clientY: y }
            });
        } else {
            eventSystem.trigger('drop-over-bg');
        }
    }

    function handleTap(st, evt) {
        const t = evt.changedTouches[0];
        const cardEl = st.cardEl;
        const now = performance.now();

        // taps on bare background belong to the native click handlers; just
        // make sure an active selection doesn't leak. A tap on an empty slot
        // or face-down card while something is selected drops onto that pile.
        if (!cardEl || cardEl.classList.contains('back') || !cardEl.draggable) {
            const pileId = resolvePileId(t.clientX, t.clientY);
            if (pileId && selection && pileId !== selection.pileId) {
                selection = null;
                eventSystem.trigger('drop-over-pile', {
                    action: 'controller',
                    onPile: pileId,
                    eventData: { clientX: t.clientX, clientY: t.clientY }
                });
            } else {
                clearSelection();
            }
            return;
        }

        // a handled tap suppresses the synthetic click/dblclick that would
        // otherwise double-fire try-collect-card on mobile browsers
        evt.preventDefault();

        const pileEl = cardEl.parentNode;
        const pileId = pileEl.id;
        const cardIdx = Array.from(pileEl.children).indexOf(cardEl);
        const isDoubleTap = now - lastTap.time < DOUBLE_TAP_WINDOW
            && lastTap.pileId === pileId && lastTap.cardIdx === cardIdx;
        lastTap = { time: now, pileId, cardIdx };

        if (selection) {
            if (pileId === selection.pileId && cardIdx === selection.cardIdx) {
                if (isDoubleTap) {
                    clearSelection();
                    eventSystem.trigger('try-collect-card', { action: 'controller', pileId });
                } else {
                    clearSelection();
                }
                return;
            }
            const targetPileId = resolvePileId(t.clientX, t.clientY);
            if (targetPileId && targetPileId !== selection.pileId) {
                selection = null;
                eventSystem.trigger('drop-over-pile', {
                    action: 'controller',
                    onPile: targetPileId,
                    eventData: { clientX: t.clientX, clientY: t.clientY }
                });
            } else {
                clearSelection();
            }
            return;
        }

        startSelection(cardEl, t.clientX, t.clientY);
    }

    gameArea.addEventListener('touchstart', (evt) => {
        if (isBlocked()) return;
        if (evt.touches.length > 1) {
            activeTouch = null;
            return;
        }
        const t = evt.touches[0];
        activeTouch = {
            id: t.identifier,
            startX: t.clientX,
            startY: t.clientY,
            cardEl: t.target.closest ? t.target.closest('.card') : null,
            dragging: false,
            lastOver: null,
        };
    }, { passive: true });

    gameArea.addEventListener('touchmove', (evt) => {
        if (!activeTouch) return;
        const t = touchOf(evt);
        if (!t) return;
        const dx = t.clientX - activeTouch.startX;
        const dy = t.clientY - activeTouch.startY;

        if (!activeTouch.dragging) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            const cardEl = activeTouch.cardEl;
            if (!cardEl || !cardEl.draggable || cardEl.classList.contains('back')) return;
            if (isBlocked()) return;
            if (!startDrag(t.clientX, t.clientY)) return;
        }

        // suppress page scroll/zoom while dragging a card
        evt.preventDefault();
        eventSystem.trigger('drag-update', { x: t.clientX, y: t.clientY });
        const pileId = resolvePileId(t.clientX, t.clientY);
        if (pileId !== activeTouch.lastOver) {
            activeTouch.lastOver = pileId;
            if (pileId) {
                eventSystem.trigger('drag-over-pile', {
                    action: 'controller',
                    overPile: pileId,
                    eventData: { clientX: t.clientX, clientY: t.clientY }
                });
            } else {
                eventSystem.trigger('drag-over-bg');
            }
        }
    }, { passive: false });

    gameArea.addEventListener('touchend', (evt) => {
        if (!activeTouch) return;
        const t = touchOf(evt);
        if (!t) return;
        const st = activeTouch;
        activeTouch = null;
        if (st.dragging) {
            endDrag(t.clientX, t.clientY);
            return;
        }
        const dx = t.clientX - st.startX;
        const dy = t.clientY - st.startY;
        if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) return; // sloppy gesture, ignore
        handleTap(st, evt);
    }, { passive: false });

    gameArea.addEventListener('touchcancel', () => {
        if (!activeTouch) return;
        const st = activeTouch;
        activeTouch = null;
        if (st.dragging) {
            eventSystem.trigger('drop-over-bg');
        }
    });
}