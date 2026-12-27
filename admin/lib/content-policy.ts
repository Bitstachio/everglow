export const CONTENT_POLICY = "Content-Security-Policy";

type PolicyOptions = { isDevelopment?: boolean };

/**
 * What a page may load and where it may send something. A second wall, for the day that someone gets HTML or a script of
 * their own into a page: it doesn't run, and nothing on the page can be sent to another site in the background. It can't
 * stop a link or a redirect that leaves the page.
 *
 * Next.js writes scripts into each page, different ones every time, so hashes don't work. It puts this nonce on them
 * when the request has this header. That needs a page to be made for each request, which every page here is: the root
 * layout reads the theme from a cookie. A page that is built ahead would get no nonce, and its scripts wouldn't run.
 */
export const contentPolicy = (nonce: string, { isDevelopment = false }: PolicyOptions = {}) =>
  Object.entries({
    "default-src": "'self'",
    // Only `next dev` needs more, in these two lines: React's error messages use eval, the error window its own styles.
    "script-src": `'self' 'nonce-${nonce}'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    "style-src": `'self'${isDevelopment ? " 'unsafe-inline'" : ""}`,
    // Charts and tables set widths and heights in the HTML. A whole style sheet still has to be one of our files.
    "style-src-attr": "'unsafe-inline'",
    // blob: is the photo on a report, which the browser gets from our own server and not from storage.
    "img-src": "'self' blob:",
    "object-src": "'none'",
    "frame-src": "'none'",
    "frame-ancestors": "'none'",
    "base-uri": "'none'",
    // Signing in is a link and not a form, so no form goes to Auth0.
    "form-action": "'self'",
  })
    .map(([name, sources]) => `${name} ${sources}`)
    .join("; ");
