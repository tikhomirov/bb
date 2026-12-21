import { useLayoutEffect, type RefObject } from "react";
import { observeSharedResize } from "@/lib/shared-resize-observer";

const POPUP_ANCHOR_GAP_PX = 8;

export function useComposerPopupOverlayAnchor(
  popupRef: RefObject<HTMLElement | null>,
  composerRef: RefObject<HTMLFormElement | null>,
  enabled: boolean,
): void {
  useLayoutEffect(() => {
    const menu = popupRef.current;
    const form = composerRef.current;
    if (!enabled || menu === null || form === null) return;
    const actionRow = form.querySelector<HTMLElement>(
      "[data-promptbox-action-row]",
    );
    const measure = () => {
      const formRect = form.getBoundingClientRect();
      const rowRect = actionRow?.getBoundingClientRect();
      return rowRect !== undefined && rowRect.height > 0 && formRect.height > 0
        ? Math.max(0, formRect.bottom - rowRect.top)
        : 0;
    };
    const apply = (offset: number) => {
      menu.style.top = "auto";
      menu.style.bottom = `${offset + POPUP_ANCHOR_GAP_PX}px`;
      menu.style.marginBottom = "0px";
    };
    const update = () => apply(measure());
    update();
    const unobserve = observeSharedResize(
      [form, actionRow].filter((target) => target !== null),
      { read: measure, write: apply },
    );
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      unobserve();
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      menu.style.removeProperty("top");
      menu.style.removeProperty("bottom");
      menu.style.removeProperty("margin-bottom");
    };
  }, [composerRef, enabled, popupRef]);
}
