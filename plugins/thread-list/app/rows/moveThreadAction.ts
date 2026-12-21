import type { ThreadActionRegistration } from "@get-bb/plugin-sdk/next/app";
import { useMemo } from "react";
import { useAtomValue } from "jotai";
import { toast } from "sonner";
import {
  experimental_THREAD_ACTION_GROUPS,
  experimental_useSidebarThreads,
  type PluginBrowserBbSdk,
  useSdk,
  type PluginThreadActionTarget,
} from "@get-bb/plugin-sdk/app";
import {
  buildSidebarEntitySectionId,
  normalizeSidebarSectionOrder,
} from "../model/sidebar-section-order.js";
import {
  sidebarManualSectionOrderAtom,
  sidebarOrganizationModeAtom,
} from "../preferences/atoms.js";
import { usePreferencesSync } from "../preferences/PreferencesSync.js";

export interface ThreadSectionMoveDestination {
  label: string;
  sectionId: string | null;
}

export interface ThreadProjectMoveDestination {
  id: string;
  label: string;
}

const THREADS_CHOICE_ID = "threads";
const ANCESTORS_BATCH_SIZE = 200;

async function selectedRoots(
  sdk: PluginBrowserBbSdk,
  threads: readonly PluginThreadActionTarget[],
): Promise<PluginThreadActionTarget[]> {
  const threadIds = threads.map((thread) => thread.id);
  const selected = new Set(threadIds);
  const ancestorIds = new Map<string, readonly string[]>();
  for (let index = 0; index < threadIds.length; index += ANCESTORS_BATCH_SIZE) {
    const { threads: rows } = await sdk.threads.experimental_listAncestors({
      threadIds: threadIds.slice(index, index + ANCESTORS_BATCH_SIZE),
    });
    for (const row of rows) ancestorIds.set(row.threadId, row.ancestorIds);
  }
  return threads.filter(
    (thread) =>
      !(ancestorIds.get(thread.id) ?? []).some((id) => selected.has(id)),
  );
}

function choiceId(sectionId: string | null): string {
  return sectionId ?? THREADS_CHOICE_ID;
}

export function useMoveDestinations():
  | readonly ThreadSectionMoveDestination[]
  | null {
  usePreferencesSync();
  const mode = useAtomValue(sidebarOrganizationModeAtom);
  const storedOrder = useAtomValue(sidebarManualSectionOrderAtom);
  const { sections } = experimental_useSidebarThreads();
  const destinations =
    mode === "chronological"
      ? normalizeSidebarSectionOrder({
          storedOrder,
          entitySectionIds: sections.map((section) =>
            buildSidebarEntitySectionId("section", section.id),
          ),
          legacyEntityAnchor: "sections",
          hasPinnedSection: true,
        }).flatMap<ThreadSectionMoveDestination>((id) => {
          if (id === "threads") return [{ label: "Threads", sectionId: null }];
          const section = sections.find(
            (candidate) =>
              buildSidebarEntitySectionId("section", candidate.id) === id,
          );
          return section
            ? [{ label: section.name, sectionId: section.id }]
            : [];
        })
      : null;
  const key = JSON.stringify(destinations);
  return useMemo(
    () => JSON.parse(key) as readonly ThreadSectionMoveDestination[] | null,
    [key],
  );
}

function useMoveData() {
  const destinations = useMoveDestinations();
  const sdk = useSdk();
  return useMemo(
    () => ({
      destinations,
      unpin: (threadId: string) => sdk.threads.unpin({ threadId }),
      move: (threadId: string, sectionId: string | null, detach = false) =>
        sdk.threads.update({
          threadId,
          sectionId,
          ...(detach ? { parentThreadId: null } : {}),
        }),
      roots: (threads: readonly PluginThreadActionTarget[]) =>
        selectedRoots(sdk, threads),
    }),
    [destinations, sdk],
  );
}

export const moveThreadAction: ThreadActionRegistration<
  ReturnType<typeof useMoveData>
> = {
  id: "move",
  title: "Move to section",
  icon: "SectionMove",
  group: experimental_THREAD_ACTION_GROUPS.organize,
  order: 50,
  useData: useMoveData,
  item: ({ thread, data: { destinations, unpin, move } }) => {
    if (
      destinations === null ||
      thread.parentThreadId !== null ||
      thread.archivedAt !== null ||
      thread.isHidden
    ) {
      return null;
    }
    const isCurrent = (sectionId: string | null) =>
      thread.pinnedAt === null && thread.sectionId === sectionId;
    if (destinations.every((destination) => isCurrent(destination.sectionId))) {
      return null;
    }
    return {
      label: "Move to section",
      icon: "SectionMove",
      choices: {
        items: destinations.map((destination) => ({
          id: choiceId(destination.sectionId),
          label: destination.label,
          selected: isCurrent(destination.sectionId),
          disabled: isCurrent(destination.sectionId),
        })),
      },
      run: ({ value }) => {
        const destination = destinations.find(
          (candidate) => choiceId(candidate.sectionId) === value,
        );
        if (destination === undefined) return;
        const threadId = thread.id;
        const { sectionId } = destination;
        if (thread.pinnedAt !== null) {
          if (thread.sectionId === sectionId) {
            void unpin(threadId).catch(() => {
              toast.error("Failed to unpin thread.");
            });
            return;
          }
          void Promise.all([unpin(threadId), move(threadId, sectionId)]).catch(
            () => {
              toast.error("Failed to unpin and move thread.");
            },
          );
          return;
        }
        if (thread.sectionId === sectionId) return;
        void move(threadId, sectionId).catch(() => {
          toast.error("Failed to move thread.");
        });
      },
    };
  },
  bulkItem: ({
    threads,
    data: { destinations, unpin, move, roots: findRoots },
  }) => {
    if (destinations === null || destinations.length === 0) return null;
    const isCurrent = (sectionId: string | null) =>
      threads.every(
        (thread) =>
          thread.pinnedAt === null &&
          thread.parentThreadId === null &&
          thread.sectionId === sectionId,
      );
    return {
      label: "Move to section",
      icon: "SectionMove",
      choices: {
        items: destinations.map((destination) => ({
          id: choiceId(destination.sectionId),
          label: destination.label,
          selected: isCurrent(destination.sectionId),
          disabled: isCurrent(destination.sectionId),
        })),
      },
      run: async ({ value }) => {
        const destination = destinations.find(
          (candidate) => choiceId(candidate.sectionId) === value,
        );
        if (destination === undefined) return;
        const { sectionId } = destination;
        const roots = await findRoots(threads).catch(() => null);
        if (roots === null) {
          toast.error("Failed to move threads.");
          return;
        }
        const results = await Promise.allSettled(
          roots.map(async (thread) => {
            if (thread.pinnedAt !== null) {
              await unpin(thread.id);
            }
            if (
              thread.sectionId !== sectionId ||
              thread.parentThreadId !== null
            ) {
              await move(thread.id, sectionId, thread.parentThreadId !== null);
            }
          }),
        );
        if (results.some((result) => result.status === "rejected")) {
          toast.error("Failed to move threads.");
        }
      },
    };
  },
};

function useProjectMoveDestinations() {
  const { projects } = experimental_useSidebarThreads();
  const sdk = useSdk();
  return {
    destinations: projects.map((project) => ({
      id: project.id,
      label: project.name,
    })),
    sdk,
  };
}

export const moveThreadProjectAction: ThreadActionRegistration<
  ReturnType<typeof useProjectMoveDestinations>
> = {
  id: "move-project",
  title: "Move to project",
  icon: "Folder",
  group: experimental_THREAD_ACTION_GROUPS.organize,
  order: 51,
  useData: useProjectMoveDestinations,
  item: ({ thread, data: { destinations, sdk } }) => {
    if (
      thread.parentThreadId !== null ||
      thread.archivedAt !== null ||
      thread.isHidden
    ) {
      return null;
    }
    const available = destinations.filter(
      (destination) => destination.id !== thread.projectId,
    );
    if (available.length === 0) return null;
    return {
      label: "Move to project",
      icon: "Folder",
      choices: {
        items: destinations.map((destination) => ({
          id: destination.id,
          label: destination.label,
          selected: destination.id === thread.projectId,
          disabled: destination.id === thread.projectId,
        })),
      },
      run: ({ value }) => {
        if (!available.some((destination) => destination.id === value)) return;
        void sdk.threads
          .update({ threadId: thread.id, projectId: value })
          .catch(() => {
            toast.error("Failed to move thread to project.");
          });
      },
    };
  },
  bulkItem: ({ threads, data: { destinations, sdk } }) => {
    const available = destinations.filter((destination) =>
      threads.some((thread) => thread.projectId !== destination.id),
    );
    if (available.length === 0) return null;
    return {
      label: "Move to project",
      icon: "Folder",
      choices: {
        items: destinations.map((destination) => ({
          id: destination.id,
          label: destination.label,
          selected: threads.every(
            (thread) => thread.projectId === destination.id,
          ),
          disabled: threads.every(
            (thread) => thread.projectId === destination.id,
          ),
        })),
      },
      run: async ({ value }) => {
        if (!available.some((destination) => destination.id === value)) return;
        const roots = await selectedRoots(sdk, threads).catch(() => null);
        if (roots === null) {
          toast.error("Failed to move threads to project.");
          return;
        }
        const results = await Promise.allSettled(
          roots
            .filter((thread) => thread.projectId !== value)
            .map((thread) =>
              sdk.threads.update({ threadId: thread.id, projectId: value }),
            ),
        );
        if (results.some((result) => result.status === "rejected")) {
          toast.error("Failed to move threads to project.");
        }
      },
    };
  },
};
