/// <reference types="node" />
// The site's hosting (wrangler.jsonc, worker.js, address.js, public/_headers), its analytics and its deploy,
// checked against what the site is, so they cannot drift apart: production answers on the site's
// one address (www) and sends the bare domain there, every page carries the one analytics beacon,
// the build is baked with the game server's address, and nothing of the previous host is left.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { APEX, HOME, redirectFor } from '../address.js'
import worker from '../worker.js'
import * as entry from '../worker.js'

const CLIENT = resolve(import.meta.dirname, '..')
const ROOT = resolve(CLIENT, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

/** The site's one address. */
const SITE = 'https://www.koalacub.club'
/** The token of the koalacub.club zone's Web Analytics site (Cloudflare dashboard). */
const ANALYTICS_TOKEN = '8248a96d7eb64ba582bb2bb962fccaeb'
/** The multiplayer server (server/wrangler.jsonc, production). */
const GAME = 'game.koalacub.club'

/** JSON with comments and trailing commas, as wrangler reads it. Strings are kept as they are. */
function jsonc(text: string) {
  // A string, a comment of either kind, or one other character.
  const parts = [
    ...text.matchAll(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[\s\S]/g),
  ]
    .map(([part]) => part)
    .filter((part) => !part.startsWith('//') && !part.startsWith('/*'))
  // A comma whose next part, past white space, closes an object or an array is a trailing one.
  const kept = parts.filter((part, at) => {
    if (part !== ',') return true
    const next = parts.slice(at + 1).find((after) => !/^\s$/.test(after))
    return next !== '}' && next !== ']'
  })
  return JSON.parse(kept.join(''))
}

const config = jsonc(read('client/wrangler.jsonc'))
const server = jsonc(read('server/wrangler.jsonc'))
const ci = read('.github/workflows/ci.yml')

/** An assets binding that answers from a fixed table, and records what it was asked. */
function assets(table: Record<string, () => Response>) {
  const asked: string[] = []
  return {
    asked,
    env: {
      ASSETS: {
        async fetch(request: Request) {
          const { pathname } = new URL(request.url)
          asked.push(pathname)
          return (table[pathname] ?? table['*'])()
        },
      },
    },
  }
}

const html = (body = 'app') =>
  new Response(body, { headers: { 'content-type': 'text/html' } })

describe('hosting', () => {
  test('production answers on www and the bare domain, and nowhere else', () => {
    expect(`https://${HOME}`).toBe(SITE)
    expect(APEX).toBe(new URL(SITE).hostname.replace(/^www\./, ''))
    expect(config.routes).toEqual([
      { pattern: `${HOME}/*`, zone_name: APEX },
      { pattern: `${APEX}/*`, zone_name: APEX },
    ])
    expect(config.workers_dev).toBe(false)
  })

  test('the canonical link, the sitemap and robots.txt name the one address', () => {
    expect(read('client/index.html')).toContain(
      `<link rel="canonical" href="${SITE}/" />`,
    )
    const sitemap = read('client/public/sitemap.xml')
    expect(sitemap).toContain(`<loc>${SITE}/</loc>`)
    expect(sitemap).not.toMatch(/https?:\/\/koalacub\.club/)
    expect(read('client/public/robots.txt')).toContain(`${SITE}/sitemap.xml`)
  })

  test('the Worker serves the build Vite writes, as a single-page app', () => {
    expect(config.main).toBe('./worker.js')
    expect(config.assets).toMatchObject({
      directory: './dist',
      binding: 'ASSETS',
      run_worker_first: true,
      not_found_handling: 'single-page-application',
    })
  })

  test('the bare domain and plain HTTP redirect to the one address, keeping path and query', () => {
    const cases: [string, string | undefined][] = [
      ['https://koalacub.club/', `${SITE}/`],
      ['https://koalacub.club/feed?x=1', `${SITE}/feed?x=1`],
      ['http://koalacub.club/a', `${SITE}/a`],
      ['https://koalacub.club./a', `${SITE}/a`],
      ['https://KOALACUB.CLUB/a', `${SITE}/a`],
      ['http://www.koalacub.club/a?b=2', `${SITE}/a?b=2`],
      ['https://www.koalacub.club/a', undefined],
      // A Preview is served where it is.
      ['https://pr-7-koala-web.rovira.workers.dev/a', undefined],
    ]
    for (const [from, to] of cases)
      expect(redirectFor(new URL(from)), from).toBe(to)
  })

  test("the Worker's entry module exports only its handler", () => {
    // workerd reads every named export of the entry module as an entrypoint, and refuses to
    // start on one that is not a handler (a constant, a helper): those live in address.js.
    expect(Object.keys(entry)).toEqual(['default'])
  })

  test('the script answers a redirect with 308 and the site headers', async () => {
    const { env, asked } = assets({ '*': () => html() })
    const answer = await worker.fetch(
      new Request('https://koalacub.club/x?y=1'),
      env,
    )
    expect(answer.status).toBe(308)
    expect(answer.headers.get('location')).toBe(`${SITE}/x?y=1`)
    expect(answer.headers.get('strict-transport-security')).toBe(
      'max-age=63072000',
    )
    expect(asked).toEqual([])
  })

  test('pages come from the build; a missing built file is a 404, not the app', async () => {
    const { env } = assets({
      '/assets/app.js': () =>
        new Response('js', {
          headers: { 'content-type': 'text/javascript' },
        }),
      // What the single-page fallback answers for any address with no file.
      '*': () => html(),
    })
    const page = await worker.fetch(new Request(`${SITE}/some/deep`), env)
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('app')
    const built = await worker.fetch(new Request(`${SITE}/assets/app.js`), env)
    expect(await built.text()).toBe('js')
    const gone = await worker.fetch(new Request(`${SITE}/assets/gone.js`), env)
    expect(gone.status).toBe(404)
    expect(gone.headers.get('x-content-type-options')).toBe('nosniff')
  })

  test("the build's headers: HSTS, nosniff, immutable assets, and nothing stops compression", () => {
    const headers = read('client/public/_headers')
    expect(headers).toContain('Strict-Transport-Security: max-age=63072000')
    expect(headers).toContain('X-Content-Type-Options: nosniff')
    expect(headers).toMatch(
      /\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/,
    )
    for (const file of [
      'client/public/_headers',
      'client/worker.js',
      'client/address.js',
    ]) {
      const code = read(file)
        .split('\n')
        .filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line))
        .join('\n')
      expect(code, file).not.toMatch(/no-transform/i)
    }
  })

  test('the page loads the analytics beacon exactly once, with the site token', () => {
    const tags = [
      ...read('client/index.html').matchAll(
        /<script[^>]*src="https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js"[^>]*>/g,
      ),
    ]
    expect(tags).toHaveLength(1)
    // spa: a move inside the page is not one more page view.
    expect(tags[0][0]).toContain(
      `{"token": "${ANALYTICS_TOKEN}", "spa": false}`,
    )
  })

  test("the deploy bakes in the game server's address, which lets the site in", () => {
    expect(ci).toContain(`VITE_GAME_HTTP_URL: https://${GAME}`)
    expect(ci).toContain(`VITE_GAME_WS_URL: wss://${GAME}`)
    const production = server.env.production
    expect(production.routes).toContainEqual({
      pattern: GAME,
      custom_domain: true,
    })
    expect(production.vars.ALLOWED_ORIGINS.split(',')).toContain(SITE)
  })

  test('nothing of the previous host is left', () => {
    expect(existsSync(join(CLIENT, 'vercel.json'))).toBe(false)
    expect(read('client/package.json')).not.toContain('@vercel/')
    expect(read('client/src/App.tsx')).not.toContain('@vercel/')
    expect(ci).not.toMatch(/vercel/i)
  })
})
