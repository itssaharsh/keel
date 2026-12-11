# The hosted page

What https://ballast-pi-eight.vercel.app serves: the static build (`just -f frontend/Justfile build`, with a preprod key in `frontend/.env` so the build turns the wallet steps on) and, beside it, `api/chain.js`, which stands in for the dev server's `/chain` proxy. The key is set on the Vercel project as `BLOCKFROST_PROJECT_ID`, never in the build.

```sh
mkdir site && cp -r frontend/dist/. frontend/vercel/api frontend/vercel/vercel.json site/
cd site && vercel deploy --prod
```

`node frontend/vercel/check.mjs` checks which calls the function forwards.
