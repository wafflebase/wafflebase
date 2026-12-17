import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DataSourceFormFields } from "@/components/datasource-form-fields";
import { updateDataSource, testDataSourceConnection } from "@/api/datasources";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import type { DataSource } from "@/types/datasource";
import { toast } from "sonner";
import { datasourceMessages } from "@/components/datasource.messages";

type DataSourceEditDialogProps = {
  datasource: DataSource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
};

/**
 * Renders the DataSourceEditDialog component.
 */
export function DataSourceEditDialog({
  datasource,
  open,
  onOpenChange,
  onSaved,
}: DataSourceEditDialogProps) {
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sslEnabled, setSslEnabled] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (datasource) {
      setName(datasource.name);
      setHost(datasource.host);
      setPort(String(datasource.port));
      setDatabase(datasource.database);
      setUsername(datasource.username);
      setPassword("");
      setSslEnabled(datasource.sslEnabled);
    }
  }, [datasource]);

  const handleSave = async () => {
    if (!datasource) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      if (name !== datasource.name) payload.name = name;
      if (host !== datasource.host) payload.host = host;
      if (Number(port) !== datasource.port) payload.port = Number(port);
      if (database !== datasource.database) payload.database = database;
      if (username !== datasource.username) payload.username = username;
      if (password) payload.password = password;
      if (sslEnabled !== datasource.sslEnabled) payload.sslEnabled = sslEnabled;

      await updateDataSource(datasource.id, payload);
      toast.success(datasourceMessages().sql.updated);
      onSaved();
    } catch (error) {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          datasourceMessages().sql.saveFailed,
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!datasource) return;
    setTesting(true);
    try {
      const result = await testDataSourceConnection(datasource.id);
      if (result.success) {
        toast.success(datasourceMessages().connectedTo(datasource.host));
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.sql.editTitle}</DialogTitle>
        </DialogHeader>
        <DataSourceFormFields
          idPrefix="edit-ds"
          name={name}
          host={host}
          port={port}
          database={database}
          username={username}
          password={password}
          sslEnabled={sslEnabled}
          passwordPlaceholder={t.sql.keepPassword}
          onNameChange={setName}
          onHostChange={setHost}
          onPortChange={setPort}
          onDatabaseChange={setDatabase}
          onUsernameChange={setUsername}
          onPasswordChange={setPassword}
          onSslEnabledChange={setSslEnabled}
        />
        <div className="flex justify-between">
          <Button variant="outline" onClick={handleTest} disabled={testing}>
            {testing ? t.testing : t.testConnection}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || !name || !host || !database || !username}
          >
            {saving ? t.saving : t.saveChanges}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
