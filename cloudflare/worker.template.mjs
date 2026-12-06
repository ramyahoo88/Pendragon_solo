const CONFIG = __CONFIG_JSON__;
const APP = __APP_JSON__;
const offlineFilename = `Pendragon_Solo_v${CONFIG.version}.html`;

async function serveCatalog(request) {
  // An upstream validator describes the original catalog, before our card update.
  request.headers.delete('If-None-Match');
  request.headers.delete('If-Modified-Since');
  request.headers.delete('Range');
  const original = await fetch(request);
  if (original.status !== 200 || !original.headers.get('Content-Type')?.includes('text/html')) return original;
  const page = new Response(original.body,original);
  for (const header of ['ETag','Last-Modified','Content-Length','Accept-Ranges']) page.headers.delete(header);
  page.headers.set('Cache-Control','no-cache');
  if (request.method === 'HEAD') return page;
  const card = 'article[aria-labelledby="pendragon-title"]';
  return new HTMLRewriter()
    .on(card+' .scenarios',{element(item) { item.setInnerContent(`Four scenarios · v${CONFIG.version}`); }})
    .on(card+' a[download]',{element(link) { link.setAttribute('download',offlineFilename); }})
    .transform(page);
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const prefix = CONFIG.app_path;
    if (path === prefix.slice(0,-1)) return Response.redirect(new URL(prefix+url.search,url.origin),308);
    const app = path === prefix || path === prefix+'index.html';
    const offline = path === '/downloads/pendragon';
    if (app || offline) {
      if (!['GET','HEAD'].includes(request.method)) {
        return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
      }
      return new Response(request.method === 'HEAD' ? null : APP,{headers:{
        'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'no-cache',
        'X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'strict-origin-when-cross-origin',
        ...(offline ? {'Content-Disposition':`attachment; filename="${offlineFilename}"`} : {}),
      }});
    }
    // The preceding deployment is immutable. Forward all other games and
    // downloads there; never use the production alias, which would recurse.
    const upstream = new URL(request.url);
    upstream.host = new URL(CONFIG.previous_deployment_url).host;
    const forwarded = new Request(upstream,request);
    if ((path === '/' || path === '/index.html') && ['GET','HEAD'].includes(request.method)) return serveCatalog(forwarded);
    return fetch(forwarded);
  }
};
