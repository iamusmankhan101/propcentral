// Tests sign in like a browser: the session comes back as the ec_session cookie, and every request sends it back
// with the x-requested-with header the API requires on writes.
export const sessionFrom = res => res.headers.getSetCookie().map(c => c.match(/^ec_session=([a-f0-9]{64})/)?.[1]).find(Boolean)
export const auth = sid => ({ cookie: 'ec_session=' + sid, 'x-requested-with': 'ec' })
