import assert from 'node:assert/strict';

export async function checkReceiptLayouts(context, page) {
  let mode = 'empty';
  const id = '55555555-5555-4555-8555-555555555555';
  await context.route('**/api/raw-materials/*', async route => {
    if (!/\/(materials|suppliers)$/.test(new URL(route.request().url()).pathname)) return route.fallback();
    if (mode === 'loading') await new Promise(resolve => setTimeout(resolve, 1800));
    await route.fulfill({status:mode === 'error' ? 500 : 200, contentType:'application/json',
      body:JSON.stringify(mode === 'error' ? {error:'Simulated catalog failure: ' + 'Unavailable'.repeat(30)} :
        {items: mode === 'long' ? [{key:'long-entry', id, kind:'registered', name:'Long registered name ' + 'X'.repeat(400), notes:null, receiptCount:0}] : [], page:1, hasMore:false})});
  });
  const geometry = async (expectedColumns) => {
    const result = await page.getByTestId('form-receipt').evaluate(form => {
      const fields = [...form.querySelectorAll('fieldset')];
      const a = fields[0].getBoundingClientRect(), b = fields[1].getBoundingClientRect();
      const box = form.getBoundingClientRect();
      const overflow = [...form.querySelectorAll('fieldset,input,button,[role="alert"],[data-testid$="-selected"]')]
        .filter(el => {
          const r = el.getBoundingClientRect();
          return r.left < box.left - 1 || r.right > box.right + 1 || el.scrollWidth > el.clientWidth + 1;
        }).map(el => el.getAttribute('data-testid') || el.tagName);
      return {overflow, overlap:a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        columns: Math.abs(a.top-b.top)<2 ? 2 : 1,
        pageOverflow:document.documentElement.scrollWidth > innerWidth};
    });
    assert.deepEqual(result, {overflow:[], overlap:false, columns:expectedColumns, pageOverflow:false});
  };
  for (const width of [1280, 390]) {
    await page.setViewportSize({width,height:900});
    for (const placement of ['sidebar','wide']) {
      for (mode of ['loading','empty','error','long']) {
        await page.goto(placement === 'sidebar' ? '/raw-materials' : '/raw-materials/detail?key=mat-cumin');
        const form = page.getByTestId('form-receipt');
        await form.waitFor();
        if (placement === 'wide') await page.getByTestId('button-picker-material-clear').click();
        if (mode === 'loading') await form.getByTestId('status-loading').first().waitFor();
        if (mode === 'empty') await page.getByTestId('empty-picker-supplier').waitFor();
        if (mode === 'error') await page.getByTestId('error-picker-supplier').waitFor();
        if (mode === 'long') {
          for (const kind of ['material','supplier'])
            await page.getByTestId(`button-picker-${kind}-option-${id}`).click();
          await page.getByTestId('button-receipt-submit').click();
          await page.getByTestId('error-receipt').waitFor();
        }
        await geometry(placement === 'wide' && width === 1280 ? 2 : 1);
        console.log(`Mocked receipt layout: ${width}px ${placement} ${mode}: pass`);
      }
    }
  }
}
