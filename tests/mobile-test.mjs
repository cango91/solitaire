// Mobile-friendliness test suite, driven against headless Brave.
//
// Covers:
//  - layout fits the viewport at phone portrait / small / landscape sizes
//  - touch drag & drop moves cards (the HTML5 drag path never fires on touch)
//  - tap-to-select + tap-to-move
//  - double-tap auto-collect to foundation
//  - tapping the deck deals, options popup opens/closes
//  - undo works on touch
//
// Run with the game served at GAME_URL (default http://localhost:8080/index.html):
//   python3 -m http.server 8080 -d src   &
//   node tests/mobile-test.mjs
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';

const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const GAME_URL = process.env.GAME_URL || 'http://localhost:8080/index.html';
const SHOTS = new URL('shots/', import.meta.url);

// suit indices match SUITS in card.js: clubs 0, hearts 1, spades 2, diamonds 3
const card = (v, suit, faceUp = 1) => ((v - 1) << 3) | (suit << 1) | faceUp;
// tableau builds down in alternating colors: 6♣ onto 7♥, 5♥ onto 6♠, A♠ to foundation
const SIX_CLUBS = card(6, 0), SEVEN_HEARTS = card(7, 1), FIVE_HEARTS = card(5, 1),
    SIX_SPADES = card(6, 2), A_SPADES = card(1, 2);
// Card.toString() => `${suit.symbol}${value padded}`
const SIX_CLUBS_STR = '♣06', SEVEN_HEARTS_STR = '♥07', FIVE_HEARTS_STR = '♥05';

let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
};

const browser = await puppeteer.launch({
    executablePath: BRAVE,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

async function newPage({ width = 390, height = 844, touch = true } = {}) {
    const page = await browser.newPage();
    page.errors = [];
    page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
    page.on('pageerror', e => page.errors.push('PAGEERROR: ' + e.message));
    await page.setViewport({ width, height, isMobile: touch, hasTouch: touch, deviceScaleFactor: 2 });
    await page.goto(GAME_URL, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.solitaire !== undefined && window.renderer !== undefined');
    return page;
}

const deal = async (page) => {
    await page.click('#deck-slot');
    // pre-game msg hides when dealing starts; the New Game button shows when it finishes
    await page.waitForFunction('document.getElementById("new-game").classList.contains("show")', { timeout: 30000 });
    await new Promise(r => setTimeout(r, 600));
};

// load a crafted game state (deterministic scenarios)
async function setState(page, mutateSrc) {
    await page.evaluate(async (src) => {
        const state = JSON.parse(window.solitaire._serializeState());
        const mutate = eval(`(${src})`);
        mutate(state);
        await window.solitaire.onLoadGame(JSON.stringify(state));
    }, mutateSrc);
    await new Promise(r => setTimeout(r, 400));
}

const rectOf = (page, selector, nth = 0) => page.evaluate((sel, n) => {
    const el = document.querySelectorAll(sel)[n];
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
}, selector, nth);

const layoutReport = (page) => page.evaluate(() => {
    const de = document.documentElement;
    const lower = document.querySelector('.lower-row');
    const upper = document.querySelector('.upper-row');
    const last = document.getElementById('tableau-7').getBoundingClientRect();
    const cardEl = document.querySelector('.card.large');
    return {
        innerWidth: de.clientWidth,
        innerHeight: de.clientHeight,
        docOverflowX: de.scrollWidth > de.clientWidth + 1,
        lowerOverflow: lower.scrollWidth > lower.clientWidth + 1,
        upperOverflow: upper.scrollWidth > upper.clientWidth + 1,
        rightEdge: Math.round(last.right),
        cardW: Math.round(cardEl.getBoundingClientRect().width),
    };
});

// ---------------------------------------------------------------- layout
console.log('\n== layout ==');
for (const [label, vp] of [
    ['phone-390', { width: 390, height: 844 }],
    ['phone-small-360', { width: 360, height: 640 }],
    ['landscape-844', { width: 844, height: 390 }],
]) {
    const page = await newPage(vp);
    await deal(page);
    const r = await layoutReport(page);
    console.log(` ${label}:`, JSON.stringify(r));
    check(`${label}: no horizontal overflow`, !r.docOverflowX && !r.lowerOverflow && !r.upperOverflow, JSON.stringify(r));
    check(`${label}: board fits viewport width`, r.rightEdge <= r.innerWidth + 1, `rightEdge=${r.rightEdge}`);
    check(`${label}: cards shrink below desktop size`, r.cardW < 110, `cardW=${r.cardW}`);
    check(`${label}: no console errors`, page.errors.length === 0, page.errors.join(' | '));
    await page.screenshot({ path: fileURLToPath(new URL(`${label}.png`, SHOTS)) });
    await page.close();
}

// dense board: tallest possible tableau pile must not clip horizontally and
// must stay reachable vertically (container scrolls when needed)
console.log('\n== dense board ==');
{
    const page = await newPage();
    const backs = Array.from({ length: 6 }, () => card(2, 0, 0)).join(',');
    const run = [card(13, 2), card(12, 1), card(11, 2), card(10, 1), card(9, 2), card(8, 1), card(7, 2)].join(',');
    await setState(page, `state => {
        state.piles.tableaux[0].stack = [${backs},${run}];
    }`);
    const r = await page.evaluate(() => {
        const cont = document.querySelector('.game-container');
        const cards = document.querySelectorAll('#tableau-1 .card');
        const last = cards[cards.length - 1].getBoundingClientRect();
        return {
            lastCardBottom: Math.round(last.bottom),
            innerHeight: document.documentElement.clientHeight,
            scrollable: cont.scrollHeight > cont.clientHeight,
            overflowY: getComputedStyle(cont).overflowY,
        };
    });
    console.log(' dense-390:', JSON.stringify(r));
    check('dense: no horizontal overflow', !(await layoutReport(page)).lowerOverflow);
    check('dense: tall pile reachable (fits or scrollable)', r.lastCardBottom <= r.innerHeight + 1 || (r.scrollable && r.overflowY === 'auto'), JSON.stringify(r));
    await page.screenshot({ path: fileURLToPath(new URL('dense-390.png', SHOTS)) });
    await page.close();
}

// ------------------------------------------------------- desktop sanity
console.log('\n== desktop regression ==');
{
    const page = await newPage({ width: 1280, height: 800, touch: false });
    await deal(page);
    const r = await layoutReport(page);
    check('desktop: cards stay at 26px font (104px wide)', r.cardW >= 100, `cardW=${r.cardW}`);
    check('desktop: no overflow', !r.docOverflowX && !r.lowerOverflow, JSON.stringify(r));
    check('desktop: no console errors', page.errors.length === 0, page.errors.join(' | '));
    await page.screenshot({ path: fileURLToPath(new URL('desktop.png', SHOTS)) });
    await page.close();
}

// ------------------------------------------------------------ touch drag
console.log('\n== touch drag ==');
{
    const page = await newPage();
    await setState(page, `state => {
        state.piles.tableaux[0].stack = [${SIX_CLUBS}];
        state.piles.tableaux[1].stack = [${SEVEN_HEARTS}];
    }`);
    const from = await rectOf(page, '#tableau-1 .card');
    const to = await rectOf(page, '#tableau-2');
    const ts = page.touchscreen;
    await ts.touchStart(from.x, from.y);
    for (let i = 1; i <= 5; i++) {
        await ts.touchMove(from.x + (to.x - from.x) * i / 5, from.y + (to.y - from.y) * i / 5);
        await new Promise(r => setTimeout(r, 30));
    }
    await ts.touchEnd();
    await new Promise(r => setTimeout(r, 700));
    const res = await page.evaluate(() => ({
        t0: window.solitaire.tableaux[0].stack.length,
        t1: window.solitaire.tableaux[1].stack.map(c => c.toString()),
    }));
    check('touch drag: 6♣ moved off tableau-1', res.t0 === 0, JSON.stringify(res));
    check('touch drag: 6♣ landed on 7♥ pile', res.t1.length === 2 && res.t1[1] === SIX_CLUBS_STR, JSON.stringify(res.t1));
    check('touch drag: no console errors', page.errors.length === 0, page.errors.join(' | '));
    await page.screenshot({ path: fileURLToPath(new URL('after-touch-drag.png', SHOTS)) });
    await page.close();
}

// --------------------------------------------------------- tap-to-move
console.log('\n== tap-to-move ==');
{
    const page = await newPage();
    await setState(page, `state => {
        state.piles.tableaux[0].stack = [${FIVE_HEARTS}];
        state.piles.tableaux[2].stack = [${SIX_SPADES}];
    }`);
    const card5 = await rectOf(page, '#tableau-1 .card');
    const pile3 = await rectOf(page, '#tableau-3');
    await page.touchscreen.tap(card5.x, card5.y);
    await new Promise(r => setTimeout(r, 250));
    const selected = await page.evaluate(() => !!document.querySelector('.clone-pile'));
    check('tap-to-move: first tap lifts the card (clone shown)', selected);
    await page.touchscreen.tap(pile3.x, pile3.y);
    await new Promise(r => setTimeout(r, 700));
    const res = await page.evaluate(() => ({
        t0: window.solitaire.tableaux[0].stack.length,
        t2: window.solitaire.tableaux[2].stack.map(c => c.toString()),
    }));
    check('tap-to-move: 5♥ moved to tableau-3', res.t0 === 0 && res.t2.length === 2 && res.t2[1] === FIVE_HEARTS_STR, JSON.stringify(res));
    await page.close();
}

// ------------------------------------------------- double-tap to foundation
console.log('\n== double-tap collect ==');
{
    const page = await newPage();
    await setState(page, `state => {
        state.piles.tableaux[0].stack = [${A_SPADES}];
    }`);
    const ace = await rectOf(page, '#tableau-1 .card');
    await page.touchscreen.tap(ace.x, ace.y);
    await page.touchscreen.tap(ace.x, ace.y);
    await new Promise(r => setTimeout(r, 700));
    const res = await page.evaluate(() => ({
        f0: window.solitaire.foundations[0].stack.length,
        t0: window.solitaire.tableaux[0].stack.length,
    }));
    check('double-tap: A♠ collected to foundation', res.f0 === 1 && res.t0 === 0, JSON.stringify(res));

    // undo it (thoughtful mode is on by default)
    await page.click('#undo');
    await new Promise(r => setTimeout(r, 700));
    const undone = await page.evaluate(() => window.solitaire.foundations[0].stack.length);
    check('undo on touch: A♠ back on tableau', undone === 0, `f0=${undone}`);
    check('double-tap: no console errors', page.errors.length === 0, page.errors.join(' | '));
    await page.close();
}

// ------------------------------------------------- mouse drag regression
console.log('\n== mouse drag (HTML5 DnD) ==');
{
    const page = await newPage({ width: 1280, height: 800, touch: false });
    await setState(page, `state => {
        state.piles.tableaux[0].stack = [${SIX_CLUBS}];
        state.piles.tableaux[1].stack = [${SEVEN_HEARTS}];
    }`);
    const moved = await page.evaluate(() => {
        const from = document.querySelector('#tableau-1 .card');
        const to = document.querySelector('#tableau-2 .card');
        const fr = from.getBoundingClientRect(), tr = to.getBoundingClientRect();
        const dt = new DataTransfer();
        const fire = (el, type, x, y) => el.dispatchEvent(new DragEvent(type, {
            bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y,
        }));
        fire(from, 'dragstart', fr.x + 5, fr.y + 5);
        fire(from, 'drag', fr.x + 20, fr.y + 20);
        fire(to, 'dragover', tr.x + 5, tr.y + 5);
        fire(to, 'drop', tr.x + 5, tr.y + 5);
        fire(from, 'dragend', fr.x + 20, fr.y + 20);
        return true;
    });
    await new Promise(r => setTimeout(r, 700));
    const res = await page.evaluate(() => ({
        t0: window.solitaire.tableaux[0].stack.length,
        t1: window.solitaire.tableaux[1].stack.map(c => c.toString()),
    }));
    check('mouse drag still works: 6♣ onto 7♥', moved && res.t0 === 0 && res.t1[1] === SIX_CLUBS_STR, JSON.stringify(res));
    check('mouse drag: no console errors', page.errors.length === 0, page.errors.join(' | '));
    await page.close();
}

// ------------------------------------------------------- deck & popup taps
console.log('\n== deck tap & options popup ==');
{
    const page = await newPage();
    const deck = await rectOf(page, '#deck-slot');
    await page.touchscreen.tap(deck.x, deck.y);
    await page.waitForFunction('!document.getElementById("pre-game").classList.contains("show")', { timeout: 20000 });
    check('tap deck: game deals', true);

    await page.touchscreen.tap(...Object.values(await rectOf(page, '#game-options')).slice(0, 2));
    await new Promise(r => setTimeout(r, 400));
    const open = await page.evaluate(() => document.querySelector('.overlay').classList.contains('show'));
    check('tap gear: options popup opens', open);
    await page.screenshot({ path: fileURLToPath(new URL('options-mobile.png', SHOTS)) });
    await page.touchscreen.tap(20, 20);
    await new Promise(r => setTimeout(r, 500));
    const closed = await page.evaluate(() => !document.querySelector('.overlay').classList.contains('show'));
    check('tap outside: options popup closes', closed);
    check('popup flow: no console errors', page.errors.length === 0, page.errors.join(' | '));
    await page.close();
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);