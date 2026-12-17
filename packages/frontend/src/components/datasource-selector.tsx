import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { datasourceMessages } from "@/components/datasource.messages";
import { fetchWorkspaceDataSources } from "@/api/workspaces";
import { DataSourceDialog } from "./datasource-dialog";
import { IconDatabase, IconPlus } from "@tabler/icons-react";
import type { DataSource } from "@/types/datasource";
import { cn } from "@/lib/utils";

type DataSourceSelectorProps = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (ds: DataSource) => void;
};

/**
 * Renders the DataSourceSelector component.
 */
export function DataSourceSelector({
  workspaceId,
  open,
  onOpenChange,
  onSelect,
}: DataSourceSelectorProps) {
  const [datasources, setDatasources] = useState<DataSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    fetchWorkspaceDataSources(workspaceId)
      .then(setDatasources)
      .catch(() => setDatasources([]))
      .finally(() => setLoading(false));
  }, [open, workspaceId]);

  const handleSelect = () => {
    const ds = datasources.find((d) => d.id === selectedId);
    if (ds) {
      onSelect(ds);
      onOpenChange(false);
    }
  };

  const t = datasourceMessages();
  return (
    <>
      <Dialog open={open && !showCreate} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.sql.selectTitle}</DialogTitle>
            <DialogDescription>
              {t.sql.selectDescription}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            {loading ? (
              <div className="text-sm text-muted-foreground text-center py-4">
                {t.loading}
              </div>
            ) : datasources.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">
                {t.sql.empty}
              </div>
            ) : (
              <div className="grid gap-2">
                <Label>{t.connections}</Label>
                <div className="flex flex-col gap-1 max-h-60 overflow-y-auto">
                  {datasources.map((ds) => (
                    <button
                      key={ds.id}
                      aria-pressed={selectedId === ds.id}
                      className={cn(
                        "flex items-center gap-2 px-3 py-2 rounded-md border text-sm text-left cursor-pointer",
                        "hover:bg-muted/50 transition-colors",
                        selectedId === ds.id &&
                          "bg-muted border-primary"
                      )}
                      onClick={() => setSelectedId(ds.id)}
                      onDoubleClick={() => {
                        onSelect(ds);
                        onOpenChange(false);
                      }}
                    >
                      <IconDatabase className="size-4 text-muted-foreground shrink-0" />
                      <div className="flex flex-col min-w-0">
                        <span className="font-medium truncate">{ds.name}</span>
                        <span className="text-xs text-muted-foreground truncate">
                          {ds.host}:{ds.port}/{ds.database}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-between">
            <Button
              variant="outline"
              onClick={() => setShowCreate(true)}
            >
              <IconPlus className="size-4" />
              {t.newConnection}
            </Button>
            <Button
              disabled={!selectedId}
              onClick={handleSelect}
            >
              {t.select}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <DataSourceDialog
        workspaceId={workspaceId}
        open={showCreate}
        onOpenChange={(v) => {
          setShowCreate(v);
          if (!v) {
            // Refresh list after creating
            fetchWorkspaceDataSources(workspaceId)
              .then(setDatasources)
              .catch(() => {});
          }
        }}
        onCreated={(ds) => {
          onSelect(ds);
          onOpenChange(false);
          setShowCreate(false);
        }}
      />
    </>
  );
}
