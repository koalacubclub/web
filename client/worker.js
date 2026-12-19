/**
 * www.koalacub.club's Worker (wrangler.jsonc): the static build, served as Workers assets, at one
 * address over HTTPS. It runs first on every request:
 *
 * - plain HTTP goes to HTTPS, and the bare domain (koalacub.club) to www, the address the
 *   canonical link, sitemap and robots.txt name, keeping the path and the query (308);
 * - an address the build has no file for gets index.html (wrangler.jsonc), but one under
 *   /assets/, Vite's built files, is a 404: a missing script or style is not the app, and the
 *   year-long cache of /assets/* must not keep it;
 * - everything else is the build, with the headers of public/_headers.
 *
 * A Preview (*.workers.dev) is served as it is. Plain JavaScript, typed in JSDoc, so
 * src/hosting.test.ts runs it as it is. Its only export is the handler: a Worker's entry module
 * may export nothing else (the addresses and the redirect rule are address.js).
 */

import { redirectFor } from './address.js'

/** Headers on the answers built here (public/_headers covers the build's). */
const HEADERS = {
  'strict-transport-security': 'max-age=63072000',
  'x-content-type-options': 'nosniff',
}

/**
 * @typedef {object} Env
 * @property {{ fetch(request: Request): Promise<Response> }} ASSETS The static build (dist/), as
 *   wrangler.jsonc's assets binding.
 */

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const url = new URL(request.url)
    const location = redirectFor(url)
    if (location) {
      // 308: permanent, and the method is kept.
      return new Response(null, {
        status: 308,
        headers: { ...HEADERS, location },
      })
    }
    const answer = await env.ASSETS.fetch(request)
    if (
      url.pathname.startsWith('/assets/') &&
      answer.headers.get('content-type')?.startsWith('text/html')
    ) {
      return new Response('Not found', {
        status: 404,
        headers: { ...HEADERS, 'content-type': 'text/plain' },
      })
    }
    return answer
  },
}
