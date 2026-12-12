import { glob } from 'node:fs/promises';
import { AxeBuilder } from '@axe-core/playwright';
import { preview } from 'astro';
import { chromium } from 'playwright';

// Check the Starlight site, not the separately generated YARD archives.
const routes = ['/', '/config-generator/', '/logos-and-assets/', '/404.html'];
for await (const file of glob('docs/**/index.html', { cwd: 'dist' })) {
  routes.push('/' + file.replaceAll('\\', '/').replace(/index\.html$/, ''));
}

const server = await preview({ server: { host: '127.0.0.1' } });
let browser;
try {
  browser = await chromium.launch();
  for (const colorScheme of ['dark', 'light']) {
    const context = await browser.newContext({ colorScheme, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    for (const route of routes) {
      const response = await page.goto(`http://127.0.0.1:${server.port}${route}`);
      if (!response.ok()) throw new Error(`${route}: ${response.status()}`);
      await page.waitForSelector(`html[data-theme="${colorScheme}"]`);
      const { violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      for (const violation of violations) {
        process.exitCode = 1;
        for (const node of violation.nodes) {
          console.error(`${colorScheme} ${route} ${node.target}: ${node.failureSummary}`);
        }
      }
    }
    await context.close();
    console.log(`Checked ${routes.length} pages in ${colorScheme} mode.`);
  }
} finally {
  await browser?.close();
  await server.stop();
}
