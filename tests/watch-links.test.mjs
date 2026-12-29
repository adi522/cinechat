import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWatchLinks } from '../api/_lib/watch-links.js';

// A trimmed copy of the real markup from themoviedb.org/movie/11/watch?locale=IN.
const PAGE = `
<div class="ott_provider"><h3>Stream</h3><div><ul class="providers">
  <li class="ott_filter_best_price ott_filter_hd"><div>
    <a class="relative" href="https://click.justwatch.com/a?cx=x&amp;r=https%3A%2F%2Fwww.hotstar.com%2Fin%2Fmovies%2Fstar-wars-a-new-hope%2F1260016021&amp;uct_country=in" aria-label="Watch Star Wars on JioHotstar" target="_blank" rel="noopener">
      <img src="https://media.themoviedb.org/t/p/original/x.png">
    </a><span class="wrapper flatrate"></span>
  </div></li>
  <li class="ott_filter_best_price ott_filter_sd"><div>
    <a class="relative" href="https://click.justwatch.com/a?cx=x&amp;r=https%3A%2F%2Fmoviesandtv.myvi.in%2Fmovie%2Fstar-wars-a-new-hope&amp;uct_country=in">
      <img alt="Now Streaming on VI Movies and tv">
    </a>
  </div></li>
</ul></div></div>
<div class="ott_provider"><h3>Buy</h3><div><ul class="providers">
  <li class="ott_filter_best_price ott_filter_sd"><div>
    <a class="relative" href="https://click.justwatch.com/a?cx=x&amp;r=https%3A%2F%2Fwww.youtube.com%2Fresults%3Fsearch_query%3DStar%2BWars&amp;uct_country=in" aria-label="Buy Star Wars on YouTube">
      <img src="https://media.themoviedb.org/t/p/original/y.png">
    </a><span class="wrapper buy"></span>
  </div></li>
</ul></div></div>
`;

test('provider tiles become their own destinations, not the tracker', () => {
  const links = parseWatchLinks(PAGE);
  assert.equal(links.length, 3);
  assert.deepEqual(links.map((l) => l.provider), ['JioHotstar', 'VI Movies and tv', 'YouTube']);
  assert.equal(links[0].url, 'https://www.hotstar.com/in/movies/star-wars-a-new-hope/1260016021');
  assert.equal(links[0].monetisation, 'flatrate');
  assert.equal(links[2].url.startsWith('https://www.youtube.com/results?search_query='), true);
  assert.equal(links.some((l) => l.url.includes('justwatch')), false, 'never hand the reader a click tracker');
});

test('markup without tiles parses to nothing, so the caller can fall back', () => {
  assert.deepEqual(parseWatchLinks('<div>nothing here</div>'), []);
  assert.deepEqual(parseWatchLinks(''), []);
});
