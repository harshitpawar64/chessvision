(() => {
  window.__chessvisionCleanupSnip?.();

  const host = document.createElement("chessvision-snip");
  Object.assign(host.style, {
    all: "initial",
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
  });
  const shadow = host.attachShadow({ mode: "closed" });

  const overlay = document.createElement("div");
  Object.assign(overlay.style, {
    all: "initial",
    position: "fixed",
    inset: "0",
    cursor: "crosshair",
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    userSelect: "none",
  });

  const hint = document.createElement("div");
  hint.textContent = "Drag to select chessboard • Esc to cancel";
  Object.assign(hint.style, {
    all: "initial",
    position: "fixed",
    top: "16px",
    left: "50%",
    transform: "translateX(-50%)",
    padding: "8px 16px",
    borderRadius: "999px",
    backgroundColor: "rgba(20, 20, 24, 0.9)",
    color: "#ffffff",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "13px",
    fontWeight: "500",
    lineHeight: "1.2",
    pointerEvents: "none",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.35)",
  });

  const selectionBox = document.createElement("div");
  Object.assign(selectionBox.style, {
    all: "initial",
    position: "fixed",
    display: "none",
    outline: "2px solid #35c555",
    boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
    pointerEvents: "none",
  });

  overlay.append(hint, selectionBox);
  shadow.append(overlay);
  document.documentElement.appendChild(host);

  let startX = 0;
  let startY = 0;
  let isDragging = false;

  const stopPropagation = (e) => e.stopPropagation();
  const stopEvent = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    overlay.addEventListener(type, stopPropagation);
  }
  for (const type of [
    "mousemove",
    "mouseup",
    "click",
    "auxclick",
    "contextmenu",
  ]) {
    overlay.addEventListener(type, stopEvent);
  }

  const getRect = (e) => {
    const endX = Math.max(0, Math.min(window.innerWidth, e.clientX));
    const endY = Math.max(0, Math.min(window.innerHeight, e.clientY));
    return {
      x: Math.min(startX, endX),
      y: Math.min(startY, endY),
      width: Math.abs(endX - startX),
      height: Math.abs(endY - startY),
    };
  };

  const cleanup = () => {
    isDragging = false;
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("mouseup", onMouseUp, true);
    window.removeEventListener("blur", cleanup);
    host.remove();
    delete window.__chessvisionCleanupSnip;
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      stopEvent(e);
      cleanup();
    }
  };

  const onMouseMove = (e) => {
    if (!isDragging) return;
    stopEvent(e);
    const { x, y, width, height } = getRect(e);
    Object.assign(selectionBox.style, {
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
  };

  const onMouseUp = (e) => {
    if (!isDragging) return;
    stopEvent(e);

    const suppressClick = (clickEvent) => stopEvent(clickEvent);
    window.addEventListener("click", suppressClick, {
      capture: true,
      once: true,
    });
    setTimeout(() => {
      window.removeEventListener("click", suppressClick, true);
    }, 0);

    const { x, y, width, height } = getRect(e);
    cleanup();

    if (width < 32 || height < 32) return;

    const crop = {
      x,
      y,
      width,
      height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        chrome.runtime
          .sendMessage({
            type: "CHESSVISION_SNIP_COMPLETE",
            crop,
          })
          .catch(() => {});
      });
    });
  };

  overlay.addEventListener("mousedown", (e) => {
    stopEvent(e);
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    overlay.style.backgroundColor = "transparent";
    Object.assign(selectionBox.style, {
      display: "block",
      left: `${startX}px`,
      top: `${startY}px`,
      width: "0px",
      height: "0px",
    });
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("blur", cleanup);
  });

  window.__chessvisionCleanupSnip = cleanup;
  window.addEventListener("keydown", onKeyDown, true);
})();
