# Install on Kubernetes

> Documentation index: https://wafflebase.io/docs/llms.txt

Install a complete Wafflebase with Helm: the app, the backend, Yorkie, and the databases they need. No OAuth app is required.

::: info Before you start
- Kubernetes 1.27 or later with a default StorageClass (`kubectl get storageclass`), or one you name in the values.
- Helm and `kubectl`, pointed at the right cluster. Check with `kubectl config current-context`.
- About 1.3 GiB of memory free for scheduling, and 25 GiB of volumes. The pods have no memory limits and can use more.
- Wafflebase 0.7.4 or later. Earlier releases have no images for this chart.
:::

## Install

1. Get the chart. It is in the repository:

   ```bash
   git clone --depth 1 --branch v0.7.5 https://github.com/wafflebase/wafflebase.git
   cd wafflebase
   ```

2. Install it in its own namespace:

   ```bash
   helm install wafflebase ./charts/wafflebase -n wafflebase --create-namespace
   ```

3. Wait until the backend is ready. The first start downloads the images and sets up the databases:

   ```bash
   kubectl -n wafflebase rollout status deployment/wafflebase-backend --timeout=15m
   ```

4. Open a tunnel, and leave it running:

   ```bash
   kubectl -n wafflebase port-forward svc/wafflebase-web 8080:80
   ```

5. Read the generated password:

   ```bash
   kubectl -n wafflebase get secret wafflebase-secrets \
     -o jsonpath='{.data.admin-password}' | base64 -d; echo
   ```

6. Open `http://localhost:8080` and sign in as `admin@example.com`.

To choose the address yourself, add `--set admin.email=you@example.com` to the first install. Teammates create accounts from a [workspace invite link](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#sign-in-with-a-password).

The names on this page assume the release is called `wafflebase`. The settings below go in a file, `values.yaml`, that you pass on every install and upgrade with `-f values.yaml`. Every setting is explained in the chart's [`values.yaml`](https://github.com/wafflebase/wafflebase/blob/main/charts/wafflebase/values.yaml).

## Expose it with an ingress and TLS

You need an ingress controller, a DNS name that points at it, and a TLS certificate in a Secret (or a tool such as cert-manager that creates one).

1. Find the network your ingress controller's pods run in:

   ```bash
   kubectl get pods -A -o wide | grep -i ingress
   ```

   For a pod at `10.244.0.9`, the network is often `10.244.0.0/16`. It depends on your cluster.

2. Add the address to `values.yaml`:

   ```yaml
   publicUrl: https://office.example.com
   web:
     trustedProxies: 10.244.0.0/16
   ingress:
     enabled: true
     className: nginx
     annotations:
       nginx.ingress.kubernetes.io/proxy-body-size: 110m
       nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
       nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
     tls:
       - secretName: office-tls
         hosts: [office.example.com]
   ```

3. Apply it with the [upgrade](#upgrade) command.

- **`publicUrl`** must be exactly what people type. A different address fails at sign-in.
- **Annotations** depend on your controller. It must accept 100 MB uploads and keep idle responses open well above a minute, because chat and live editing hold them open.
- **`web.trustedProxies`** tells Wafflebase whose `X-Forwarded-For` header to believe. Sign-in rate limits count per visitor address. With a wrong range, all visitors share one limit. With a range that visitors connect from, they can forge their address.
- **Other pods in the cluster** are inside that range too. If you share the cluster, let only the ingress controller reach Wafflebase. This needs a network plugin that enforces policies:

  ```yaml
  networkPolicy:
    enabled: true
    webFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: ingress-nginx
  ```

To use a load balancer or your own proxy instead, leave the ingress off and set `publicUrl`, `web.service.type`, and, for a proxy, `web.trustedProxies`.

## Use external databases

The bundled PostgreSQL, MongoDB, and MinIO are single instances without backups. For production, use managed ones. Choose before the first install: switching later does not move the data.

1. Create Secrets with the addresses:

   ```bash
   kubectl -n wafflebase create secret generic wafflebase-postgres-url \
     --from-literal=url='postgresql://user:password@pg.example.com:5432/wafflebase'
   kubectl -n wafflebase create secret generic wafflebase-mongo-url \
     --from-literal=url='mongodb://user:password@mongo.example.com:27017/?authSource=admin'
   kubectl -n wafflebase create secret generic wafflebase-s3 \
     --from-literal=access-key='...' --from-literal=secret-key='...'
   ```

2. Turn off the bundled ones:

   ```yaml
   postgres:
     enabled: false
     external:
       existingSecret: wafflebase-postgres-url
   mongo:
     enabled: false
     external:
       existingSecret: wafflebase-mongo-url
   minio:
     enabled: false
     region: eu-west-1
     filesBucket: my-wafflebase-files
     imagesBucket: my-wafflebase-images
     external:
       endpoint: https://s3.eu-west-1.amazonaws.com
       existingSecret: wafflebase-s3
   ```

Each one is independent; you can keep some bundled. Percent-encode special characters in passwords inside a URL. If PostgreSQL is behind a transaction-mode pooler, also set [`CHAT_LISTEN_DATABASE_URL`](https://wafflebase.io/docs/developers/self-hosting/configuration.md#backend-chat-and-push-notifications) in `backend.extraEnv`.

`admin.userIds: "1"` makes the first account of a new database an administrator. With a database that already has users, set the right user ID.

## Add sign-in providers

Callback addresses are `<publicUrl>/backend/auth/<provider>/callback`.

1. Create a Secret with the provider's values:

   ```bash
   kubectl -n wafflebase create secret generic wafflebase-github \
     --from-literal=GITHUB_CLIENT_ID='...' \
     --from-literal=GITHUB_CLIENT_SECRET='...'
   ```

2. Refer to it in `values.yaml`:

   ```yaml
   backend:
     extraEnvFrom:
       - secretRef:
           name: wafflebase-github
     extraEnv:
       - name: GITHUB_CALLBACK_URL
         value: https://office.example.com/backend/auth/github/callback
   ```

Google and Apple work the same way; see [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) for their variables. Any other [backend variable](https://wafflebase.io/docs/developers/self-hosting/configuration.md) can go here too, except those the chart sets itself. Set `localLogin: false` to turn off password accounts.

When only the content of your own Secret changes, restart the backend: `kubectl -n wafflebase rollout restart deployment/wafflebase-backend`.

## Manage the secrets yourself

The chart generates its secrets on the first install, stores them in the Secret `wafflebase-secrets`, and reads them back on every upgrade.

::: danger
Argo CD and `helm template | kubectl apply` render the chart without reading the cluster. They would generate new secrets each time and lock Wafflebase out of its own databases. With such a tool, create the Secret yourself and set `existingSecret`. The keys it needs are listed in `values.yaml`.
:::

## Upgrade

1. [Back up](#back-up) first. Upgrades can change the database, and there is no way back without a backup.
2. Check out the new release of the repository.
3. Run:

   ```bash
   helm upgrade wafflebase ./charts/wafflebase -n wafflebase -f values.yaml
   ```

Secrets and data are kept, and database migrations run before the new backend starts. Live editing disconnects for a moment while Yorkie restarts, if its version or settings changed. Volume sizes cannot be changed by an upgrade; resize the volume claims, if your StorageClass allows it.

## Back up

Back up these together. Each holds part of every document.

- **The Secret `wafflebase-secrets`.** Without it, the database volumes and stored credentials cannot be read.

  ```bash
  kubectl -n wafflebase get secret wafflebase-secrets -o yaml > wafflebase-secrets.yaml
  ```

- **PostgreSQL:** accounts, workspaces, and the documents list.

  ```bash
  kubectl -n wafflebase exec wafflebase-postgres-0 -- \
    pg_dump -U wafflebase -Fc wafflebase > postgres.dump
  ```

- **MongoDB:** document contents.

  ```bash
  kubectl -n wafflebase exec wafflebase-mongo-0 -- sh -c \
    'mongodump --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
    > mongo.archive.gz
  ```

- **MinIO:** uploaded files and images. Run `kubectl -n wafflebase port-forward svc/wafflebase-minio 9000`, then copy the buckets `wafflebase-files` and `wafflebase-images` with any S3 client. The access key is `wafflebase` and the secret key is `minio-password` in the Secret.

If your storage driver supports volume snapshots, you can snapshot the three volumes instead. For external databases, use your provider's backups.

## Reset a password

```bash
kubectl -n wafflebase exec deployment/wafflebase-backend -c backend -- \
  node dist/auth/reset-local-password.js admin@example.com
```

It prints a new password. Changing `admin.password` later does nothing.

## Uninstall

```bash
helm uninstall wafflebase -n wafflebase
```

This keeps the database volumes and `wafflebase-secrets`. Installing again with the same release name and namespace brings everything back.

To delete all data for good, also run the following. This cannot be undone:

```bash
kubectl -n wafflebase delete pvc -l app.kubernetes.io/instance=wafflebase
kubectl -n wafflebase delete secret wafflebase-secrets
```

Delete both or neither. The volumes keep the passwords they were created with, so a new Secret cannot open old volumes.

## If something does not start

Look at the pods, then at the one that is not ready:

```bash
kubectl -n wafflebase get pods
kubectl -n wafflebase describe pod <pod>
kubectl -n wafflebase logs deployment/wafflebase-backend --all-containers
```

- **A database pod is `Pending`:** the cluster has no default StorageClass, or not enough memory. Set `persistence.storageClass` or lower `resources`.
- **The backend stays in `Init`:** the `migrate` container cannot reach PostgreSQL. Read its log with `-c migrate`.
- **Sign-in is refused:** the address in the browser is not `publicUrl`.

## Known limitations

- Yorkie runs as one instance, so live editing pauses while it restarts.
- The bundled databases are not highly available.
- Without https, browsers turn off some features, such as parts of the clipboard, for every address except `localhost`.

## Related

- [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) for every backend variable.
- [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) for GitHub, Google, and Apple.
- [Troubleshooting](https://wafflebase.io/docs/developers/self-hosting/troubleshooting.md) for errors after installing.
