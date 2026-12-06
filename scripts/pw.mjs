// Shared Playwright launcher (uses the locally cached Chromium for Testing).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/godmode/node_modules/playwright-core');
export const EXEC = process.env.CHROME_PATH || `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
export async function launch(opts = {}) { return chromium.launch({ executablePath: EXEC, headless: true, ...opts }); }
