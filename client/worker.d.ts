// The types of worker.js, which is plain JavaScript so that Wrangler deploys it and the tests run
// it as it is.
declare const worker: {
  fetch(
    request: Request,
    env: { ASSETS: { fetch(request: Request): Promise<Response> } },
  ): Promise<Response>
}
export default worker
