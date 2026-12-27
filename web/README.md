# The site

An [Astro](https://astro.build) site with a page for every suburb and region, and one map that they all share. Cloudflare serves the pages as plain files; a small Worker handles old links, address search and parts of data files.

| Folder                                   | What's in it                                                                                                   |
|------------------------------------------|----------------------------------------------------------------------------------------------------------------|
| `src/pages`, `src/components`, `src/lib` | the written pages, made when the site is built                                                                 |
| `src/engine`                             | the map: downloads suburbs, draws the dots, knows the past. No interface. `format.js` describes the data files |
| `src/map`                                | the interface around it: the panel, search, filters, history                                                   |
| `worker`                                 | the Cloudflare Worker                                                                                          |
| `data`                                   | turns `results/` into the map's data files                                                                     |
| `scripts`                                | builds the site, previews it, makes the share pictures                                                         |
| `tests`                                  | see below                                                                                                      |

## Work on it

```sh
npm ci
pip install -r data/requirements.txt
data/update.sh <clone of this repository> <state folder> <data folder>   # makes the data and builds the site into dist/, about a minute
NBN_DATA=<data folder> npm run preview                                   # http://127.0.0.1:8600
NBN_DATA=<data folder> npm run build                                     # only the site, after changing its code
```

The state folder is `state/state.tar` from the R2 bucket, unpacked. It holds everything each address has said since 2023, so that git's history doesn't have to be read again.

## Test it

```sh
npm run check
node --test tests/worker.test.mjs
python -m pytest tests/test_data.py
SITE=http://127.0.0.1:8600 node --test --test-force-exit tests/browser.test.mjs   # needs a preview and Chrome
```

`.github/workflows/web.yml` runs all of them on every pull request that changes `web/`. For the browser it builds the site with a copy of the data that was last published, so a change to how the data is made (`data/`) is covered only by `test_data.py` there and by `check.mjs` when it's published.

## How it's updated

`.github/workflows/site.yml` runs whenever the updater (`auto.yml`, about hourly) has saved new results, while the repository variable `PUBLISH_SITE` is `true` (`SITE_CHECK` holds the Worker's own workers.dev address, where each update is checked):

1. `data/checks.py` adds the checks made since the last run to the saved history.
2. `suburbs.py`, `files.mjs`, `areas.mjs`, `past.py` and `totals.mjs` build all the data files.
3. `check.mjs` stops the run if anything doesn't add up, or if suburbs or addresses have gone missing.
4. `scripts/build.mjs` gives every data file a name with its version in it, and builds the pages.
5. `publish.mjs` uploads the new data files, then the pages, checks that the site works (or goes back to the version before) and saves the state.

After that, a few of the browser tests run on what was just published. If a run or one of those tests fails, it opens an issue, unless one is still open.

A data file never changes once it's published, so browsers keep it for good, and `npx wrangler rollback` takes the data back along with the pages. Replaced files are deleted after 30 days.

**Going back:** first set `PUBLISH_SITE` to `false`, or the next run publishes again. Then either `npx wrangler rollback` for the version before, or, in Cloudflare's dashboard, delete the Worker route `nbn.lukeprior.com/*` to put the old site back. The old site has no page for links like `/nsw/marrickville/`, so those will be blank there.

**Switching over** from the old site (`site/`, on Cloudflare Pages) to this one:

1. Before: in CARTO's Basemaps dashboard, allow the street map's key (`?key=` in `src/engine/streets.js`) only on `nbn.lukeprior.com`, `beta.nbn.lukeprior.com` and `nbn-map-site.lukeprior3.workers.dev`. Where it's refused, the map asks again without it.
2. On the day: in Cloudflare's dashboard, add the route `nbn.lukeprior.com/*` to the Worker `nbn-map-site`. Leave the Pages site alone.
3. Search for an address there in a browser. Updates are only checked at the workers.dev address, so also look with `curl -sI`: `/` and `/nsw/marrickville/` answer 200 with `max-age=0` and no `x-robots-tag`; `/?suburb=marrickville&state=nsw` answers 301 with `no-store`; `/nsw/nowhere/` answers 404; and `/robots.txt` names the sitemap. Browsers can show someone the old home page for up to 4 hours more.
4. Delete the variable `PICTURES_AT` and run `site.yml` by hand, or shared links keep fetching their pictures from the beta.
5. Merge the change to the repository's front page (branch `fix/polish-frontpage`).
6. In Search Console, submit `https://nbn.lukeprior.com/sitemap.xml` again.
7. After, once 4 is live: send `beta.nbn.lukeprior.com/*` to the same path on the real address with a Cloudflare redirect rule (302), and close issue #485. A redirect in the Worker would miss the pages. To go back to the old site, turn the rule off first: the old site's notice links to the beta.
8. A month later, when going back is off the table: take out the copying of `main.js` and `main.css` in `scripts/build.mjs`, and `code/sitemap.py` with its step in `auto.yml`. Keep the step that sends `static-deploy`: it starts `site.yml`.
9. Only then delete `static.yml`, `site/` and the Pages project.

If a run stops because "far more changed than usual" and that's right (the first run ever, or after a few days without one), start it by hand with *force*. `state/state-0.tar` to `state-3.tar` in the bucket are weekly copies of the saved history.

It needs the secrets `CLOUDFLARE_SITE_TOKEN` (Workers Scripts: edit, Workers R2 Storage: edit) and `CLOUDFLARE_ACCOUNT_ID`.

Share pictures are remade after each update where the figure in them has changed, at most 30 a run (`data/share.mjs`; `state/pictures.json` in the bucket remembers what each one says). They can't fail an update: if none can be made, that opens an issue of its own. To redo them all after changing how they look, delete `state/pictures.json`; that takes about ten days. A page without a picture uses `og.png`.
