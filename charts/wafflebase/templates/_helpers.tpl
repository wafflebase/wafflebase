{{- define "wafflebase.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 50 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 50 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{/* Selector labels of one component: (list . "web") */}}
{{- define "wafflebase.selector" -}}
{{- $ := index . 0 -}}
app.kubernetes.io/name: wafflebase
app.kubernetes.io/instance: {{ $.Release.Name }}
app.kubernetes.io/component: {{ index . 1 }}
{{- end -}}

{{- define "wafflebase.labels" -}}
{{- $ := index . 0 -}}
{{ include "wafflebase.selector" . }}
app.kubernetes.io/version: {{ $.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ $.Release.Service }}
helm.sh/chart: {{ $.Chart.Name }}-{{ $.Chart.Version }}
{{- end -}}

{{/* A full image name: (list . "library/postgres:16") */}}
{{- define "wafflebase.image" -}}
{{- $ := index . 0 -}}
{{- with $.Values.image.registry }}{{ . | trimSuffix "/" }}/{{ end }}{{ index . 1 -}}
{{- end -}}

{{/* An image of this project, which takes the shared tag. */}}
{{- define "wafflebase.appImage" -}}
{{- $ := index . 0 -}}
{{- include "wafflebase.image" (list $ (printf "%s:%s" (index . 1) ($.Values.image.tag | default $.Chart.AppVersion))) -}}
{{- end -}}

{{/* Pod settings shared by every workload: (list . .Values.web) */}}
{{- define "wafflebase.pod" -}}
{{- $ := index . 0 -}}
automountServiceAccountToken: false
# Kubernetes would otherwise add variables such as YORKIE_PORT=tcp://..., which
# the servers can take for their own settings.
enableServiceLinks: false
securityContext:
  runAsNonRoot: true
  seccompProfile:
    type: RuntimeDefault
  {{- toYaml (index . 1).podSecurityContext | nindent 2 }}
{{- with $.Values.image.pullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $.Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $.Values.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $.Values.affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{- define "wafflebase.containerSecurityContext" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
{{- end -}}

{{- define "wafflebase.publicUrl" -}}
{{- $url := .Values.publicUrl | trimSuffix "/" -}}
{{- if not (regexMatch "^https?://[^/?#@]+$" $url) -}}
{{- fail "publicUrl must be http:// or https:// and a host, with no path" -}}
{{- end -}}
{{- $url -}}
{{- end -}}

{{- define "wafflebase.secretName" -}}
{{- .Values.existingSecret | default (printf "%s-secrets" (include "wafflebase.fullname" .)) -}}
{{- end -}}

{{/*
The generated secrets, base64-encoded. A key already in the cluster always
wins, because the databases keep the password they were created with. The
result is stored in .Values so that every caller in one render sees the same
random values; the checksum annotation would differ from the Secret otherwise.
*/}}
{{- define "wafflebase.secretData" -}}
{{- if not (hasKey .Values "_secretData") -}}
{{- $old := (lookup "v1" "Secret" .Release.Namespace (include "wafflebase.secretName" .)).data | default dict -}}
{{- $data := dict -}}
{{- range list "jwt-secret" "jwt-refresh-secret" "yorkie-secret-key" -}}
{{- $_ := set $data . (randAlphaNum 48 | b64enc) -}}
{{- end -}}
{{- range list "datasource-encryption-key" "secrets-encryption-key" -}}
{{- $_ := set $data . (randAlphaNum 64 | sha256sum | b64enc) -}}
{{- end -}}
{{- range list "yorkie-admin-password" "postgres-password" "mongo-password" "minio-password" -}}
{{- $_ := set $data . (randAlphaNum 32 | b64enc) -}}
{{- end -}}
{{- $_ := set $data "admin-password" (.Values.admin.password | default (randAlphaNum 20) | b64enc) -}}
{{- $_ := set .Values "_secretData" (merge (dict) $old $data) -}}
{{- end -}}
{{- toYaml .Values._secretData -}}
{{- end -}}

{{/* Rolls the pods when a chart-managed secret changes. */}}
{{- define "wafflebase.checksum" -}}
{{- if not .Values.existingSecret -}}
checksum/secrets: {{ include "wafflebase.secretData" . | sha256sum }}
{{- end }}
checksum/external: {{ toYaml (list .Values.postgres.external .Values.mongo.external .Values.minio.external) | sha256sum }}
{{- end -}}

{{/* An env entry from the main Secret: (list . "JWT_SECRET" "jwt-secret") */}}
{{- define "wafflebase.secretEnv" -}}
- name: {{ index . 1 }}
  valueFrom:
    secretKeyRef:
      name: {{ include "wafflebase.secretName" (index . 0) }}
      key: {{ index . 2 }}
{{- end -}}

{{/*
A database URL as env entries: (list . "postgres" "DATABASE_URL" "postgres-password" <url>)
<url> refers to the password as $(DATABASE_PASSWORD), which Kubernetes expands.
*/}}
{{- define "wafflebase.databaseEnv" -}}
{{- $ := index . 0 -}}
{{- $kind := index . 1 -}}
{{- $values := index $.Values $kind -}}
{{- if $values.enabled -}}
{{ include "wafflebase.secretEnv" (list $ "DATABASE_PASSWORD" (index . 3)) }}
- name: {{ index . 2 }}
  value: {{ index . 4 }}
{{- else -}}
{{- if not (or $values.external.url $values.external.existingSecret) -}}
{{- fail (printf "%s.enabled is false: set %s.external.url or %s.external.existingSecret" $kind $kind $kind) -}}
{{- end -}}
- name: {{ index . 2 }}
  valueFrom:
    secretKeyRef:
      {{- if $values.external.existingSecret }}
      name: {{ $values.external.existingSecret }}
      key: {{ $values.external.existingSecretKey }}
      {{- else }}
      name: {{ include "wafflebase.fullname" $ }}-external
      key: {{ $kind }}-url
      {{- end }}
{{- end -}}
{{- end -}}

{{- define "wafflebase.postgresEnv" -}}
{{- include "wafflebase.databaseEnv" (list . "postgres" "DATABASE_URL" "postgres-password" (printf "postgresql://wafflebase:$(DATABASE_PASSWORD)@%s-postgres:5432/wafflebase" (include "wafflebase.fullname" .))) -}}
{{- end -}}

{{- define "wafflebase.mongoEnv" -}}
{{- include "wafflebase.databaseEnv" (list . "mongo" "YORKIE_MONGO_CONNECTION_URI" "mongo-password" (printf "mongodb://wafflebase:$(DATABASE_PASSWORD)@%s-mongo:27017/?authSource=admin" (include "wafflebase.fullname" .))) -}}
{{- end -}}

{{/* FILE_STORAGE_* and IMAGE_STORAGE_*: two buckets, one account. */}}
{{- define "wafflebase.storageEnv" -}}
{{- $minio := .Values.minio -}}
{{- $external := $minio.external -}}
{{- $endpoint := printf "http://%s-minio:9000" (include "wafflebase.fullname" .) -}}
{{- if not $minio.enabled -}}
{{- if not (and $external.endpoint (or $external.existingSecret (and $external.accessKey $external.secretKey))) -}}
{{- fail "minio.enabled is false: set minio.external.endpoint and either both keys or minio.external.existingSecret" -}}
{{- end -}}
{{- $endpoint = $external.endpoint -}}
{{- end -}}
{{- range $prefix, $bucket := dict "FILE" $minio.filesBucket "IMAGE" $minio.imagesBucket }}
- name: {{ $prefix }}_STORAGE_ENDPOINT
  value: {{ $endpoint }}
- name: {{ $prefix }}_STORAGE_REGION
  value: {{ $minio.region }}
- name: {{ $prefix }}_STORAGE_BUCKET
  value: {{ $bucket }}
{{- if $minio.enabled }}
- name: {{ $prefix }}_STORAGE_ACCESS_KEY
  value: wafflebase
{{ include "wafflebase.secretEnv" (list $ (printf "%s_STORAGE_SECRET_KEY" $prefix) "minio-password") }}
{{- else }}
- name: {{ $prefix }}_STORAGE_ACCESS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ $external.existingSecret | default (printf "%s-external" (include "wafflebase.fullname" $)) }}
      key: {{ ternary $external.accessKeyKey "storage-access-key" (ne $external.existingSecret "") }}
- name: {{ $prefix }}_STORAGE_SECRET_KEY
  valueFrom:
    secretKeyRef:
      name: {{ $external.existingSecret | default (printf "%s-external" (include "wafflebase.fullname" $)) }}
      key: {{ ternary $external.secretKeyKey "storage-secret-key" (ne $external.existingSecret "") }}
{{- end }}
{{- end }}
{{- end -}}

{{/* Headless Service of a bundled database: (list . "postgres" 5432) */}}
{{- define "wafflebase.databaseService" -}}
{{- $ := index . 0 -}}
apiVersion: v1
kind: Service
metadata:
  name: {{ include "wafflebase.fullname" $ }}-{{ index . 1 }}
  labels:
    {{- include "wafflebase.labels" (list $ (index . 1)) | nindent 4 }}
spec:
  clusterIP: None
  selector:
    {{- include "wafflebase.selector" (list $ (index . 1)) | nindent 4 }}
  ports:
    - port: {{ index . 2 }}
{{- end -}}

{{- define "wafflebase.volumeClaim" -}}
- metadata:
    name: data
  spec:
    accessModes: [ReadWriteOnce]
    {{- with .storageClass }}
    storageClassName: {{ . }}
    {{- end }}
    resources:
      requests:
        storage: {{ .size }}
{{- end -}}
