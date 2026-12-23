// How it works: the page's own <video> element is promoted to the browser's "top
// layer" (by making it a popover) and stretched to fill the window. It is never
// cloned or moved in the DOM, so streaming, DRM and playback position all survive,
// nothing plays twice, and no ancestor's overflow/transform/z-index can clip it.

(() => {
  const IDLE_MS = 2500; // hide the button / controls after this long without movement
  const MIN_WIDTH = 120; // ignore videos smaller than this
  const MIN_HEIGHT = 68;
  const BUTTON_SIZE = 36;
  const BUTTON_INSET = 10;
  const MARK = "data-video-popout";
  const LOCK = "data-video-popout-lock";

  // ---------------------------------------------------------------- helpers

  const sheet = (css) => {
    const s = new CSSStyleSheet();
    s.replaceSync(css);
    return s;
  };

  // Built with DOM calls rather than innerHTML so Trusted Types pages accept it.
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children);
    return node;
  };

  const icon = (path) => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", path);
    svg.append(p);
    return svg;
  };

  const ICONS = {
    popout: "M4 4h7v2H7.4l4 4L10 11.4l-4-4V11H4V4Zm9 0h7v7h-2V7.4l-4 4-1.4-1.4 4-4H13V4ZM4 13h2v3.6l4-4 1.4 1.4-4 4H11v2H4v-7Zm14 0h2v7h-7v-2h3.6l-4-4 1.4-1.4 4 4V13Z",
    close: "m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z",
    play: "M8 5v14l11-7L8 5Z",
    pause: "M7 5h4v14H7V5Zm6 0h4v14h-4V5Z",
    sound: "M4 9v6h4l5 5V4L8 9H4Zm11-1v8a4.5 4.5 0 0 0 0-8Z",
    muted: "M4 9v6h4l5 5V4L8 9H4Zm11.4-.4L14 10l2 2-2 2 1.4 1.4 2-2 2 2 1.4-1.4-2-2 2-2-1.4-1.4-2 2-2-2Z",
  };

  // Parent lookup that walks out of shadow roots.
  const parentOf = (node) =>
    node.assignedSlot ?? node.parentElement ?? node.getRootNode().host ?? null;

  const contains = (ancestor, node) => {
    for (let n = node; n; n = parentOf(n)) if (n === ancestor) return true;
    return false;
  };

  const shadowOf = (node) => {
    if (!(node instanceof HTMLElement)) return null;
    return chrome.dom?.openOrClosedShadowRoot(node) ?? node.shadowRoot;
  };

  // ---------------------------------------------- promoting to the top layer

  const promotedSheet = sheet(`
    [${MARK}]:popover-open {
      all: revert !important;
      display: block !important;
      position: fixed !important;
      inset: 0 !important;
      box-sizing: border-box !important;
      width: 100% !important;
      height: 100% !important;
      min-width: 0 !important;
      min-height: 0 !important;
      max-width: none !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      overflow: hidden !important;
      background: transparent !important;
      object-fit: contain !important;
      object-position: center !important;
      visibility: visible !important;
    }
    [${MARK}]:popover-open::backdrop {
      background: rgb(0 0 0 / .92) !important;
    }
    video[${MARK}]::-webkit-media-controls { display: none !important; }
    html[${LOCK}] { overflow: hidden !important; scrollbar-gutter: auto !important; }
  `);

  const adopt = (root) => {
    if (!root.adoptedStyleSheets.includes(promotedSheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, promotedSheet];
    }
  };

  // Fills the window with `node`. Returns a function that puts everything back.
  function promote(node) {
    const previousPopover = node.getAttribute("popover");

    // Taking the element out of the flow can collapse its container, so remember
    // where everything was scrolled to.
    const scrolled = [[document.scrollingElement, scrollX, scrollY]];
    for (let n = parentOf(node); n; n = parentOf(n)) {
      if (n.scrollTop || n.scrollLeft) scrolled.push([n, n.scrollLeft, n.scrollTop]);
    }

    const restore = () => {
      if (node.matches(":popover-open")) node.hidePopover();
      node.removeAttribute(MARK);
      if (previousPopover === null) node.removeAttribute("popover");
      else node.setAttribute("popover", previousPopover);
      document.documentElement.removeAttribute(LOCK);
      for (const [n, left, top] of scrolled) n?.scrollTo({ left, top, behavior: "instant" });
    };

    adopt(document);
    adopt(node.getRootNode());
    try {
      node.setAttribute("popover", "manual");
      node.setAttribute(MARK, "");
      document.documentElement.setAttribute(LOCK, "");
      node.showPopover();
    } catch (error) {
      restore();
      throw error;
    }
    return restore;
  }

  // ------------------------------------------------------- the hover button

  let button = null; // { host, inner }
  let buttonVideo = null; // video the button is currently shown for
  let idleTimer = 0;
  let removeTimer = 0;
  let pointer = null; // last known { x, y }
  let frameRequested = false;

  function createButton() {
    const host = el("div", { popover: "manual" });
    const root = host.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = [sheet(`
      :host {
        all: initial !important;
        position: fixed !important;
        inset: auto !important;
        left: var(--x) !important;
        top: var(--y) !important;
        width: ${BUTTON_SIZE}px !important;
        height: ${BUTTON_SIZE}px !important;
        cursor: pointer !important;
      }
      :host(:not(:popover-open)) { display: none !important; }
      div {
        box-sizing: border-box;
        width: 100%; height: 100%; padding: 8px;
        border-radius: 10px;
        background: rgb(20 20 22 / .78);
        box-shadow: 0 0 0 1px rgb(255 255 255 / .18), 0 2px 10px rgb(0 0 0 / .4);
        opacity: 0;
        transition: opacity .15s, background .15s;
      }
      div.visible { opacity: 1; }
      :host(:hover) div { background: rgb(60 60 66 / .95); }
      :host(:active) div { background: rgb(90 90 98 / .95); }
      svg { display: block; width: 100%; height: 100%; fill: #fff; }
    `)];
    const inner = el("div", { title: "Pop out video" }, icon(ICONS.popout));
    root.append(inner);
    return { host, inner };
  }

  // Finds the video under a point. Players usually stack their own controls on top of
  // the <video>, so this looks through everything at that point, not just the top element.
  function videoAt(x, y) {
    const hits = [];
    const roots = [document];
    for (const root of roots) {
      for (const node of root.elementsFromPoint(x, y)) {
        if (node === button?.host || hits.includes(node)) continue;
        hits.push(node);
        const shadow = shadowOf(node);
        if (shadow && !roots.includes(shadow)) roots.push(shadow);
      }
    }

    const usable = (video) => {
      const r = video.getBoundingClientRect();
      return (
        r.width >= MIN_WIDTH && r.height >= MIN_HEIGHT &&
        x >= r.left && x < r.right && y >= r.top && y < r.bottom &&
        (video.currentSrc || video.srcObject) &&
        video.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      );
    };

    let video = hits.find((n) => n instanceof HTMLVideoElement && usable(n));
    // Hit testing skips pointer-events:none videos; find those by position.
    video ??= roots
      .flatMap((root) => [...root.querySelectorAll("video")])
      .findLast((v) => getComputedStyle(v).pointerEvents === "none" && usable(v));
    if (!video) return null;

    // Is something unrelated (a dialog, a fixed header) covering the video here? Fixed
    // layers that stay within the video's bounds are the player's own controls.
    const v = video.getBoundingClientRect();
    const withinVideo = (node) => {
      const r = node.getBoundingClientRect();
      return r.left >= v.left - 4 && r.right <= v.right + 4 && r.top >= v.top - 4 && r.bottom <= v.bottom + 4;
    };
    for (let n = hits[0]; n && !contains(n, video); n = parentOf(n)) {
      if (n.matches(":modal, :popover-open")) return null;
      if (getComputedStyle(n).position === "fixed" && !withinVideo(n)) return null;
    }
    return video;
  }

  function showButton(video) {
    button ??= createButton();
    const { host, inner } = button;

    const r = video.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, document.documentElement.clientWidth);
    const top = Math.max(r.top, 0);
    host.style.setProperty("--x", `${(left + right - BUTTON_SIZE) / 2}px`);
    host.style.setProperty("--y", `${top + BUTTON_INSET}px`);

    if (buttonVideo !== video || !host.matches(":popover-open")) {
      buttonVideo = video;
      clearTimeout(removeTimer);
      // Outside an open modal dialog everything is inert, so live inside it.
      let parent = video;
      while (parent && !parent.matches(":modal")) parent = parentOf(parent);
      parent ??= document.documentElement;
      if (host.parentNode !== parent) parent.append(host);
      if (!host.matches(":popover-open")) host.showPopover();
      host.offsetWidth; // commit opacity:0 first so the fade-in runs
    }
    inner.classList.add("visible");
  }

  function hideButton(immediately = false) {
    clearTimeout(idleTimer);
    if (!buttonVideo) return;
    buttonVideo = null;
    button.inner.classList.remove("visible");
    clearTimeout(removeTimer);
    if (immediately) button.host.remove();
    else removeTimer = setTimeout(() => button.host.remove(), 160);
  }

  function updateButton() {
    frameRequested = false;
    if (!pointer || overlay || frame || document.fullscreenElement) return hideButton(true);
    const video = videoAt(pointer.x, pointer.y);
    if (video) showButton(video);
    else hideButton();
  }

  function scheduleUpdate() {
    if (frameRequested) return;
    frameRequested = true;
    requestAnimationFrame(updateButton);
  }

  function onPointer(event) {
    if (overlay || frame) return;
    pointer = { x: event.clientX, y: event.clientY };
    scheduleUpdate();
    clearTimeout(idleTimer);
    if (event.target !== button?.host) idleTimer = setTimeout(hideButton, IDLE_MS);
  }
  addEventListener("pointermove", onPointer, { capture: true, passive: true });
  addEventListener("pointerdown", onPointer, { capture: true, passive: true });
  addEventListener("scroll", () => buttonVideo && scheduleUpdate(), { capture: true, passive: true });
  addEventListener("resize", () => buttonVideo && scheduleUpdate());
  addEventListener("fullscreenchange", () => hideButton(true), true);

  // The page never sees clicks on the button (players toggle play, cards navigate...).
  for (const type of [
    "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend",
    "click", "dblclick", "auxclick", "contextmenu",
  ]) {
    addEventListener(type, (event) => {
      if (!button || event.target !== button.host) return;
      event.stopImmediatePropagation();
      if (type === "mousedown") event.preventDefault(); // keep the page's focus
      if (type === "click" && event.isTrusted && buttonVideo) openOverlay(buttonVideo);
    }, { capture: true, passive: false });
  }

  // Moving onto the button looks to the page like leaving the video, which would e.g.
  // tear down a hover preview before it can be clicked. Hold those events back, and
  // deliver them once the pointer really has gone elsewhere.
  let heldLeaves = [];
  function releaseLeaves(destination) {
    const events = heldLeaves;
    heldLeaves = [];
    for (const { target, event } of events) {
      if (event.type.endsWith("leave") && destination && contains(target, destination)) continue;
      if (target === destination || !target.isConnected) continue;
      target.dispatchEvent(new event.constructor(event.type, {
        bubbles: event.bubbles,
        composed: event.composed,
        clientX: event.clientX,
        clientY: event.clientY,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        relatedTarget: destination,
        view: window,
      }));
    }
  }
  for (const type of ["pointerout", "pointerleave", "mouseout", "mouseleave"]) {
    addEventListener(type, (event) => {
      if (!event.isTrusted) return;
      const host = button?.host;
      if (host && event.relatedTarget === host && event.target !== host) {
        event.stopImmediatePropagation();
        heldLeaves.push({ target: event.target, event });
      } else if (host && event.target === host && type === "mouseout" && !overlay) {
        releaseLeaves(event.relatedTarget);
      }
      // Pointer left the window or this iframe.
      if (type === "pointerout" && !event.relatedTarget && event.pointerType === "mouse") {
        pointer = null;
        hideButton();
      }
    }, true);
  }

  // ------------------------------------------------------------ the overlay

  let overlay = null; // { video, close, onKey }

  const overlaySheet = sheet(`
    :host { all: initial !important; display: contents !important; }
    dialog {
      position: fixed; inset: 0; box-sizing: border-box;
      width: 100%; height: 100%; max-width: none; max-height: none;
      margin: 0; padding: 0; border: 0; outline: 0; overflow: hidden;
      background: transparent; color: #fff; color-scheme: dark;
      font: 500 13px/1 system-ui, sans-serif;
      user-select: none; -webkit-user-select: none;
    }
    dialog::backdrop { background: transparent; }
    dialog.idle { cursor: none; }
    .close, .bar { transition: opacity .2s; }
    .idle .close, .idle .bar { opacity: 0; }
    button {
      all: unset; box-sizing: border-box; flex: none;
      width: 40px; height: 40px; padding: 9px; border-radius: 10px; cursor: pointer;
    }
    button:hover { background: rgb(255 255 255 / .18); }
    button:focus-visible, input:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
    svg { display: block; width: 100%; height: 100%; fill: currentColor; }
    .close {
      position: absolute; top: 14px; right: 14px;
      background: rgb(20 20 22 / .78);
      box-shadow: 0 0 0 1px rgb(255 255 255 / .18);
    }
    .close:hover { background: rgb(60 60 66 / .95); }
    .bar {
      position: absolute; inset: auto 0 0; box-sizing: border-box;
      display: flex; align-items: center; gap: 10px;
      padding: 28px 16px 12px;
      background: linear-gradient(transparent, rgb(0 0 0 / .75));
    }
    .time { font-variant-numeric: tabular-nums; white-space: nowrap; }
    input {
      appearance: none; margin: 0; height: 20px; background: none; cursor: pointer;
      border-radius: 4px;
    }
    .seek { flex: 1; min-width: 40px; }
    .spacer { flex: 1; }
    .volume { width: 80px; }
    input::-webkit-slider-runnable-track {
      height: 4px; border-radius: 2px;
      background: linear-gradient(to right, #fff var(--fill, 0%), rgb(255 255 255 / .3) 0);
    }
    input::-webkit-slider-thumb {
      appearance: none; width: 14px; height: 14px; margin-top: -5px;
      border-radius: 50%; background: #fff;
    }
    [hidden] { display: none !important; }
  `);

  const formatTime = (seconds) => {
    const s = Math.max(0, Math.floor(seconds || 0));
    const pad = (n) => String(n).padStart(2, "0");
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  };

  function openOverlay(video) {
    hideButton(true);
    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});

    let restore;
    try {
      restore = promote(video);
    } catch {
      return; // the video was removed from the page in the meantime
    }

    // ---- build the controls
    const playButton = el("button", { type: "button" });
    const muteButton = el("button", { type: "button" });
    const closeButton = el("button", { type: "button", className: "close", title: "Close (Esc)", "aria-label": "Close" }, icon(ICONS.close));
    const seek = el("input", { type: "range", className: "seek", min: 0, step: "any", "aria-label": "Seek" });
    const volume = el("input", { type: "range", className: "volume", min: 0, max: 1, step: "any", "aria-label": "Volume" });
    const time = el("span", { className: "time" });
    const spacer = el("span", { className: "spacer" });
    const bar = el("div", { className: "bar" }, playButton, time, seek, spacer, muteButton, volume);
    const dialog = el("dialog", { tabIndex: -1, "aria-label": "Popped out video" }, bar, closeButton);

    const host = el("div");
    const root = host.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = [overlaySheet];
    root.append(dialog);
    document.documentElement.append(host);
    dialog.showModal();
    dialog.focus(); // rather than the first button

    // ---- keep the controls in sync with the video
    const setButton = (node, name, label) => {
      if (node.dataset.icon === name) return;
      node.dataset.icon = name;
      node.title = label;
      node.setAttribute("aria-label", label);
      node.replaceChildren(icon(ICONS[name]));
    };
    const setRange = (node, value, max) => {
      node.max = max;
      node.value = value;
      node.style.setProperty("--fill", `${max ? (value / max) * 100 : 0}%`);
    };

    let idle = 0;
    const wake = () => {
      dialog.classList.remove("idle");
      clearTimeout(idle);
      idle = setTimeout(() => dialog.classList.toggle("idle", !video.paused), IDLE_MS);
    };
    const sync = () => {
      const { currentTime, duration, paused, muted } = video;
      const seekable = Number.isFinite(duration) && duration > 0;
      const silent = muted || video.volume === 0;
      setButton(playButton, paused ? "play" : "pause", paused ? "Play (Space)" : "Pause (Space)");
      setButton(muteButton, silent ? "muted" : "sound", silent ? "Unmute (M)" : "Mute (M)");
      setRange(volume, silent ? 0 : video.volume, 1);
      seek.hidden = !seekable;
      spacer.hidden = seekable;
      if (seekable) setRange(seek, currentTime, duration);
      time.textContent = seekable
        ? `${formatTime(currentTime)} / ${formatTime(duration)}`
        : duration === Infinity ? "Live" : "";
    };

    const play = () => video.play().catch(() => {});
    const togglePlay = () => (video.paused ? play() : video.pause());
    const toggleMute = () => {
      const silent = video.muted || video.volume === 0;
      video.muted = !silent;
      if (silent && video.volume === 0) video.volume = 0.5;
    };
    const setVolume = (value) => {
      video.volume = Math.min(1, Math.max(0, value));
      video.muted = video.volume === 0;
    };
    const seekBy = (seconds) => {
      if (!Number.isFinite(video.duration)) return;
      video.currentTime = Math.min(video.duration, Math.max(0, video.currentTime + seconds));
    };

    // ---- events
    const listeners = new AbortController();
    const { signal } = listeners;
    const on = (target, types, handler) => {
      for (const type of types.split(" ")) target.addEventListener(type, handler, { signal });
    };

    on(video, "play pause ended timeupdate seeking durationchange volumechange emptied", sync);
    on(video, "play pause", wake);
    on(dialog, "pointermove pointerdown", wake);
    on(playButton, "click", togglePlay);
    on(muteButton, "click", toggleMute);
    on(closeButton, "click", () => close());
    on(seek, "input", () => { video.currentTime = seek.valueAsNumber; sync(); });
    on(volume, "input", () => setVolume(volume.valueAsNumber));
    // Clicking a control shouldn't focus it, or Space would re-press it later.
    on(dialog, "mousedown", (e) => e.target.closest("button") && e.preventDefault());
    on(dialog, "cancel", (e) => { e.preventDefault(); close(); });
    on(dialog, "click", (e) => {
      if (e.target !== dialog) return;
      // On the picture: play/pause. On the empty space around it: close.
      const scale = Math.min(innerWidth / video.videoWidth, innerHeight / video.videoHeight);
      const onPicture =
        !video.videoWidth ||
        (Math.abs(e.clientX - innerWidth / 2) <= (video.videoWidth * scale) / 2 &&
          Math.abs(e.clientY - innerHeight / 2) <= (video.videoHeight * scale) / 2);
      if (onPicture) togglePlay();
      else close();
    });
    // Keep "clicked outside my popup" style page handlers from reacting to the overlay.
    on(host, "pointerdown pointerup mousedown mouseup touchstart touchend click dblclick contextmenu focusin focusout wheel",
      (e) => e.stopPropagation());

    const onKey = (event) => {
      event.stopImmediatePropagation(); // no page shortcuts while the overlay is open
      if (event.type !== "keydown" || event.ctrlKey || event.metaKey || event.altKey) return;
      wake();
      const focusedButton = root.activeElement?.localName === "button";
      const actions = {
        Escape: close,
        " ": focusedButton ? null : togglePlay,
        k: togglePlay,
        m: toggleMute,
        ArrowLeft: () => seekBy(-5),
        ArrowRight: () => seekBy(5),
        ArrowUp: () => setVolume((video.muted ? 0 : video.volume) + 0.05),
        ArrowDown: () => setVolume((video.muted ? 0 : video.volume) - 0.05),
      };
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action) return;
      event.preventDefault();
      if (!event.repeat || event.key.startsWith("Arrow")) action();
    };

    // The page may throw the video away (navigation, "next" buttons, virtual lists).
    const watchdog = setInterval(() => {
      if (!video.isConnected || !video.matches(":popover-open")) close();
    }, 300);

    function close() {
      if (overlay?.video !== video) return;
      overlay = null;
      clearInterval(watchdog);
      clearTimeout(idle);
      listeners.abort();
      video.pause();
      dialog.close();
      host.remove();
      restore();
      collapseInParent();
      releaseLeaves(pointer && document.elementFromPoint(pointer.x, pointer.y));
    }

    overlay = { video, close, onKey };
    expandInParent();
    sync();
    wake();
    play();
  }

  for (const type of ["keydown", "keypress", "keyup"]) {
    addEventListener(type, (event) => {
      if (overlay) {
        overlay.onKey(event);
      } else if (frame && type === "keydown" && event.key === "Escape") {
        event.stopImmediatePropagation();
        event.preventDefault();
        closeFrame();
      }
    }, true);
  }

  // ------------------------------------------ videos inside iframes
  // The overlay can only fill its own frame, so ask each parent frame to fill the
  // window with the iframe. See background.js for what the token is for.

  let frame = null; // { element, restore, onLoad } - the iframe this page has enlarged
  let requester = null; // window whose "expand" request is still being checked

  async function expandInParent() {
    if (window === top) return;
    const token = [...crypto.getRandomValues(new Uint8Array(16))].join("-");
    try {
      await chrome.runtime.sendMessage({ type: "grant", token });
    } catch {
      return; // extension was reloaded; the overlay still works within the iframe
    }
    if (overlay || frame) parent.postMessage({ videoPopout: "expand", token }, "*");
  }

  function collapseInParent() {
    if (window !== top) parent.postMessage({ videoPopout: "collapse" }, "*");
  }

  function findIframe(win, root = document) {
    for (const node of root.querySelectorAll("*")) {
      if (node.localName === "iframe" && node.contentWindow === win) return node;
      const shadow = shadowOf(node);
      const found = shadow && findIframe(win, shadow);
      if (found) return found;
    }
    return null;
  }

  async function expandFrame(win, token) {
    requester = win;
    const granted = await chrome.runtime.sendMessage({ type: "redeem", token }).catch(() => false);
    if (requester !== win) return; // closed again before we got here
    requester = null;
    const element = granted && !overlay && !frame && findIframe(win);
    if (!element) return;
    hideButton(true);
    const restore = promote(element);
    // If the iframe navigates, the overlay inside it is gone.
    const onLoad = () => collapseFrame();
    element.addEventListener("load", onLoad);
    frame = { element, restore, onLoad };
    expandInParent();
  }

  function collapseFrame() {
    if (!frame) return;
    const { element, restore, onLoad } = frame;
    frame = null;
    element.removeEventListener("load", onLoad);
    restore();
    collapseInParent();
  }

  function closeFrame() {
    frame?.element.contentWindow?.postMessage({ videoPopout: "close" }, "*");
    collapseFrame();
  }

  addEventListener("message", (event) => {
    const type = event.data?.videoPopout;
    if (!type) return;
    event.stopImmediatePropagation();
    if (type === "expand" && typeof event.data.token === "string") {
      expandFrame(event.source, event.data.token);
    } else if (type === "collapse") {
      if (event.source === requester) requester = null;
      if (event.source === frame?.element.contentWindow) collapseFrame();
    } else if (type === "close" && window !== top && event.source === parent) {
      if (overlay) overlay.close();
      else closeFrame();
    }
  }, true);
})();
