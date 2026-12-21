import { z } from "zod";
import type {
  ComposerDraftReplacement,
  ComposerDraftSnapshot,
  ComposerSelection,
  ComposerSubmissionEvent,
  PluginComposerApi,
} from "@get-bb/plugin-sdk";
import {
  appendComposerDraft,
  appendQuoteAndAttachmentsToDraft,
  createComposerHandleBinding,
  createComposerDraftActions,
  OFF_SCREEN_EDITOR_STATE,
  type ComposerHandleBinding,
  type ComposerHandleController,
  type ComposerHandleTarget,
} from "@get-bb/plugin-sdk/internal/composer-handle";
import {
  permissionModeSchema,
  reasoningLevelSchema,
  serviceTierSchema,
} from "@bb/domain";
import { createThreadEnvironmentArgsSchema } from "@bb/server-contract";
import {
  composerMentionFromPromptTextMention,
  promptTextMentionFromComposerMention,
  type PromptDraftState,
} from "@bb/client-core";
import type { PluginComposerHost } from "@/components/plugin/plugin-composer-host";
import { subscribeComposerSubmitted } from "./composer-submissions";
import { mentionText } from "./initial-prompt-seed";
import {
  getComposerEditorBridge,
  subscribeComposerEditorBridge,
} from "./composer-editor-registry";

export type ComposerSource = Pick<
  PluginComposerHost,
  | "scope"
  | "textEffectKey"
  | "instanceKey"
  | "getCurrent"
  | "setDraft"
  | "isAvailable"
  | "focus"
  | "setSelection"
  | "getSelection"
  | "subscribeSelection"
>;

type ComposerLifecycle = Pick<
  ComposerHandleController,
  "setTextEffect" | "setInputLock" | "setSubmissionData" | "onSubmitted"
>;

const composerSelectionSchema = z.object({
  projectId: z.string().min(1).optional(),
  environment: createThreadEnvironmentArgsSchema.optional(),
  providerId: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  reasoningLevel: reasoningLevelSchema.optional(),
  serviceTier: serviceTierSchema.optional(),
  permissionMode: permissionModeSchema.optional(),
});

const COMPOSER_SELECTION_FIELD_LABELS: Record<keyof ComposerSelection, string> =
  {
    projectId: "project",
    environment: "environment",
    providerId: "provider",
    model: "model",
    reasoningLevel: "reasoning level",
    serviceTier: "service tier",
    permissionMode: "permission mode",
  };

export function parseComposerSelection(selection: unknown): ComposerSelection {
  const parsed = composerSelectionSchema.safeParse(selection);
  if (parsed.success) {
    return Object.fromEntries(
      Object.entries(parsed.data).filter(([, value]) => value !== undefined),
    ) as ComposerSelection;
  }
  const field = parsed.error.issues[0]?.path[0];
  const label =
    typeof field === "string" && field in COMPOSER_SELECTION_FIELD_LABELS
      ? COMPOSER_SELECTION_FIELD_LABELS[field as keyof ComposerSelection]
      : null;
  throw new Error(
    label === null
      ? "The selection is not valid."
      : `The selection's ${label} is not valid.`,
  );
}

const composerDrafts = new WeakMap<PromptDraftState, ComposerDraftSnapshot>();

export function composerDraftFromPromptDraft(
  draft: PromptDraftState,
): ComposerDraftSnapshot {
  const cached = composerDrafts.get(draft);
  if (cached !== undefined) return cached;
  const next: ComposerDraftSnapshot = {
    attachments: draft.attachments,
    text: draft.text,
    mentions: draft.mentions.map(composerMentionFromPromptTextMention),
  };
  composerDrafts.set(draft, next);
  return next;
}

type ComposerDraftSource = Pick<
  ComposerSource,
  "getCurrent" | "setDraft" | "focus" | "isAvailable"
>;

export function createCoreComposerActions(source: ComposerDraftSource) {
  const target = composerDraftTarget(source);
  const actions = createComposerDraftActions(() => target);
  return {
    get draft() {
      return actions.draft;
    },
    replace: actions.replace,
    focus: actions.focus,
    restoreDraft: (draft: PromptDraftState) =>
      actions.replace(composerDraftFromPromptDraft(draft)),
  };
}

function composerDraftTarget(source: ComposerDraftSource) {
  return {
    getDraft: () => composerDraftFromPromptDraft(source.getCurrent()),
    setDraft: (next: ComposerDraftReplacement) => {
      const current = source.getCurrent();
      source.setDraft({
        ...current,
        text: next.text,
        mentions: next.mentions.map(promptTextMentionFromComposerMention),
        attachments:
          next.attachments === undefined ||
          next.attachments === current.attachments
            ? current.attachments
            : [...next.attachments],
      });
    },
    isAvailable: source.isAvailable ?? (() => true),
    focus: source.focus,
  };
}

function composerHandleTarget(source: ComposerSource): ComposerHandleTarget {
  const draftTarget = composerDraftTarget(source);
  const hostSetSelection = source.setSelection;
  const key = source.textEffectKey;
  const instanceId = source.instanceKey ?? key;
  return {
    ...draftTarget,
    key,
    instanceId,
    scope: source.scope,
    openPopup: (pluginId, id) =>
      getComposerEditorBridge(instanceId)?.openPopup(pluginId, id) ?? false,
    closePopup: (pluginId) =>
      getComposerEditorBridge(instanceId)?.closePopup(pluginId) ?? false,
    getAttachmentCount: () => source.getCurrent().attachments.length,
    getSelection: () => source.getSelection?.() ?? null,
    addQuote: (text) => {
      const current = source.getCurrent();
      const next = appendQuoteAndAttachmentsToDraft(current, text, []);
      if (next !== current) source.setDraft(next);
    },
    getEditorState: () =>
      getComposerEditorBridge(instanceId)?.state ?? OFF_SCREEN_EDITOR_STATE,
    editorSubmit: (submission) =>
      getComposerEditorBridge(instanceId)?.submit(submission) ?? null,
    subscribeEditorState: (listener) =>
      subscribeComposerEditorBridge(instanceId, listener),
    insertAtCursor: (value, block) => {
      const bridge = getComposerEditorBridge(instanceId);
      if (bridge === null) return false;
      const inserted = bridge.insertAtCursor(value, block);
      if (!inserted)
        draftTarget.setDraft(
          appendComposerDraft(draftTarget.getDraft(), value, block),
        );
      return true;
    },
    ...(hostSetSelection !== undefined
      ? {
          setSelection: (selection: ComposerSelection) =>
            hostSetSelection(parseComposerSelection(selection)),
        }
      : {}),
  };
}

export function composerHandleController(
  pluginId: string,
  source: ComposerSource,
  lifecycle: ComposerLifecycle,
): ComposerHandleController {
  return {
    pluginId,
    target: composerHandleTarget(source),
    mentionText,
    ...lifecycle,
  };
}

export function detachedComposerController(
  pluginId: string,
  host: PluginComposerHost,
  caller: string,
): ComposerHandleController {
  const scope = host.scope;
  const warnNoLifecycle = (method: string) => {
    console.warn(
      `[plugin:${pluginId}] ${caller} composer.${method} has no effect; call it from a composer slot's useComposer().`,
    );
  };
  return composerHandleController(pluginId, host, {
    setTextEffect: () => warnNoLifecycle("setTextEffect"),
    setInputLock: () => warnNoLifecycle("setInputLock"),
    setSubmissionData: () => warnNoLifecycle("setSubmissionData"),
    onSubmitted: (listener: (event: ComposerSubmissionEvent) => void) =>
      subscribeComposerSubmitted(scope, listener),
  });
}

const listedComposerBindings = new Map<
  string,
  Map<string, ComposerHandleBinding>
>();

export function listedComposerHandles(
  pluginId: string,
  hosts: readonly PluginComposerHost[],
): readonly PluginComposerApi[] {
  const previous = listedComposerBindings.get(pluginId) ?? new Map();
  const next = new Map<string, ComposerHandleBinding>();
  const handles = hosts.map((host) => {
    const controller = detachedComposerController(
      pluginId,
      host,
      "useComposers()",
    );
    const existing = previous.get(host.textEffectKey);
    const binding =
      existing ?? createComposerHandleBinding(host.textEffectKey, controller);
    binding.update(controller);
    next.set(host.textEffectKey, binding);
    return binding.handle;
  });
  if (next.size === 0) listedComposerBindings.delete(pluginId);
  else listedComposerBindings.set(pluginId, next);
  return handles;
}
