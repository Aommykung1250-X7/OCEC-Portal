// Reveal each step as a whole once the moving line has passed its top edge.
function smooth(value) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

export function mountGuideReveal(section) {
  const media = window.matchMedia("(min-width: 640px) and (prefers-reduced-motion: no-preference)");
  const blocks = section.querySelectorAll("h2, li, img");
  let frame;

  function reset() {
    section.style.removeProperty("--guide-cut");
    blocks.forEach((block) => block.style.removeProperty("opacity"));
  }

  function draw() {
    frame = null;
    const { top, height } = section.getBoundingClientRect();
    if (top >= window.innerHeight || top + height <= 0) return;
    const progress = smooth((0.902 - top / window.innerHeight) / 0.702);
    if (progress === 1) {
      reset();
      return;
    }
    const cut = (1 - progress) * height;
    const opacity = Array.from(blocks, (block) =>
      smooth((block.getBoundingClientRect().top - top - cut) / Math.max(48, height * 0.12))
    );
    section.style.setProperty("--guide-cut", cut + "px");
    blocks.forEach((block, index) => { block.style.opacity = opacity[index]; });
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(draw);
  }

  const observer = new ResizeObserver(schedule);
  function sync() {
    if (media.matches) {
      observer.observe(section);
      window.addEventListener("scroll", schedule, { passive: true });
      window.addEventListener("resize", schedule);
      schedule();
    } else {
      stop();
    }
  }

  function stop() {
    observer.disconnect();
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.cancelAnimationFrame(frame);
    frame = null;
    reset();
  }

  sync();
  media.addEventListener("change", sync);
  return () => {
    media.removeEventListener("change", sync);
    stop();
  };
}
