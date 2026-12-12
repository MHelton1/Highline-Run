// The page for the offline builds: dist/local.html with its fonts built in, written to dist/offline.html.
// Used by build-win.mjs and build-android.mjs.
import { readFileSync, writeFileSync } from 'fs';
const here = (p) => new URL(p, import.meta.url).pathname;
const dist = (p) => new URL('../dist/' + p, import.meta.url).pathname;
export function offlinePage() {
  let page = readFileSync(dist('local.html'), 'utf8');
  const css = readFileSync(here('fonts.css'), 'utf8').replace(/url\(([\w-]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${readFileSync(here('fonts/' + f)).toString('base64')})`);
  const link = /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]*">/;
  if (!link.test(page)) throw new Error('font link not found in dist/local.html');
  page = page.replace(link, `<style>${css}</style>`);
  if (/https?:\/\/(?!www\.w3\.org)/.test(page.replace(/<script>[\s\S]*<\/script>/, ''))) console.warn('warning: the page still names a web address outside its script');
  writeFileSync(dist('offline.html'), page);
  console.log('offline.html', (page.length / 1024 | 0) + ' KB');
  return page;
}
