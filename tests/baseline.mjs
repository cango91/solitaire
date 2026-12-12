// Baseline check: load the game in headless Brave at desktop + mobile viewports,
// deal a game, and report layout metrics + console errors.
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';

const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const GAME_URL = process.env.GAME_URL || 'http://localhost:8080/index.html';

const browser = await puppeteer.launch({
    executablePath: BRAVE,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

async function snapshot(label, viewport, touch) {
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
    await page.setViewport({ width: viewport.width, height: viewport.height, isMobile: touch, hasTouch: touch, deviceScaleFactor: 2 });
    await page.goto(GAME_URL, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.solitaire !== undefined');
    // deal the game
    await page.click('#deck-slot');
    await page.waitForFunction('!document.getElementById("pre-game").classList.contains("show")', { timeout: 15000 });
    await new Promise(r => setTimeout(r, 800));
    const metrics = await page.evaluate(() => {
        const de = document.documentElement;
        const slot = document.querySelector('.slot.large');
        const card = document.querySelector('.card.large');
        const upper = document.querySelector('.upper-row');
        return {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollWidth: de.scrollWidth,
            scrollHeight: de.scrollHeight,
            hOverflow: de.scrollWidth > window.innerWidth,
            cardFont: getComputedStyle(card).fontSize,
            slotW: slot.getBoundingClientRect().width,
            upperW: upper.getBoundingClientRect().width,
            upperRight: upper.getBoundingClientRect().right,
        };
    });
    console.log(`--- ${label} ---`);
    console.log(JSON.stringify(metrics, null, 2));
    if (errors.length) console.log('CONSOLE ERRORS:', errors);
    await page.screenshot({ path: fileURLToPath(new URL(`shots/${label}.png`, import.meta.url)) });
    await page.close();
}

await snapshot('baseline-desktop', { width: 1280, height: 800 }, false);
await snapshot('baseline-mobile', { width: 390, height: 844 }, true);
await snapshot('baseline-mobile-small', { width: 360, height: 640 }, true);

await browser.close();
console.log('done');