import { useLayoutEffect, type RefObject } from "react";
import { observeSharedResize } from "@/lib/shared-resize-observer";

const APP_CONTENT_SHELL_SELECTOR = "[data-app-content-shell]";
const POPUP_EDGE_GAP_PX = 8;

function clipsOverflow(element: Element): boolean {
  const style = getComputedStyle(element);
  return style.overflowX !== "visible" || style.overflowY !== "visible";
}

function cssLengthToPx(value: string): number {
  const match = /^\s*(-?(?:\d+|\d*\.\d+))\s*(px|rem|em)?\s*$/u.exec(value);
  if (match === null) return 0;
  const amount = Number.parseFloat(match[1] ?? "0");
  const unit = match[2] ?? "px";
  if (unit === "px") return amount;
  const rootFontSize =
    Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize || "16",
    ) || 16;
  return amount * rootFontSize;
}

function findClippingBoundary({
  anchor,
  shell,
  menuBottom,
  menuTop,
  placement,
}: {
  anchor: Element;
  shell: Element | null;
  menuBottom: number;
  menuTop: number;
  placement: "top" | "bottom";
}): number | null {
  let element: Element | null = anchor;
  while (element !== null && element !== shell) {
    if (clipsOverflow(element)) {
      const rect = element.getBoundingClientRect();
      if (placement === "top") {
        if (rect.top < menuBottom)
          return menuBottom - rect.top - POPUP_EDGE_GAP_PX;
      } else if (rect.bottom > menuTop) {
        return rect.bottom - menuTop - POPUP_EDGE_GAP_PX;
      }
    }
    element = element.parentElement;
  }
  return null;
}

function measureMaxHeight(
  menu: HTMLElement,
  placement: "top" | "bottom",
): number | null {
  const anchor = menu.offsetParent ?? menu.parentElement;
  if (anchor === null) return null;
  const shell = menu.closest(APP_CONTENT_SHELL_SELECTOR);
  const menuRect = menu.getBoundingClientRect();
  const menuBottom = menuRect.bottom;
  const menuTop = menuRect.top;
  const limits: number[] = [];

  const clippingLimit = findClippingBoundary({
    anchor,
    shell,
    menuBottom,
    menuTop,
    placement,
  });
  if (clippingLimit !== null) limits.push(clippingLimit);

  if (shell !== null) {
    const shellStyle = getComputedStyle(shell);
    const shellRect = shell.getBoundingClientRect();
    if (placement === "top") {
      const shellContentTop =
        shellRect.top + (Number.parseFloat(shellStyle.paddingTop) || 0);
      const chromeRowHeight = cssLengthToPx(
        shellStyle.getPropertyValue("--bb-app-chrome-row-height") ||
          getComputedStyle(document.documentElement).getPropertyValue(
            "--bb-app-chrome-row-height",
          ),
      );
      limits.push(
        menuBottom - shellContentTop - chromeRowHeight - POPUP_EDGE_GAP_PX,
      );
    } else {
      const shellContentBottom =
        shellRect.bottom - (Number.parseFloat(shellStyle.paddingBottom) || 0);
      limits.push(shellContentBottom - menuTop - POPUP_EDGE_GAP_PX);
    }
  }

  const viewport = window.visualViewport;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportBottom = viewport
    ? viewport.offsetTop + viewport.height
    : Math.min(
        window.innerHeight || Number.POSITIVE_INFINITY,
        document.documentElement.clientHeight || Number.POSITIVE_INFINITY,
      );
  if (Number.isFinite(viewportBottom)) {
    limits.push(
      placement === "top"
        ? menuBottom - viewportTop - POPUP_EDGE_GAP_PX
        : viewportBottom - menuTop - POPUP_EDGE_GAP_PX,
    );
  }

  if (limits.length === 0) return null;
  return Math.max(0, Math.min(...limits));
}

export function useComposerPopupMaxHeight(
  popupRef: RefObject<HTMLElement | null>,
  placement: "top" | "bottom",
  enabled: boolean,
  resetKey: string | null,
): void {
  useLayoutEffect(() => {
    const menu = popupRef.current;
    if (!enabled || menu === null) return;
    const applyMaxHeight = (maxHeight: number | null) => {
      if (maxHeight === null) menu.style.removeProperty("max-height");
      else menu.style.maxHeight = `${maxHeight}px`;
    };
    const update = () => applyMaxHeight(measureMaxHeight(menu, placement));
    update();
    const container = menu.parentElement;
    const shell = menu.closest(APP_CONTENT_SHELL_SELECTOR);
    const unobserve = observeSharedResize(
      [container, shell].filter((target) => target !== null),
      { read: () => measureMaxHeight(menu, placement), write: applyMaxHeight },
    );
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      unobserve();
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      menu.style.removeProperty("max-height");
    };
  }, [enabled, placement, popupRef, resetKey]);
}
