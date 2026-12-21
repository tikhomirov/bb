import { useEffect, type ReactNode, type RefObject } from "react";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { ResponsiveDrawerShell } from "@/components/ui/responsive-overlay";
import { cn } from "@/lib/utils";
import { useComposerPopupMaxHeight } from "./useComposerPopupMaxHeight";
import { useComposerPopupOverlayAnchor } from "./useComposerPopupOverlayAnchor";

interface ComposerPopupHostProps {
  open: boolean;
  placement: "top" | "bottom";
  label: string;
  interactive: boolean;
  popupKey: string | null;
  popupRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLFormElement | null>;
  onClose(restoreFocus: boolean): void;
  children: ReactNode;
}

export function ComposerPopupHost(props: ComposerPopupHostProps) {
  const { open, label, interactive, popupRef, composerRef, onClose } = props;
  const compact = useIsCompactViewport();
  const drawer = interactive && compact;

  useEffect(() => {
    if (!open || drawer) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (popupRef.current?.contains(event.target)) return;
      if (composerRef.current?.contains(event.target)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () =>
      document.removeEventListener("pointerdown", dismissOutside, true);
  }, [composerRef, drawer, onClose, open, popupRef]);

  const content = <ComposerPopupContent {...props} drawer={drawer} />;

  if (drawer) {
    return (
      <ResponsiveDrawerShell
        open={open}
        srLabel={label}
        onOpenChange={(next) => {
          if (!next) onClose(false);
        }}
        onAfterCloseAutoFocus={() => onClose(true)}
        contentClassName="p-0"
      >
        {content}
      </ResponsiveDrawerShell>
    );
  }
  return open ? content : null;
}

function ComposerPopupContent({
  open,
  drawer,
  placement,
  label,
  interactive,
  popupKey,
  popupRef,
  composerRef,
  children,
}: ComposerPopupHostProps & { drawer: boolean }) {
  const overlay = interactive && !drawer;
  useEffect(() => {
    if (!open || !interactive) return;
    const frame = window.requestAnimationFrame(() => {
      const firstInput = popupRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex="0"]',
      );
      firstInput?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [interactive, open, popupKey, popupRef]);
  useComposerPopupOverlayAnchor(popupRef, composerRef, open && overlay);
  useComposerPopupMaxHeight(
    popupRef,
    overlay ? "top" : placement,
    open && interactive && !drawer,
    popupKey,
  );
  return (
    <div
      ref={popupRef}
      data-promptbox-typeahead-menu=""
      role={interactive && !drawer ? "dialog" : undefined}
      aria-label={interactive ? label : undefined}
      className={
        drawer
          ? "min-h-0 flex-1 overflow-y-auto overscroll-contain"
          : cn(
              "absolute -left-px -right-px z-20",
              overlay
                ? "overflow-y-auto overscroll-contain"
                : placement === "top"
                  ? "bottom-full mb-2"
                  : "top-full mt-2",
            )
      }
    >
      {children}
    </div>
  );
}
