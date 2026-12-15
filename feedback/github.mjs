// GitHub can signal throttling on either a public read or a private write.
// An ordinary 403 is a refusal. Never inspect or return provider error text.
/** @param {Response} response */
export function throttled({ status, headers }) {
  return (
    status === 429 ||
    (status === 403 &&
      (headers.get('x-ratelimit-remaining') === '0' ||
        /^\d+$/.test(headers.get('retry-after') ?? '')))
  )
}
