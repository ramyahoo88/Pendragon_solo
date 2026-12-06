const CONFIG = __CONFIG_JSON__;
const APP = __APP_JSON__;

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
        ...(offline ? {'Content-Disposition':`attachment; filename="Pendragon_Solo_v${CONFIG.version}.html"`} : {}),
      }});
    }
    // The preceding deployment is immutable. Forward all other games and
    // downloads there; never use the production alias, which would recurse.
    const upstream = new URL(request.url);
    upstream.host = new URL(CONFIG.previous_deployment_url).host;
    return fetch(new Request(upstream,request));
  }
};
