import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  materializeTemplateFiles,
  resolveTemplateStarterFiles,
} from './template-engine.registry';

const ACTIVE_TEMPLATE_IDS = [
  'multiple_choice',
  'sorting',
  'drag_drop',
  'code_debugger',
  'fill_blank',
  'checkbox',
  'true_false',
] as const;

describe('template-engine.registry (7 Kabiru LMS Game Templates)', () => {
  for (const templateId of ACTIVE_TEMPLATE_IDS) {
    it(`resolves real disk starter files with Kabiru LMS styling & SDK hooks for "${templateId}"`, async () => {
      const files = await resolveTemplateStarterFiles(templateId);

      // Pastikan bukan fallback generik
      assert.equal(files.html.includes('Selesaikan Tantangan'), false);
      assert.ok(files.html.includes('<!DOCTYPE html>'));

      // Pastikan styling default mengikuti palet Kabiru LMS Siswa
      assert.ok(files.css.includes('#277bc0'));
      assert.ok(files.css.includes('#f0f1f3'));
      assert.ok(files.css.includes('#00bc7d'));
      assert.ok(files.css.includes('box-shadow: 0 5px 0 0'));

      // Pastikan integrasi SDK Kabiru (via shared KabiruRuntime SSOT) & bebas innerHTML (anti-XSS)
      assert.ok(files.js.includes('window.KabiruRuntime'));
      assert.ok(files.js.includes('window.Kabiru.onInit'));
      assert.ok(files.js.includes('window.Kabiru.onConfigUpdate'));
      assert.ok(files.js.includes('window.Kabiru.onSubmitRequest'));
      assert.ok(files.js.includes('window.Kabiru.complete'));
      assert.equal(files.js.includes('innerHTML'), false);
    });
  }

  it('otomatis meng-upgrade snapshot DB fallback generik ke engine resmi di disk, namun menghormati kustomisasi DB (FR-21)', async () => {
    const upgraded = await resolveTemplateStarterFiles('drag_drop', {
      html: '<button id="complete-btn">Selesaikan Tantangan</button>',
      css: 'body { color: red; }',
      js: 'console.log("stale");',
    });
    assert.equal(upgraded.html.includes('Selesaikan Tantangan'), false);
    assert.ok(upgraded.html.includes('Drag &amp; Drop'));

    const customOverride = await resolveTemplateStarterFiles('multiple_choice', {
      html: '<html><h1>Custom CMS Template</h1></html>',
      css: ':root { --kabiru-primary: #277bc0; }',
      js: 'window.Kabiru.onInit(function(){});',
    });
    assert.ok(customOverride.html.includes('Custom CMS Template'));
  });

  it('fallback aman ke DB atau generic engine bila templateId tidak dikenal', async () => {
    const fromDb = await resolveTemplateStarterFiles('custom_future_tpl', {
      html: '<html>db-custom</html>',
      css: 'body{}',
      js: '// ok',
    });
    assert.equal(fromDb.html, '<html>db-custom</html>');

    const generic = await resolveTemplateStarterFiles('unknown_tpl_xyz');
    assert.ok(generic.html.includes('Selesaikan Tantangan'));
    assert.ok(generic.css.includes('#277bc0'));
  });

  it('materializeTemplateFiles meng-escape karakter HTML pada snapshot config (anti-XSS)', async () => {
    const materialized = await materializeTemplateFiles('true_false', {
      content: { statement: '</script><script>alert(1)</script>', correctAnswer: false },
    });
    const jsFile = materialized.find((f) => f.relativePath === 'script.js');
    assert.ok(jsFile);
    assert.equal(jsFile.content.includes('</script>'), false);
    assert.ok(jsFile.content.includes('\\u003c/script\\u003e'));
  });
});
