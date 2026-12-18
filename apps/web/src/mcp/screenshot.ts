/**
 * Tegner tegneflaten (SVG) til en PNG, uten å gå via skjermen. Stilark og CSS-variabler legges inn i
 * en kopi av SVG-en, siden et frittstående SVG-bilde ikke arver sidens stiler.
 */
export async function renderViewToPng(widthPx: number): Promise<string> {
  const host = document.querySelector('[data-testid="viewport"]');
  const svg = host?.querySelector('svg');
  if (!host || !svg) throw new Error('Fant ikke tegneflaten.');
  const w = svg.clientWidth || 800;
  const h = svg.clientHeight || 600;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  // Fjern redigeringshjelp som ikke hører til selve tegningen: markering, håndtak, valgramme og pivot
  clone
    .querySelectorAll(
      '.bg-outline, .t-halo, .grip, .guide, .ghost, .port-hover, .port-free, .sk-halo',
    )
    .forEach((el) => el.remove());
  clone.querySelectorAll('[data-selected]').forEach((el) => el.removeAttribute('data-selected'));
  clone
    .querySelectorAll('.t-selected, .d-selected')
    .forEach((el) => el.classList.remove('t-selected', 'd-selected'));
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));

  // Stilregler fra siden (ikke @media/@font-face-detaljer som ikke trengs i bildet)
  let css = '';
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) css += rule.cssText + '\n';
    } catch {
      /* stilark fra annen opprinnelse kan ikke leses */
    }
  }
  // CSS-variabler (tema) løses opp til faste verdier og settes på rotelementet
  const root = getComputedStyle(document.documentElement);
  const names = new Set(css.match(/--[a-zA-Z0-9-]+/g) ?? []);
  let vars = '';
  for (const n of names) {
    const v = root.getPropertyValue(n).trim();
    if (v) vars += `${n}:${v};`;
  }
  clone.setAttribute('style', `${vars}font-family:system-ui,sans-serif;`);
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = css.replace(/:root/g, 'svg');
  clone.insertBefore(style, clone.firstChild);
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', getComputedStyle(host).backgroundColor || '#0f1218');
  clone.insertBefore(bg, style.nextSibling);

  const xml = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Kunne ikke tegne bildet av tegneflaten.'));
      img.src = url;
    });
    const scale = widthPx / w;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Lerret er ikke tilgjengelig.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  } finally {
    URL.revokeObjectURL(url);
  }
}
