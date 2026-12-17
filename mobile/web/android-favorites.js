/* Soranix for Android: Favorites you can see. On the desktop a right-click on a playlist, album or
   station says "Add to Favorites"; a touch screen has only a long-press for that, and nothing says
   so. So: a star on every library cover that can be a favorite (filled when it is: a tap adds or
   removes it), and a Favorite button with the playing list in Now Playing. Loaded after app.js. */
(() => {
  const keyOf = it => `${it.svc}:${it.kind}:${it.id}`;
  const favKeys = async () => new Set((((await window.remoteCommand('favorites')) || {}).items || []).map(x => x.key));
  // the favorite a library cover stands for: its own in Favorites and Recent, else what the library makes of the row
  const itemOf = (view, row) => (!row ? null : /^sx(fav|recent)$/.test(view?.node || '') ? row.sx || null : (typeof sxItemOf === 'function' ? sxItemOf(row) : null));
  // add it, or take it off when it is one; says which now
  async function toggle(it) {
    if (!it) return null;
    if (!(await favKeys()).has(keyOf(it))) { await sxFavorite(it); return true; }
    await window.remoteCommand('unfavorite', { key: keyOf(it) });
    showMsg(`REMOVED ${String(it.name || '').toUpperCase()} FROM FAVORITES`, 2000);
    if (typeof L === 'object' && L.view?.node === 'sxfav') openSxList('sxfav', false);
    return false;
  }
  window.sxFavToggle = toggle; window.sxFavItemOf = itemOf;

  const mark = (el, on) => {
    el.textContent = (el.dataset.label ? (on ? '★ ' : '☆ ') + el.dataset.label : on ? '★' : '☆');
    el.classList.toggle('on', on);
    el.title = on ? 'Remove from Favorites' : 'Add to Favorites';
  };
  async function stars() {
    const cards = document.querySelectorAll('#cards .ytcard'), view = typeof L === 'object' ? L.view : null;
    if (!cards.length || !view || typeof sxOn === 'function' && !sxOn()) return;
    const have = await favKeys();
    cards.forEach(c => {
      const it = itemOf(view, view.rows?.[+c.dataset.i]);
      let b = c.querySelector('.sx-star');
      if (!it) return b?.remove();
      if (!b) { b = document.createElement('button'); b.className = 'sx-star'; b.type = 'button'; c.appendChild(b); }
      mark(b, have.has(keyOf(it)));
    });
  }
  // Now Playing: the playing list, with a Favorite button in its row of buttons
  const playingItem = () => (typeof sxPlaying === 'function' ? sxPlaying() : null);
  async function nowButton() {
    const row = document.querySelector('#w-lyr .np-tabs');
    if (!row) return;
    let b = row.querySelector('#np-fav');
    if (!b) { b = document.createElement('span'); b.id = 'np-fav'; b.className = 'npbtn'; b.dataset.label = 'Favorite'; row.appendChild(b); }
    const it = playingItem();
    b.style.display = it ? '' : 'none';
    if (it) mark(b, (await favKeys()).has(keyOf(it)));
  }

  addEventListener('click', async e => {
    const star = e.target.closest?.('.sx-star, #np-fav');
    if (!star) return;
    e.preventDefault(); e.stopPropagation();
    const view = typeof L === 'object' ? L.view : null;
    const it = star.id === 'np-fav' ? playingItem() : itemOf(view, view?.rows?.[+star.closest('.ytcard')?.dataset.i]);
    const on = await toggle(it);
    if (on !== null) mark(star, on);
  }, true);

  let queued = false;
  const refresh = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; stars().catch(() => {}); nowButton().catch(() => {}); }, 60); };
  // (at once: the page's load may be over by now)
  const start = () => { new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true }); refresh(); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
