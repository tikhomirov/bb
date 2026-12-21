import type { ComposerSubmissionEvent } from "@get-bb/plugin-sdk";
import {
  composerScopeIdentity,
  type ComposerScopeIdentityInput,
} from "@/components/plugin/plugin-composer-host";

type ComposerSubmissionListener = (event: ComposerSubmissionEvent) => void;

const listenersByScope = new Map<string, Set<ComposerSubmissionListener>>();

export function subscribeComposerSubmitted(
  scope: ComposerScopeIdentityInput,
  listener: ComposerSubmissionListener,
): () => void {
  const key = composerScopeIdentity(scope);
  let listeners = listenersByScope.get(key);
  if (listeners === undefined) {
    listeners = new Set();
    listenersByScope.set(key, listeners);
  }
  const entry: ComposerSubmissionListener = (event) => {
    try {
      listener(event);
    } catch (error) {
      console.error("Composer submission listener failed", error);
    }
  };
  listeners.add(entry);
  return () => {
    const current = listenersByScope.get(key);
    if (current === undefined) return;
    current.delete(entry);
    if (current.size === 0) listenersByScope.delete(key);
  };
}

export function notifyComposerSubmitted(
  scope: ComposerScopeIdentityInput,
  event: ComposerSubmissionEvent = {},
): void {
  const listeners = listenersByScope.get(composerScopeIdentity(scope));
  if (listeners === undefined) return;
  for (const listener of [...listeners]) listener(event);
}
