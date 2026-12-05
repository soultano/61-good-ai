/* Good AI site effects: animated icons, illustrations, star sparks, reveal, scroll progress, card glow */
(function () {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Line icons (24×24, stroke). Parts with class "m" carry their own motion.
  const I = {
    compass: '<circle cx="12" cy="12" r="10"/><g class="m"><path d="M16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9Z"/></g>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle class="m" cx="12" cy="12" r="2"/>',
    sparkle: '<path class="m" d="M12 3l1.9 5.8L20 10.7l-6.1 1.9L12 18.5l-1.9-5.9L4 10.7l6.1-1.9Z"/><path d="M19 17v4M17 19h4"/>',
    pin: '<g class="m"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></g>',
    phone: '<path class="m" d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path class="m" d="M12 6v6"/><path d="M12 12l4 2"/>',
    bus: '<g class="m"><rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 17v3M16 17v3M8 14h.01M16 14h.01"/></g>',
    trophy: '<g class="m"><path d="M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></g><path d="M12 14v4M8 21h8"/>',
    users: '<circle cx="9" cy="7" r="4"/><path d="M2 21v-1a6 6 0 0 1 12 0v1"/><g class="m"><circle cx="17.5" cy="8" r="3"/><path d="M16 14a5 5 0 0 1 6 5v1"/></g>',
    gift: '<g class="m"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8s-2-5-4.5-3.5S9 8 12 8Zm0 0s2-5 4.5-3.5S15 8 12 8Z"/></g><path d="M5 12v9h14v-9M12 12v9"/>',
    bulb: '<path d="M9 18h6M10 22h4"/><path class="m" d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2Z"/>',
    bolt: '<path class="m" d="M13 2 3 14h9l-1 8 10-12h-9Z"/>',
    bag: '<g class="m"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/></g>',
    tree: '<path d="M12 22v-6"/><path class="m" d="M12 16a6 6 0 0 0 6-6 6 6 0 0 0-3-5.2A3 3 0 0 0 12 2a3 3 0 0 0-3 2.8A6 6 0 0 0 6 10a6 6 0 0 0 6 6Z"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path class="m" d="m9 12 2 2 4-4"/>',
    teacher: '<rect x="3" y="3" width="18" height="12" rx="2"/><path d="M12 15v6M8 21h8"/><path class="m" d="M7 11l3-3 2 2 4-4"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path class="m" d="M8 11V7a4 4 0 0 1 8 0v4"/><circle cx="12" cy="16" r="1.2"/>',
    school: '<path d="M3 21h18M5 21V10l7-5 7 5v11"/><path d="M10 21v-5h4v5"/><path class="m" d="M12 5V2h3.5"/>',
    heart: '<path class="m" d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9Z"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2Z"/><path d="M9 4v14M15 6v14"/><circle class="m" cx="18" cy="9" r="1.4"/>',
    palette: '<path d="M12 3a9 9 0 0 0 0 18c1.4 0 2-1 2-2 0-1.5-1.5-2 0-3h2a5 5 0 0 0 5-5c0-4.4-4-8-9-8Z"/><g class="m"><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/></g>',
    robot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V5M9 17h6"/><circle class="m" cx="12" cy="3.5" r="1.3"/><g class="eye"><path d="M9 12.5v1M15 12.5v1"/></g>',
    camera: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle class="m" cx="12" cy="13" r="3.5"/>',
    sprout: '<path d="M12 21v-9"/><g class="m"><path d="M12 12c0-4 3-6 7-6 0 4-3 6-7 6Z"/><path d="M12 14c0-3-2.5-5-6-5 0 3 2.5 5 6 5Z"/></g>',
    send: '<g class="m"><path d="M22 2 15 22l-4-9-9-4Z"/><path d="M22 2 11 13"/></g>',
    sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><g class="m"><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></g>',
    wand: '<path d="m4 20 12-12M14 6l4 4"/><path class="m" d="M19 2v3M17.5 3.5h3M7 3v2M6 4h2M20 13v2M19 14h2"/>',
    pointer: '<path class="m" d="m9 9 11 4-5 2-2 5Z"/><path d="M3 9h2M9 3v2M4.8 4.8l1.4 1.4"/>',
    star: '<path class="m" d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3l-5.5 2.9 1-6.2L3 9.6l6.2-.9Z"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7Z"/><g class="m"><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/></g>',
    rocket: '<g class="m"><path d="M12 16c-2-2-3-5.5-3-9a3 3 0 0 1 6 0c0 3.5-1 7-3 9Z"/><path d="M9 12l-3 2 1 4 3-2M15 12l3 2-1 4-3-2"/></g><path d="M11 20v2M13 20v2"/>',
    flag: '<path d="M5 22V3"/><path class="m" d="M5 4h12l-2 4 2 4H5"/>',
    gem: '<path d="M6 3h12l4 6-10 12L2 9Z"/><path class="m" d="M2 9h20M12 21 8 9l4-6 4 6Z"/>',
    chart: '<path d="M3 3v18h18"/><path class="m" d="m7 15 4-4 3 3 5-6"/>',
    globe: '<circle cx="12" cy="12" r="10"/><g class="m"><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z"/></g>'
  };
  document.querySelectorAll("[data-ic]").forEach(el => {
    const d = I[el.dataset.ic];
    if (!d) return;
    el.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
    el.querySelectorAll("path,circle,rect").forEach(n => n.setAttribute("pathLength", "1"));
    if (!el.closest(".reveal")) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("in")));
  });

  // Small illustrations, drawn in brand colours
  const V = {
    teach: '<svg viewBox="0 0 160 90"><rect x="18" y="10" width="92" height="58" rx="8" fill="#1F1A45" stroke="#41D3FF" stroke-width="2"/><path d="M32 30h44M32 42h30M32 54h52" stroke="#A9A3C9" stroke-width="4" stroke-linecap="round" class="ln"/><circle cx="98" cy="22" r="6" fill="#C8FF3D" class="tw"/><path d="M64 68v14M50 84h28" stroke="#41D3FF" stroke-width="3" stroke-linecap="round"/><circle cx="134" cy="44" r="11" style="fill:var(--fig)"/><path d="M118 88c0-12 7-20 16-20s16 8 16 20" fill="#41D3FF"/><path d="M122 60l-12-14" style="stroke:var(--fig)" stroke-width="4" stroke-linecap="round" class="arm"/></svg>',
    bot: '<svg viewBox="0 0 160 90"><rect x="40" y="14" width="96" height="30" rx="14" fill="#7C5CFF" class="b1"/><rect x="24" y="52" width="80" height="26" rx="13" fill="#2A2357" class="b2"/><circle cx="58" cy="29" r="3" fill="#fff"/><circle cx="70" cy="29" r="3" fill="#fff"/><circle cx="82" cy="29" r="3" fill="#fff"/><path d="M38 65h40" stroke="#A9A3C9" stroke-width="4" stroke-linecap="round"/><g transform="translate(120 52)"><rect width="28" height="28" rx="7" fill="#C8FF3D"/><g transform="scale(1.1667)"><path d="M13.13 5.6A6.5 6.5 0 1 0 18.4 13.13H14.5" fill="none" stroke="#16132B" stroke-width="3.5" stroke-linecap="round"/><circle cx="17.32" cy="8.27" r="2.25" fill="#16132B"/></g></g></svg>',
    kid: '<svg viewBox="0 0 160 90"><circle cx="62" cy="36" r="12" style="fill:var(--fig)"/><path d="M42 90c0-16 9-28 20-28s20 12 20 28" fill="#C8FF3D"/><path d="M76 66l14-30" style="stroke:var(--fig)" stroke-width="5" stroke-linecap="round" class="arm2"/><circle cx="92" cy="30" r="5" style="fill:var(--fig)"/><g class="pop"><circle cx="122" cy="34" r="20" fill="#C8FF3D"/><path d="m113 34 6 6 12-12" fill="none" stroke="#16132B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></g><circle cx="146" cy="14" r="3" fill="#FFC83D" class="tw"/><circle cx="104" cy="10" r="2.5" fill="#FF5FA2" class="tw d2"/><circle cx="150" cy="58" r="2" fill="#41D3FF" class="tw d3"/></svg>',
    school: '<svg viewBox="0 0 300 260"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A2357"/><stop offset="1" stop-color="#1C1838"/></linearGradient><linearGradient id="warm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A8"/><stop offset="1" stop-color="#FFC83D"/></linearGradient><clipPath id="dc"><rect x="132" y="190" width="36" height="46" rx="4"/></clipPath></defs><ellipse cx="150" cy="238" rx="140" ry="14" fill="#7C5CFF" opacity=".18"/><path class="spill" d="M132 236h36l26 16h-88Z" fill="#FFC83D"/><rect x="40" y="90" width="220" height="146" rx="6" fill="url(#sg)" stroke="rgba(255,255,255,.12)"/><path d="M28 96 150 40l122 56Z" fill="#2F2766" stroke="rgba(255,255,255,.12)"/><circle cx="150" cy="74" r="14" fill="#C8FF3D"/><text x="150" y="79.5" text-anchor="middle" font-family="Unbounded,sans-serif" font-weight="700" font-size="14" fill="#16132B">61</text><g class="wins"></g><g clip-path="url(#dc)"><rect x="132" y="190" width="36" height="46" fill="url(#warm)"/><g class="kid k1"><circle cx="140" cy="214" r="3.2" fill="#16132B"/><path d="M135.5 236v-11a4.5 4.5 0 0 1 9 0v11Z" fill="#7C5CFF"/><path d="M136 222l-4-6M144 222l4-6" stroke="#16132B" stroke-width="2" stroke-linecap="round"/></g><g class="kid k2"><circle cx="151" cy="211" r="3.4" fill="#16132B"/><path d="M146.2 236v-13a4.8 4.8 0 0 1 9.6 0v13Z" fill="#FF5FA2"/><path d="M147 219l-5-5M155 219l5-5" stroke="#16132B" stroke-width="2" stroke-linecap="round"/></g><g class="kid k3"><circle cx="161" cy="216" r="3" fill="#16132B"/><path d="M157 236v-10a4 4 0 0 1 8 0v10Z" fill="#41D3FF"/><path d="M157.5 224l-3-5M164.5 224l3-5" stroke="#16132B" stroke-width="2" stroke-linecap="round"/></g><g class="conf"><rect x="137" y="196" width="2.4" height="2.4" fill="#C8FF3D"/><rect x="147" y="194" width="2.4" height="2.4" fill="#FF5FA2"/><rect x="157" y="197" width="2.4" height="2.4" fill="#7C5CFF"/><rect x="163" y="193" width="2.4" height="2.4" fill="#41D3FF"/><rect x="143" y="199" width="2" height="2" fill="#FFC83D"/></g></g><g class="door"><rect x="132" y="190" width="36" height="46" rx="4" fill="#0D0B1E" stroke="rgba(255,255,255,.15)"/><circle cx="160" cy="214" r="2" fill="#C8FF3D"/></g><path d="M150 40V16" stroke="#A9A3C9" stroke-width="2"/><path class="flagw" d="M150 16h22l-5 6 5 6h-22" fill="#7C5CFF"/><circle cx="232" cy="26" r="5" fill="#C8FF3D" class="tw"/><circle cx="60" cy="44" r="3" fill="#41D3FF" class="tw d2"/><circle cx="270" cy="70" r="2.5" fill="#FF5FA2" class="tw d3"/></svg>'
  };
  document.querySelectorAll("[data-vg]").forEach(el => {
    el.innerHTML = V[el.dataset.vg] || "";
    const w = el.querySelector(".wins");
    if (w) {
      let h = "", i = 0;
      // Two classrooms where a teacher appears at the board while the window glows green
      const teach = { "0,1": "t1", "1,4": "t2" };
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
        if (r === 2 && (c === 2 || c === 3)) continue;
        const x = 56 + c * 33, y = 106 + r * 34, t = teach[r + "," + c];
        if (t) {
          h += `<rect x="${x}" y="${y}" width="22" height="20" rx="3" class="win ${t}"/>` +
            `<g class="tch ${t}"><rect x="${x + 2.5}" y="${y + 3}" width="11" height="8" rx="1" fill="#16132B"/><path d="M${x + 4.5} ${y + 8}l2-2 2 1.5 2.5-3" fill="none" stroke="#C8FF3D" stroke-width="1"/>` +
            `<circle cx="${x + 17}" cy="${y + 7.5}" r="2.3" fill="#16132B"/><path d="M${x + 14} ${y + 20}v-6a3 3 0 0 1 6 0v6Z" fill="#16132B"/><path class="ptr" d="M${x + 15} ${y + 13}l-3.5-3" stroke="#16132B" stroke-width="1.3" stroke-linecap="round"/></g>`;
        } else {
          h += `<rect x="${x}" y="${y}" width="22" height="20" rx="3" class="win" style="animation-delay:${((i * 7) % 16) * 0.45}s"/>`;
        }
        i++;
      }
      w.innerHTML = h;
    }
  });

  // Star sparks in the fixed sky
  const st = document.querySelector(".stars");
  if (st) {
    let seed = 61, h = "";
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = innerWidth < 600 ? 26 : 48;
    for (let i = 0; i < n; i++) {
      const s = 1 + rnd() * 2.4, lime = rnd() < 0.35;
      h += `<i style="left:${(rnd() * 100).toFixed(2)}%;top:${(rnd() * 100).toFixed(2)}%;width:${s.toFixed(1)}px;height:${s.toFixed(1)}px;background:${lime ? "var(--lime)" : "var(--star)"};animation-delay:${(rnd() * 6).toFixed(2)}s;animation-duration:${(3 + rnd() * 4).toFixed(2)}s"></i>`;
    }
    st.innerHTML = h;
  }

  // Reveal with a small stagger inside each group
  document.querySelectorAll(".grid3,.ours,.steps,.flow,.feat,.pts,.list,.road").forEach(g => {
    [...g.querySelectorAll(":scope > .reveal")].forEach((el, i) => el.style.setProperty("--d", i * 90 + "ms"));
  });
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }), { threshold: 0.12 });
  document.querySelectorAll(".reveal").forEach(el => io.observe(el));

  // Scroll progress and a gentle parallax for the sky
  const bar = document.querySelector(".prog"), sky = document.querySelector(".sky");
  let tick = false;
  const onScroll = () => {
    if (tick) return;
    tick = true;
    requestAnimationFrame(() => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const p = max > 0 ? scrollY / max : 0;
      if (bar) bar.style.transform = `scaleX(${p})`;
      if (sky && !reduce) sky.style.setProperty("--py", (-p * 120).toFixed(1) + "px");
      tick = false;
    });
  };
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Light / dark theme, remembered between visits
  const tb = document.getElementById("theme"), tc = document.getElementById("tc"), root = document.documentElement;
  const setTheme = t => {
    root.dataset.theme = t;
    if (tc) tc.content = t === "light" ? "#F6F4FF" : "#0D0B1E";
    if (tb) tb.setAttribute("aria-pressed", t === "light");
  };
  setTheme(root.dataset.theme === "light" ? "light" : "dark");
  if (tb) tb.addEventListener("click", () => {
    const t = root.dataset.theme === "light" ? "dark" : "light";
    root.classList.add("swap");
    setTheme(t);
    try { localStorage.setItem("theme", t); } catch (e) {}
    setTimeout(() => root.classList.remove("swap"), 500);
  });

  // Cards light up where the pointer is
  if (matchMedia("(hover: hover)").matches) {
    document.querySelectorAll(".card,.step,.list li").forEach(c => {
      c.addEventListener("pointermove", e => {
        const r = c.getBoundingClientRect();
        c.style.setProperty("--mx", e.clientX - r.left + "px");
        c.style.setProperty("--my", e.clientY - r.top + "px");
      });
    });
  }
})();
