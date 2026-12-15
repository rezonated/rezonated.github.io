// Mounts each figure.demo when it scrolls near the viewport and pauses it when it leaves.
// A demo module exports mount(stage, ctx) and returns { pause(), resume(), destroy() } (all optional).
const here = new URL('.', import.meta.url);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const live = new Map();

function ctxFor(fig) {
  return {
    get reducedMotion() { return reduced.matches; },
    three: () => import(fig.dataset.three),
  };
}

const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const fig = e.target;
    let st = live.get(fig);
    if (e.isIntersecting) {
      if (!st) {
        st = { visible: true };
        live.set(fig, st);
        const stage = fig.querySelector('.demo-stage');
        import(new URL(fig.dataset.demo + '.js', here).href)
          .then((m) => Promise.resolve(m.mount(stage, ctxFor(fig))))
          .then((inst) => {
            stage.querySelector('.demo-fallback')?.remove();
            st.inst = inst || {};
            if (!st.visible) st.inst.pause?.();
          })
          .catch((err) => {
            stage.querySelector('.demo-fallback')?.replaceWith(Object.assign(document.createElement('p'), { className: 'demo-fallback', textContent: 'This demo failed to load.' }));
            console.error('demo ' + fig.dataset.demo + ':', err);
          });
      } else if (!st.visible) {
        st.visible = true;
        st.inst?.resume?.();
      }
    } else if (st && st.visible) {
      st.visible = false;
      st.inst?.pause?.();
    }
  }
}, { rootMargin: '300px 0px' });

document.querySelectorAll('figure.demo').forEach((f) => io.observe(f));
