import app, { pendingPushes } from '../server/server.js'

// Vercel strips the function route in some setups; make sure Express always sees /api/*
export default function handler(req, res) {
  const url = req.url || '/'
  if (!/^\/api(\/|$|\?)/.test(url)) req.url = '/api' + (url.startsWith('/') ? url : '/' + url)
  // hold the response until queued Web Push sends finish (max 8s), or Vercel freezes them mid-flight
  const end = res.end.bind(res)
  res.end = (...a) => {
    Promise.race([Promise.allSettled([...pendingPushes]), new Promise(r => setTimeout(r, 8000))]).then(() => end(...a))
    return res
  }
  return app(req, res)
}
