# Kubernetes에 설치하기

> Documentation index: https://wafflebase.io/docs/ko/llms.txt

Helm으로 앱, 백엔드, Yorkie와 필요한 데이터베이스를 포함한 전체 Wafflebase를 설치하세요. OAuth 앱은 필요 없습니다.

::: info 시작하기 전에
- Kubernetes 1.27 이상과 기본 StorageClass(`kubectl get storageclass`) 또는 values에 지정한 StorageClass가 필요합니다.
- Helm과 `kubectl`이 올바른 클러스터를 가리켜야 합니다. `kubectl config current-context`로 확인하세요.
- 스케줄링에 쓸 여유 메모리 약 1.3GiB와 볼륨 25GiB가 필요합니다. 파드에는 메모리 제한이 없어 더 많이 사용할 수 있습니다.
- Wafflebase 0.7.4 이상이 필요합니다. 이전 릴리스에는 이 차트용 이미지가 없습니다.
:::

## 설치하기 {#install}

1. 차트를 받으세요. 차트는 저장소 안에 있습니다.

   ```bash
   git clone --depth 1 --branch v0.7.5 https://github.com/wafflebase/wafflebase.git
   cd wafflebase
   ```

2. 전용 네임스페이스에 설치하세요.

   ```bash
   helm install wafflebase ./charts/wafflebase -n wafflebase --create-namespace
   ```

3. 백엔드가 준비될 때까지 기다리세요. 처음 시작할 때는 이미지를 다운로드하고 데이터베이스를 설정합니다.

   ```bash
   kubectl -n wafflebase rollout status deployment/wafflebase-backend --timeout=15m
   ```

4. 터널을 열고 계속 실행하세요.

   ```bash
   kubectl -n wafflebase port-forward svc/wafflebase-web 8080:80
   ```

5. 생성된 비밀번호를 읽으세요.

   ```bash
   kubectl -n wafflebase get secret wafflebase-secrets \
     -o jsonpath='{.data.admin-password}' | base64 -d; echo
   ```

6. `http://localhost:8080`을 열고 `admin@example.com`으로 로그인하세요.

이메일 주소를 직접 정하려면 처음 설치할 때 `--set admin.email=you@example.com`을 추가하세요. 팀원은 [워크스페이스 초대 링크](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md#sign-in-with-a-password)로 계정을 만듭니다.

이 페이지의 이름은 릴리스 이름이 `wafflebase`라고 가정합니다. 아래 설정은 `values.yaml` 파일에 넣고, 설치하고 업그레이드할 때마다 `-f values.yaml`로 전달하세요. 모든 설정은 차트의 [`values.yaml`](https://github.com/wafflebase/wafflebase/blob/main/charts/wafflebase/values.yaml)에 설명되어 있습니다.

## 인그레스와 TLS로 공개하기 {#expose-it-with-an-ingress-and-tls}

인그레스 컨트롤러, 컨트롤러를 가리키는 DNS 이름, Secret에 담긴 TLS 인증서(또는 cert-manager처럼 인증서를 만드는 도구)가 필요합니다.

1. 인그레스 컨트롤러의 파드가 실행되는 네트워크를 찾으세요.

   ```bash
   kubectl get pods -A -o wide | grep -i ingress
   ```

   파드가 `10.244.0.9`에 있으면 네트워크는 보통 `10.244.0.0/16`입니다. 클러스터에 따라 다릅니다.

2. `values.yaml`에 주소를 추가하세요.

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

3. [업그레이드](#upgrade) 명령으로 적용하세요.

- **`publicUrl`** 값은 사람들이 입력하는 주소와 정확히 같아야 합니다. 주소가 다르면 로그인에 실패합니다.
- **애너테이션**은 컨트롤러에 따라 다릅니다. 컨트롤러는 100MB 업로드를 허용하고 유휴 응답을 1분보다 훨씬 오래 유지해야 합니다. 채팅과 실시간 편집이 응답을 계속 열린 상태로 유지하기 때문입니다.
- **`web.trustedProxies`** 값으로 Wafflebase가 누구의 `X-Forwarded-For` 헤더를 믿을지 정합니다. 로그인 속도 제한은 방문자 주소별로 셉니다. 범위가 잘못되면 모든 방문자가 제한 하나를 함께 씁니다. 방문자가 접속하는 네트워크를 범위에 넣으면 방문자가 주소를 위조할 수 있습니다.
- **클러스터의 다른 파드**도 이 범위에 들어갑니다. 클러스터를 공유한다면 인그레스 컨트롤러만 Wafflebase에 접속하게 하세요. 정책을 적용하는 네트워크 플러그인이 필요합니다.

  ```yaml
  networkPolicy:
    enabled: true
    webFrom:
      - namespaceSelector:
          matchLabels:
            kubernetes.io/metadata.name: ingress-nginx
  ```

로드 밸런서나 자체 프록시를 쓰려면 인그레스를 끈 채로 `publicUrl`과 `web.service.type`을 설정하세요. 프록시를 쓸 때는 `web.trustedProxies`도 설정하세요.

## 외부 데이터베이스 사용하기 {#use-external-databases}

함께 제공되는 PostgreSQL, MongoDB, MinIO는 백업이 없는 단일 인스턴스입니다. 프로덕션에서는 관리형 서비스를 사용하세요. 처음 설치하기 전에 정하세요. 나중에 바꾸면 데이터가 옮겨지지 않습니다.

1. 주소를 담은 Secret을 만드세요.

   ```bash
   kubectl -n wafflebase create secret generic wafflebase-postgres-url \
     --from-literal=url='postgresql://user:password@pg.example.com:5432/wafflebase'
   kubectl -n wafflebase create secret generic wafflebase-mongo-url \
     --from-literal=url='mongodb://user:password@mongo.example.com:27017/?authSource=admin'
   kubectl -n wafflebase create secret generic wafflebase-s3 \
     --from-literal=access-key='...' --from-literal=secret-key='...'
   ```

2. 함께 제공되는 데이터베이스를 끄세요.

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

각각 독립적이므로 일부만 외부로 바꿀 수도 있습니다. URL에 넣는 비밀번호의 특수 문자는 퍼센트 인코딩하세요. PostgreSQL이 트랜잭션 모드 풀러 뒤에 있으면 `backend.extraEnv`에 [`CHAT_LISTEN_DATABASE_URL`](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md#backend-chat-and-push-notifications)도 설정하세요.

`admin.userIds: "1"`은 새 데이터베이스의 첫 계정을 관리자로 만듭니다. 이미 사용자가 있는 데이터베이스라면 올바른 사용자 ID를 설정하세요.

## 로그인 제공업체 추가하기 {#add-sign-in-providers}

콜백 주소는 `<publicUrl>/backend/auth/<provider>/callback`입니다.

1. 제공업체의 값으로 Secret을 만드세요.

   ```bash
   kubectl -n wafflebase create secret generic wafflebase-github \
     --from-literal=GITHUB_CLIENT_ID='...' \
     --from-literal=GITHUB_CLIENT_SECRET='...'
   ```

2. `values.yaml`에서 Secret을 참조하세요.

   ```yaml
   backend:
     extraEnvFrom:
       - secretRef:
           name: wafflebase-github
     extraEnv:
       - name: GITHUB_CALLBACK_URL
         value: https://office.example.com/backend/auth/github/callback
   ```

Google과 Apple도 같은 방법으로 추가합니다. 변수는 [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md)를 참고하세요. 차트가 직접 설정하는 변수를 제외하면 다른 [백엔드 변수](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md)도 여기에 넣을 수 있습니다. 비밀번호 계정을 끄려면 `localLogin: false`를 설정하세요.

직접 만든 Secret의 내용만 바뀌었다면 백엔드를 다시 시작하세요: `kubectl -n wafflebase rollout restart deployment/wafflebase-backend`.

## 시크릿 직접 관리하기 {#manage-the-secrets-yourself}

차트는 처음 설치할 때 시크릿을 생성해 `wafflebase-secrets` Secret에 저장하고, 업그레이드할 때마다 다시 읽습니다.

::: danger 위험
Argo CD와 `helm template | kubectl apply`는 클러스터를 읽지 않고 차트를 렌더링합니다. 매번 새 시크릿을 생성하므로 Wafflebase가 자기 데이터베이스에 접속하지 못하게 됩니다. 이런 도구를 쓴다면 Secret을 직접 만들고 `existingSecret`을 설정하세요. 필요한 키는 `values.yaml`에 나와 있습니다.
:::

## 업그레이드하기 {#upgrade}

1. 먼저 [백업](#back-up)하세요. 업그레이드하면 데이터베이스가 바뀔 수 있으며, 백업이 없으면 되돌릴 수 없습니다.
2. 저장소에서 새 릴리스를 체크아웃하세요.
3. 다음을 실행하세요.

   ```bash
   helm upgrade wafflebase ./charts/wafflebase -n wafflebase -f values.yaml
   ```

시크릿과 데이터는 유지되고, 새 백엔드가 시작되기 전에 데이터베이스 마이그레이션이 실행됩니다. Yorkie의 버전이나 설정이 바뀌었다면 Yorkie가 다시 시작되는 동안 실시간 편집 연결이 잠시 끊어집니다. 볼륨 크기는 업그레이드로 바꿀 수 없습니다. StorageClass가 허용하면 볼륨 클레임의 크기를 조정하세요.

## 백업하기 {#back-up}

다음을 함께 백업하세요. 각각 모든 문서의 일부를 담고 있습니다.

- **`wafflebase-secrets` Secret.** 없으면 데이터베이스 볼륨과 저장된 자격 증명을 읽을 수 없습니다.

  ```bash
  kubectl -n wafflebase get secret wafflebase-secrets -o yaml > wafflebase-secrets.yaml
  ```

- **PostgreSQL:** 계정, 워크스페이스, 문서 목록.

  ```bash
  kubectl -n wafflebase exec wafflebase-postgres-0 -- \
    pg_dump -U wafflebase -Fc wafflebase > postgres.dump
  ```

- **MongoDB:** 문서 콘텐츠.

  ```bash
  kubectl -n wafflebase exec wafflebase-mongo-0 -- sh -c \
    'mongodump --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' \
    > mongo.archive.gz
  ```

- **MinIO:** 업로드한 파일과 이미지. `kubectl -n wafflebase port-forward svc/wafflebase-minio 9000`을 실행한 다음 S3 클라이언트로 `wafflebase-files`와 `wafflebase-images` 버킷을 복사하세요. 액세스 키는 `wafflebase`이고 시크릿 키는 Secret의 `minio-password`입니다.

스토리지 드라이버가 볼륨 스냅샷을 지원하면 대신 볼륨 세 개의 스냅샷을 만들어도 됩니다. 외부 데이터베이스는 제공업체의 백업을 사용하세요.

## 비밀번호 재설정하기 {#reset-a-password}

```bash
kubectl -n wafflebase exec deployment/wafflebase-backend -c backend -- \
  node dist/auth/reset-local-password.js admin@example.com
```

새 비밀번호를 출력합니다. 나중에 `admin.password`를 바꿔도 효과가 없습니다.

## 제거하기 {#uninstall}

```bash
helm uninstall wafflebase -n wafflebase
```

데이터베이스 볼륨과 `wafflebase-secrets`는 남습니다. 같은 릴리스 이름과 네임스페이스로 다시 설치하면 모두 돌아옵니다.

모든 데이터를 영구 삭제하려면 다음도 실행하세요. 되돌릴 수 없습니다.

```bash
kubectl -n wafflebase delete pvc -l app.kubernetes.io/instance=wafflebase
kubectl -n wafflebase delete secret wafflebase-secrets
```

둘 다 삭제하거나 둘 다 남기세요. 볼륨은 만들 때의 비밀번호를 유지하므로 새 Secret으로는 기존 볼륨을 열 수 없습니다.

## 시작되지 않는 구성 요소가 있을 때 {#if-something-does-not-start}

파드를 살펴본 다음, 준비되지 않은 파드를 확인하세요.

```bash
kubectl -n wafflebase get pods
kubectl -n wafflebase describe pod <pod>
kubectl -n wafflebase logs deployment/wafflebase-backend --all-containers
```

- **데이터베이스 파드가 `Pending` 상태입니다:** 클러스터에 기본 StorageClass가 없거나 메모리가 부족합니다. `persistence.storageClass`를 설정하거나 `resources`를 낮추세요.
- **백엔드가 `Init`에 머뭅니다:** `migrate` 컨테이너가 PostgreSQL에 연결하지 못합니다. `-c migrate`로 로그를 읽으세요.
- **로그인이 거부됩니다:** 브라우저의 주소가 `publicUrl`이 아닙니다.

## 알려진 제한 사항 {#known-limitations}

- Yorkie는 인스턴스 하나로 실행되므로 다시 시작하는 동안 실시간 편집이 멈춥니다.
- 함께 제공되는 데이터베이스는 고가용성을 지원하지 않습니다.
- https가 없으면 `localhost`를 제외한 모든 주소에서 브라우저가 클립보드 일부 같은 기능을 끕니다.

## 관련 문서 {#related}

- [구성](https://wafflebase.io/docs/ko/developers/self-hosting/configuration.md): 모든 백엔드 변수를 확인합니다.
- [로그인 제공업체](https://wafflebase.io/docs/ko/developers/self-hosting/sign-in.md): GitHub, Google, Apple 로그인을 설정합니다.
- [문제 해결](https://wafflebase.io/docs/ko/developers/self-hosting/troubleshooting.md): 설치한 뒤 생기는 오류를 고칩니다.
