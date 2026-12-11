import { test, expect, type Page } from '@playwright/test';

/** Renders a 320x240 colour-gradient PNG inside the browser and returns it as a Node Buffer. */
async function makeGradientPng(page: Page): Promise<Buffer> {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 240;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 320, 240);
    g.addColorStop(0, '#1a2a6c');
    g.addColorStop(0.5, '#b21f1f');
    g.addColorStop(1, '#fdbb2d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 320, 240);
    return c.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

test.describe('LumaRoom end-to-end', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Start every test from a clean catalog (IndexedDB is per-origin and persists between runs).
    await page.evaluate(async () => {
      const dbs = await indexedDB.databases();
      await Promise.all(
        dbs.map(
          (d) =>
            new Promise<void>((resolve) => {
              if (!d.name) return resolve();
              const req = indexedDB.deleteDatabase(d.name);
              req.onsuccess = req.onerror = req.onblocked = () => resolve();
            })
        )
      );
    });
    await page.reload();
  });

  test('launches into an empty Library with module navigation', async ({ page }) => {
    await expect(page.getByRole('navigation', { name: 'Workspace modules' })).toBeVisible();
    await expect(page.getByText('0 photos in catalog')).toBeVisible();
  });

  test('imports a photo, rates it with the keyboard, and edits it in Develop', async ({ page }) => {
    const png = await makeGradientPng(page);

    // Import via the (hidden) multi-file input
    await page
      .locator('input[type="file"]:not([webkitdirectory])')
      .setInputFiles({ name: 'gradient.png', mimeType: 'image/png', buffer: png });

    await expect(page.getByText('1 photo in catalog')).toBeVisible();
    const tile = page.getByRole('listbox', { name: 'Photo grid' }).getByRole('option').first();
    await expect(tile).toBeVisible();

    // Select and rate with the keyboard
    await tile.click();
    await page.keyboard.press('4');
    await expect(page.getByRole('button', { name: 'Set rating to 4 stars' })).toBeVisible();

    // Open Develop with "D"
    await page.keyboard.press('d');
    await expect(page.locator('canvas').first()).toBeVisible();

    // Nudge Exposure with the keyboard (Radix slider thumb handles Arrow keys)
    const exposure = page.getByRole('slider', { name: 'Exposure' });
    await exposure.focus();
    const before = Number(await exposure.getAttribute('aria-valuenow'));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const after = Number(await exposure.getAttribute('aria-valuenow'));
    expect(after).toBeGreaterThan(before);

    // Double-click resets the slider (Lightroom behaviour)
    await exposure.dblclick();

    // Toggle Before/After with the backslash key (twice returns to normal)
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('\\');
    await page.keyboard.press('\\');

    // Undo then redo should not throw
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+Shift+z');

    // Open Masking with "K", add an auto Subject mask, tweak Amount & Transition, duplicate, and open Overlay options
    await page.keyboard.press('k');
    await page.getByRole('button', { name: 'Subject', exact: true }).click();
    await expect(page.getByText('Masking (1)')).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Amount' })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Transition' })).toBeVisible();
    await page.getByRole('button', { name: /Duplicate Mask 1/i }).click();
    await expect(page.getByText('Masking (2)')).toBeVisible();
    await page.getByRole('button', { name: 'Overlay options' }).click();
    await expect(page.getByLabel('Mask overlay mode')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    // With a photo in the catalog the Export module shows its presets sidebar & actually exports a real valid JPEG file
    await page
      .getByRole('navigation', { name: 'Workspace modules' })
      .getByRole('button', { name: /export/i })
      .click();
    await expect(page.getByLabel('Export presets')).toBeVisible();
    await page.getByLabel('Enable Frame').check();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export 1 Photo/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.jpg$/i);

    await expect(page.getByText('Exported Files Ready (1)')).toBeVisible();
    const previewImg = page.locator('img[alt$=".jpg"]').first();
    await expect(previewImg).toBeVisible();
    const naturalW = await previewImg.evaluate((el: HTMLImageElement) => el.naturalWidth);
    expect(naturalW).toBeGreaterThan(200);
  });

  test('renders mobile-first bottom nav and Develop tool dock on phone viewports', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeVisible();

    const png = await makeGradientPng(page);
    await page
      .locator('input[type="file"]:not([webkitdirectory])')
      .setInputFiles({ name: 'mobile.png', mimeType: 'image/png', buffer: png });

    await page
      .getByRole('navigation', { name: 'Mobile navigation' })
      .getByRole('button', { name: 'Develop' })
      .click();

    await expect(page.getByRole('toolbar', { name: 'Mobile Develop tools' })).toBeVisible();
    await page.getByRole('toolbar', { name: 'Mobile Develop tools' }).getByRole('button', { name: 'LUT/Match' }).click();
    await expect(page.getByText('Kodak 2383 Print')).toBeVisible();
  });

  test('opens the keyboard shortcuts overlay with "?" and closes it with Escape', async ({ page }) => {
    await page.keyboard.press('?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Virtual Copy', { exact: false })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('Export module shows a graceful empty state when the catalog is empty', async ({ page }) => {
    await page.getByRole('navigation', { name: 'Workspace modules' }).getByRole('button', { name: /export/i }).click();
    await expect(page.getByText('No photos in catalog to export')).toBeVisible();
  });
});
