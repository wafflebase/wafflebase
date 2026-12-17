import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DataSourceFormFields } from "@/components/datasource-form-fields";
import {
  createWorkspaceDataSource,
  testWorkspaceDataSourceConfig,
} from "@/api/workspaces";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import type { DataSource } from "@/types/datasource";
import { toast } from "sonner";
import { datasourceMessages } from "@/components/datasource.messages";

type DataSourceDialogProps = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (ds: DataSource) => void;
};

/**
 * Renders the DataSourceDialog component.
 */
export function DataSourceDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
}: DataSourceDialogProps) {
  const [name, setName] = useState("");
  const [host, setHost] = useState("localhost");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sslEnabled, setSslEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setName("");
    setHost("localhost");
    setPort("5432");
    setDatabase("");
    setUsername("");
    setPassword("");
    setSslEnabled(false);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const ds = await createWorkspaceDataSource(workspaceId, {
        name,
        host,
        port: Number(port),
        database,
        username,
        password,
        sslEnabled,
      });
      toast.success(datasourceMessages().sql.created);
      onCreated(ds);
      resetForm();
      onOpenChange(false);
    } catch (error) {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          datasourceMessages().sql.createFailed,
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const result = await testWorkspaceDataSourceConfig(workspaceId, {
        host,
        port: Number(port),
        database,
        username,
        password,
        sslEnabled,
      });
      if (result.success) {
        toast.success(datasourceMessages().connectedTo(host));
      } else {
        toast.error(datasourceMessages().connectFailed(result.error ?? ""));
      }
    } catch (error) {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          datasourceMessages().testFailed,
        ),
      );
    } finally {
      setTesting(false);
    }
  };

  const t = datasourceMessages();
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) resetForm();
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.sql.newTitle}</DialogTitle>
          <DialogDescription>
            {t.sql.newDescription}
          </DialogDescription>
        </DialogHeader>
        <DataSourceFormFields
          idPrefix="ds"
          name={name}
          host={host}
          port={port}
          database={database}
          username={username}
          password={password}
          sslEnabled={sslEnabled}
          onNameChange={setName}
          onHostChange={setHost}
          onPortChange={setPort}
          onDatabaseChange={setDatabase}
          onUsernameChange={setUsername}
          onPasswordChange={setPassword}
          onSslEnabledChange={setSslEnabled}
        />
        <div className="flex justify-between">
          <Button
            variant="outline"
            onClick={handleTest}
            disabled={testing || saving || !host || !database || !username}
          >
            {testing ? t.testing : t.testConnection}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || !name || !host || !database || !username}
          >
            {saving ? t.saving : t.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
