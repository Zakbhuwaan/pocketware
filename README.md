# pocketware

Wardrobe manager: carousel of your clothes, worn tracking, laundry gauge, and tier list for donating/buying.

Installable web app (add to Home Screen on iPhone). Everything is stored on the device in IndexedDB; there is no account or backend.

Specs live in `specs/`.

## Develop

```sh
npm install
npm run dev     # local dev server
npm test        # logic + storage tests
npm run build   # production build in dist/
```

## Deploy

Static site: build command `npm run build`, output directory `dist`. `vercel.json` sets cache headers for the service worker and hashed assets.
