/**
 * The site's addresses, and where a request is redirected: the part of worker.js that is
 * logic, in a module of its own because a Worker's entry module may export only handlers.
 * Plain JavaScript, typed in JSDoc (and address.d.ts), so the tests run it as it is.
 */

/** The site's one address. */
export const HOME = 'www.koalacub.club'

/** The bare domain, which redirects to HOME. */
export const APEX = 'koalacub.club'

/**
 * Where a request for `url` is sent instead, or undefined when it is answered here.
 *
 * @param {URL} url
 * @returns {string | undefined}
 */
export function redirectFor(url) {
  const host = url.hostname.replace(/\.$/, '').toLowerCase()
  if (host === APEX) return `https://${HOME}${url.pathname}${url.search}`
  if (url.protocol === 'http:')
    return `https://${host}${url.pathname}${url.search}`
  return undefined
}
