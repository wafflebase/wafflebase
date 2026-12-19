import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, GripVertical, PlusIcon } from "lucide-react";
import { toast } from "sonner";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { shellMessages } from "@/components/shell.messages";
import { reorderWorkspaces, type Workspace } from "@/api/workspaces";
import { moveWorkspace } from "@/components/workspace-order";
import { cn } from "@/lib/utils";

const WORKSPACES_KEY = ["workspaces"];
const REORDER_KEY = ["workspaces", "reorder"];

/**
 * The workspace switcher's dropdown: one row per workspace, in the user's
 * own order, which they drag by a grip to change, then "New workspace".
 */
export function WorkspaceSwitcherMenu({
  workspaces,
  currentWorkspaceId,
  onSelect,
  onNewWorkspace,
}: {
  workspaces: Workspace[];
  currentWorkspaceId?: string;
  onSelect: (workspace: Workspace) => void;
  onNewWorkspace: () => void;
}) {
  const t = shellMessages().sidebar;
  const queryClient = useQueryClient();
  // Read by the Radix handlers below, which run in the same event as
  // dnd-kit's, before any re-render could deliver a state value.
  const draggingRef = useRef(false);
  // The menu mounts on every open, so reading the query once is enough.
  const [reducedMotion] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true,
  );
  const sortable = workspaces.length > 1;

  // Mouse and touch rather than one PointerSensor: a PointerSensor also
  // claims touch, and would start the drag on the first 4px of movement,
  // before the TouchSensor's long press could. The handle is the only
  // activator for all three.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const reorder = useMutation({
    mutationKey: REORDER_KEY,
    mutationFn: ({ next }: { next: Workspace[]; previous: Workspace[] }) =>
      reorderWorkspaces(next.map((ws) => ws.id)),
    onError: (_error, { previous }) => {
      queryClient.setQueryData(WORKSPACES_KEY, previous);
      toast.error(t.reorderFailed);
    },
    // A second drop can land while the first is in flight; refetching after
    // the first would show the server's order from before the second.
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: REORDER_KEY }) === 1) {
        void queryClient.invalidateQueries({
          queryKey: WORKSPACES_KEY,
          exact: true,
        });
      }
    },
  });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    draggingRef.current = false;
    const next = moveWorkspace(workspaces, active.id, over?.id);
    if (!next) return;
    // Write the cache in this event, not in `onMutate` a tick later:
    // dnd-kit drops its transforms on this render, and the rows would
    // flash back to the old order before the new one arrived.
    // `exact`: every per-workspace query (documents, folders, invites)
    // shares the ["workspaces"] prefix, and only the list is being moved.
    void queryClient.cancelQueries({ queryKey: WORKSPACES_KEY, exact: true });
    const previous =
      queryClient.getQueryData<Workspace[]>(WORKSPACES_KEY) ?? workspaces;
    queryClient.setQueryData(WORKSPACES_KEY, next);
    reorder.mutate({ next, previous });
  };

  // The defaults name the dragged item by its id, a UUID here.
  const announcements = useMemo<Announcements>(() => {
    const total = workspaces.length;
    const nameOf = (id: UniqueIdentifier) =>
      workspaces.find((ws) => ws.id === id)?.name ?? "";
    const positionOf = (id: UniqueIdentifier) =>
      workspaces.findIndex((ws) => ws.id === id) + 1;
    return {
      onDragStart: ({ active }) =>
        t.reorder.pickedUp(nameOf(active.id), positionOf(active.id), total),
      onDragOver: ({ active, over }) =>
        over
          ? t.reorder.moved(nameOf(active.id), positionOf(over.id), total)
          : undefined,
      onDragEnd: ({ active, over }) =>
        over
          ? t.reorder.dropped(nameOf(active.id), positionOf(over.id), total)
          : undefined,
      onDragCancel: ({ active }) => t.reorder.cancelled(nameOf(active.id)),
    };
  }, [workspaces, t]);

  return (
    // Every row keeps the same 16px leading slot: a check on the current
    // workspace (a wash would read as hover, which the menu already paints
    // on the focused row), empty on the others, the plus on "New
    // workspace", so the names line up in one column.
    <DropdownMenuContent
      align="start"
      className="w-56"
      // Escape during a drag cancels the drag (dnd-kit's own listener),
      // not the menu. Radix hears it first, on the document's capture
      // phase, while the drag is still live.
      onEscapeKeyDown={(event) => {
        if (draggingRef.current) event.preventDefault();
      }}
    >
      <ClearOnUnmount flag={draggingRef} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: t.reorder.instructions },
        }}
        onDragStart={() => {
          draggingRef.current = true;
        }}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          draggingRef.current = false;
        }}
      >
        <SortableContext
          items={workspaces.map((ws) => ws.id)}
          strategy={verticalListSortingStrategy}
        >
          {/* The rows' own box: restrictToParentElement keeps a dragged row
              inside it, off "New workspace". */}
          <div>
            {workspaces.map((ws) => (
              <WorkspaceRow
                key={ws.id}
                workspace={ws}
                current={ws.id === currentWorkspaceId}
                sortable={sortable}
                reducedMotion={reducedMotion}
                draggingRef={draggingRef}
                onSelect={() => onSelect(ws)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <DropdownMenuItem onSelect={onNewWorkspace}>
        <PlusIcon className="size-4" />
        {t.newWorkspace}
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

/**
 * This component outlives the menu content (Radix unmounts only what sits
 * inside `DropdownMenuContent`), so a drag the menu closes on — a tap
 * outside, the mobile sheet shutting — never reaches `onDragEnd` or
 * `onDragCancel`. Left set, the flag would keep Escape from closing the
 * next menu and Radix from highlighting rows under the pointer.
 */
function ClearOnUnmount({ flag }: { flag: React.RefObject<boolean> }) {
  useEffect(
    () => () => {
      flag.current = false;
    },
    [flag],
  );
  return null;
}

function WorkspaceRow({
  workspace,
  current,
  sortable,
  reducedMotion,
  draggingRef,
  onSelect,
}: {
  workspace: Workspace;
  current: boolean;
  sortable: boolean;
  reducedMotion: boolean;
  draggingRef: React.RefObject<boolean>;
  onSelect: () => void;
}) {
  const t = shellMessages().sidebar;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: workspace.id,
    disabled: !sortable,
    transition: reducedMotion ? null : undefined,
  });
  const rowRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLButtonElement | null>(null);

  const focusRow = (row: Element | null | undefined) => {
    if (row instanceof HTMLElement) row.focus();
  };

  return (
    <DropdownMenuItem
      ref={(el: HTMLDivElement | null) => {
        setNodeRef(el);
        rowRef.current = el;
      }}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group/ws",
        // Lifted off the menu like the menu is off the page: the popover
        // surface and its shadow, no tint. The hairline is what separates
        // it in dark mode, where the shadow vanishes on the same surface.
        isDragging && "z-10 bg-popover shadow-md ring-1 ring-border",
      )}
      // Named as before the grip existed: its own label would otherwise be
      // read into the row's ("Alpha Reorder Alpha").
      aria-label={
        current ? `${t.currentWorkspace} ${workspace.name}` : workspace.name
      }
      onSelect={onSelect}
      // The grip is a stop inside the row, reached with ArrowRight: the menu
      // traps Tab, and its own arrow keys rove between rows only.
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" && handleRef.current) {
          event.preventDefault();
          handleRef.current.focus();
        }
      }}
      // Radix focuses the row under a moving mouse and the menu when it
      // leaves; mid-drag that would wash every row the grip passes over.
      // A prevented event skips Radix's half of the handler.
      onPointerMove={(event) => {
        if (draggingRef.current) event.preventDefault();
      }}
      onPointerLeave={(event) => {
        if (draggingRef.current) event.preventDefault();
      }}
    >
      {current ? (
        <Check aria-label={t.currentWorkspace} className="size-4" />
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}
      <span className="truncate">{workspace.name}</span>
      {sortable && (
        <button
          type="button"
          ref={(el) => {
            setActivatorNodeRef(el);
            handleRef.current = el;
          }}
          {...attributes}
          {...listeners}
          // Reached with ArrowRight from its row, never by Tab (see above);
          // "button" reads better than dnd-kit's English "sortable".
          tabIndex={-1}
          aria-roledescription={undefined}
          aria-label={t.reorderWorkspace(workspace.name)}
          // On touch the grip is a 40px target, pulled into the row's
          // padding so the rows keep the height of "New workspace".
          className={cn(
            "-mr-1 ml-auto grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing pointer-coarse:-my-1 pointer-coarse:size-10",
            "opacity-0 group-hover/ws:opacity-100 group-data-[highlighted]/ws:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
            isDragging && "opacity-100",
          )}
          // The row selects on click and on Enter / Space, and skips a
          // prevented event: that is what keeps a press on the grip, or the
          // Space that drops a keyboard drag, from switching workspace.
          // Never stopPropagation here: the KeyboardSensor listens on the
          // document, past React's root.
          onClick={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            // First, while the event is unprevented: dnd-kit ignores
            // prevented activations.
            listeners?.onKeyDown?.(event);
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              return;
            }
            // Mid-drag the arrows belong to the KeyboardSensor.
            if (draggingRef.current) return;
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              focusRow(rowRef.current);
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              // Back into the menu's own roving, one row over.
              event.preventDefault();
              const rows = Array.from(
                rowRef.current
                  ?.closest('[role="menu"]')
                  ?.querySelectorAll('[role="menuitem"]') ?? [],
              );
              const index = rows.indexOf(rowRef.current!);
              focusRow(rows[index + (event.key === "ArrowDown" ? 1 : -1)]);
            }
          }}
        >
          <GripVertical aria-hidden className="size-4" />
        </button>
      )}
    </DropdownMenuItem>
  );
}
