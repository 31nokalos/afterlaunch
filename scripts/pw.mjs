// Shared Playwright launcher. Needs playwright-core (npm i -D playwright-core, or set PLAYWRIGHT_CORE to its path)
// and a Chromium binary (CHROME_PATH, or the browser Playwright installs with `npx playwright install chromium`).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
export const EXEC = process.env.CHROME_PATH || undefined;
export async function launch(opts = {}) { return chromium.launch({ executablePath: EXEC, headless: true, ...opts }); }
