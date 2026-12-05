#!/usr/bin/env bash
# Clinic EZ Local Full-Stack Orchestrator (Docker Desktop + Local Web Frontends)
# Secret-safe: reads dev keys dynamically from ~/.config/clinicez/configuration.txt
# (with CLINICEZ_CONFIG_FILE / worktree fallbacks) and writes runtime env files strictly
# outside git under $CLINICEZ_LOCAL_ENV_DIR (chmod 600).
set -euo pipefail
export NO_PROXY="${NO_PROXY:+${NO_PROXY},}127.0.0.1,localhost"
export no_proxy="${NO_PROXY}"

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
ENV_DIR="${CLINICEZ_LOCAL_ENV_DIR:-/tmp/clinicez-local-stack}"
DOCKER_NET="${CLINICEZ_LOCAL_NETWORK:-v1-sync-api_default}"
PG_CONTAINER="clinicez-local-pg17"
MINIO_CONTAINER="clinicez-local-minio"
MAILPIT_CONTAINER="clinicez-local-mailpit"
HUB_CONTAINER="clinicez-local-interop-hub"
PORTAL_CONTAINER="clinicez-local-portal-api"
CLINIC_CONTAINER="clinicez-local-clinic-api"
PATIENT_CONTAINER="clinicez-local-patient-api"
MEDIA_CONTAINER="clinicez-local-media-broker"
COMMS_CONTAINER="clinicez-local-comms-api"

PG_USER="${CLINICEZ_LOCAL_PG_USER:-clinicez_local}"
PG_PASS="${CLINICEZ_LOCAL_PG_PASS:-clinicez_local_dev_password}"
PG_PORT="${CLINICEZ_LOCAL_PG_PORT:-5439}"
PG_VOL="v1-sync-api_clinicez_local_pg17_data"
MINIO_VOL="v1-sync-api_clinicez_local_minio_data"
CLINIC_STORAGE_VOL="v1-sync-api_clinicez_local_clinic_storage"
COMMS_STORAGE_VOL="v1-sync-api_clinicez_local_comms_storage"

MINIO_USER="${CLINICEZ_LOCAL_MINIO_USER:-clinicez_minio}"
MINIO_PASS="${CLINICEZ_LOCAL_MINIO_PASS:-clinicez_minio_local_pass}"
MINIO_ENDPOINT="http://${MINIO_CONTAINER}:9000"
MINIO_HOST_ENDPOINT="http://127.0.0.1:9000"
MINIO_BUCKET_PATIENT="${CLINICEZ_LOCAL_MINIO_BUCKET_PATIENT:-clinicez-patient-local}"
MINIO_BUCKET_CLINIC="${CLINICEZ_LOCAL_MINIO_BUCKET_CLINIC:-clinicez-clinic-local}"
MINIO_BUCKET_PORTAL="${CLINICEZ_LOCAL_MINIO_BUCKET_PORTAL:-clinicez-portal-local}"
MINIO_BUCKET_COMMS="${CLINICEZ_LOCAL_MINIO_BUCKET_COMMS:-clinicez-comms-local}"

find_config_file() {
  if [[ -n "${CLINICEZ_CONFIG_FILE:-}" && -f "${CLINICEZ_CONFIG_FILE}" ]]; then
    echo "${CLINICEZ_CONFIG_FILE}"
    return 0
  fi
  local home_cfg="${XDG_CONFIG_HOME:-${HOME}/.config}/clinicez/configuration.txt"
  if [[ -f "${home_cfg}" ]]; then
    echo "${home_cfg}"
    return 0
  fi
  if [[ -f "${REPO_ROOT}/configuration.txt" ]]; then
    echo "${REPO_ROOT}/configuration.txt"
    return 0
  fi
  # Fallback to main worktree if invoked inside a secondary git worktree
  local wt
  while IFS= read -r wt; do
    if [[ -f "${wt}/configuration.txt" ]]; then
      echo "${wt}/configuration.txt"
      return 0
    fi
  done < <(git -C "${REPO_ROOT}" worktree list --porcelain 2>/dev/null | awk '/^worktree /{print substr($0,10)}')
  return 1
}

read_cfg_key() {
  local key="$1"
  local cfg_file="$2"
  [[ -n "${cfg_file}" && -f "${cfg_file}" ]] || return 0
  python3 - "$key" "$cfg_file" <<'PY'
import re, sys
key, path = sys.argv[1], sys.argv[2]
pat = re.compile(r"^\s*(?:export\s+)?" + re.escape(key) + r"\s*[:=]\s*(.*)$")
with open(path, "r", encoding="utf-8", errors="ignore") as f:
    for line in f:
        m = pat.match(line)
        if m:
            val = m.group(1).strip()
            if (len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"')):
                val = val[1:-1]
            if val:
                print(val)
                break
PY
}

read_clerk_pk() {
  local cfg_file="${1:-}"
  local pk=""
  if [[ -n "${VITE_CLERK_PUBLISHABLE_KEY:-}" ]]; then
    echo "${VITE_CLERK_PUBLISHABLE_KEY}"
    return 0
  fi
  if [[ -n "${cfg_file}" ]]; then
    pk="$(read_cfg_key "VITE_CLERK_PUBLISHABLE_KEY" "${cfg_file}")"
    [[ -z "$pk" ]] && pk="$(read_cfg_key "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY" "${cfg_file}")"
    [[ -z "$pk" ]] && pk="$(read_cfg_key "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY" "${cfg_file}")"
  fi
  if [[ -z "$pk" ]]; then
    local wt
    while IFS= read -r wt; do
      for candidate in \
        "${wt}/apps/admin-web/.env.local" \
        "${wt}/apps/portal-web/.env.local" \
        "${wt}/apps/patient-app/.env.local"; do
        if [[ -f "$candidate" ]]; then
          pk="$(grep -E '^(VITE|NEXT_PUBLIC|EXPO_PUBLIC)_CLERK_PUBLISHABLE_KEY=' "$candidate" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"' | tr -d "'" || true)"
          [[ -n "$pk" ]] && break 2
        fi
      done
    done < <(git -C "${REPO_ROOT}" worktree list --porcelain 2>/dev/null | awk '/^worktree /{print substr($0,10)}')
  fi
  echo "$pk"
}

ensure_network() {
  if ! docker network inspect "${DOCKER_NET}" >/dev/null 2>&1; then
    docker network create "${DOCKER_NET}" >/dev/null
    echo "Created Docker network: ${DOCKER_NET}"
  fi
}

generate_env_files() {
  mkdir -p "${ENV_DIR}"
  chmod 700 "${ENV_DIR}"
  local cfg_file=""
  cfg_file="$(find_config_file || true)"

  local clerk_sk clerk_auth lic_priv lic_pub claim_key xendit_sk xendit_cb
  local clinic_jwt clinic_enc clinic_doc
  local portal_hub_id portal_hub_sec clinic_hub_id clinic_hub_sec patient_hub_id patient_hub_sec media_hub_id media_hub_sec
  local livekit_url livekit_api_key livekit_api_secret

  clerk_sk="${PORTAL_CLERK_SECRET_KEY:-$(read_cfg_key "PORTAL_CLERK_SECRET_KEY" "${cfg_file}")}"
  [[ -z "$clerk_sk" ]] && clerk_sk="$(read_cfg_key "CLERK_SECRET_KEY" "${cfg_file}")"
  clerk_auth="${PATIENT_CLERK_AUTHORITY:-$(read_cfg_key "PATIENT_CLERK_AUTHORITY" "${cfg_file}")}"
  lic_priv="${FACILITY_LICENSE_PRIVATE_KEY:-$(read_cfg_key "FACILITY_LICENSE_PRIVATE_KEY" "${cfg_file}")}"
  lic_pub="${FACILITY_LICENSE_PUBLIC_KEY:-$(read_cfg_key "FACILITY_LICENSE_PUBLIC_KEY" "${cfg_file}")}"
  claim_key="${CLAIM_TOKEN_SIGNING_KEY:-$(read_cfg_key "CLAIM_TOKEN_SIGNING_KEY" "${cfg_file}")}"
  [[ -z "$claim_key" ]] && claim_key="local-dev-claim-token-signing-key-32bytes-minimum-2026"
  xendit_sk="${PORTAL_XENDIT_SECRET_KEY:-$(read_cfg_key "PORTAL_XENDIT_SECRET_KEY" "${cfg_file}")}"
  [[ -z "$xendit_sk" ]] && xendit_sk="xnd_development_local_placeholder"
  xendit_cb="${PORTAL_XENDIT_CALLBACK_TOKEN:-$(read_cfg_key "PORTAL_XENDIT_CALLBACK_TOKEN" "${cfg_file}")}"
  [[ -z "$xendit_cb" ]] && xendit_cb="local-dev-xendit-callback-token"

  clinic_jwt="${CLINIC_JWT_SIGNING_KEY:-$(read_cfg_key "CLINIC_JWT_SIGNING_KEY" "${cfg_file}")}"
  [[ -z "$clinic_jwt" ]] && clinic_jwt="local-dev-clinic-jwt-signing-key-at-least-32-chars-2026"
  clinic_enc="${CLINIC_ENCRYPTION_MASTER_SECRET:-$(read_cfg_key "CLINIC_ENCRYPTION_MASTER_SECRET" "${cfg_file}")}"
  [[ -z "$clinic_enc" ]] && clinic_enc="local-dev-clinic-encryption-master-secret-32chars-2026"
  clinic_doc="${CLINIC_DOCUMENT_SIGNING_KEY:-$(read_cfg_key "CLINIC_DOCUMENT_SIGNING_KEY" "${cfg_file}")}"
  [[ -z "$clinic_doc" ]] && clinic_doc="local-dev-clinic-doc-signing-key-32chars-minimum-2026"

  # Local Docker interop-hub bootstraps dev-{portal,clinic,patient} with dev-*-secret from
  # appsettings.Development.json; never pull remote VPS hub secrets from configuration.txt.
  portal_hub_id="${LOCAL_PORTAL_HUB_CLIENT_ID:-dev-portal}"
  portal_hub_sec="${LOCAL_PORTAL_HUB_CLIENT_SECRET:-dev-portal-secret}"

  clinic_hub_id="${LOCAL_CLINIC_HUB_CLIENT_ID:-dev-clinic}"
  clinic_hub_sec="${LOCAL_CLINIC_HUB_CLIENT_SECRET:-dev-clinic-secret}"

  patient_hub_id="${LOCAL_PATIENT_HUB_CLIENT_ID:-dev-patient}"
  patient_hub_sec="${LOCAL_PATIENT_HUB_CLIENT_SECRET:-dev-patient-secret}"

  media_hub_id="${LOCAL_MEDIA_HUB_CLIENT_ID:-dev-media}"
  media_hub_sec="${LOCAL_MEDIA_HUB_CLIENT_SECRET:-dev-media-secret}"

  comms_hub_id="${LOCAL_COMMS_HUB_CLIENT_ID:-dev-comms}"
  comms_hub_sec="${LOCAL_COMMS_HUB_CLIENT_SECRET:-dev-comms-secret}"

  # Persistent local ECDSA P-256 signing keypair for dev-clinic (used by /api/v1/comms/ticket & verified via interop-hub)
  local clinic_priv_pem="${ENV_DIR}/dev-clinic-ecdsa.priv.pem"
  local clinic_pub_pem="${ENV_DIR}/dev-clinic-ecdsa.pub.pem"
  if [[ ! -f "${clinic_priv_pem}" || ! -f "${clinic_pub_pem}" ]]; then
    openssl ecparam -name prime256v1 -genkey -noout -out "${clinic_priv_pem}" >/dev/null 2>&1
    openssl ec -in "${clinic_priv_pem}" -pubout -out "${clinic_pub_pem}" >/dev/null 2>&1
    chmod 600 "${clinic_priv_pem}" "${clinic_pub_pem}"
  fi
  local clinic_priv_b64 clinic_pub_b64
  clinic_priv_b64="$(base64 < "${clinic_priv_pem}" | tr -d '\n')"
  clinic_pub_b64="$(base64 < "${clinic_pub_pem}" | tr -d '\n')"

  livekit_url="${LIVEKIT_URL:-$(read_cfg_key "LIVEKIT_URL" "${cfg_file}")}"
  livekit_api_key="${LIVEKIT_API_KEY:-$(read_cfg_key "LIVEKIT_API_KEY" "${cfg_file}")}"
  livekit_api_secret="${LIVEKIT_API_SECRET:-$(read_cfg_key "LIVEKIT_API_SECRET" "${cfg_file}")}"

  cat > "${ENV_DIR}/interop-hub.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ-INTEROP_DB;Username=${PG_USER};Password=${PG_PASS}
Hub__Database__AutoMigrate=true
Hub__Signing__Required=false
Hub__Auth__MinBootstrapSecretLength=8
Hub__Bootstrap__Clients__0__ClientId=${clinic_hub_id}
Hub__Bootstrap__Clients__0__Secret=${clinic_hub_sec}
Hub__Bootstrap__Clients__0__CellId=cloud
Hub__Bootstrap__Clients__0__Service=clinic
Hub__Bootstrap__Clients__0__Kind=CloudService
Hub__Bootstrap__Clients__0__PublicKey=${clinic_pub_b64}
Hub__Bootstrap__Clients__7__ClientId=${media_hub_id}
Hub__Bootstrap__Clients__7__Secret=${media_hub_sec}
Hub__Bootstrap__Clients__7__CellId=cloud
Hub__Bootstrap__Clients__7__Service=media
Hub__Bootstrap__Clients__7__Kind=PlatformService
Hub__Bootstrap__Clients__8__ClientId=${comms_hub_id}
Hub__Bootstrap__Clients__8__Secret=${comms_hub_sec}
Hub__Bootstrap__Clients__8__CellId=cloud
Hub__Bootstrap__Clients__8__Service=comms
Hub__Bootstrap__Clients__8__Kind=CloudService
EOF

  cat > "${ENV_DIR}/portal-api.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ-PORTAL_DB;Username=${PG_USER};Password=${PG_PASS}
FrontendBaseUrl=http://localhost:3000
AdminBaseUrl=http://localhost:3001
Hub__PublicUrl=http://localhost:5290
Services__PatientApiUrl=http://${PATIENT_CONTAINER}:8080
Smtp__Mode=Smtp
Hangfire__DashboardPassword=devlocal
Clerk__Authority=${clerk_auth}
Clerk__SecretKey=${clerk_sk}
FacilityLicense__PrivateKeyPem=${lic_priv}
FacilityLicense__PublicKeyPem=${lic_pub}
ClaimToken__SigningKey=${claim_key}
Xendit__SecretKey=${xendit_sk}
Xendit__CallbackToken=${xendit_cb}
LIVEKIT_URL=${livekit_url}
LIVEKIT_API_KEY=${livekit_api_key}
LIVEKIT_API_SECRET=${livekit_api_secret}
Messaging__Transport=Hub
Messaging__HubUrl=http://${HUB_CONTAINER}:8080
Messaging__Service=portal
Messaging__ClientId=${portal_hub_id}
Messaging__ClientSecret=${portal_hub_sec}
R2__ServiceUrl=${MINIO_ENDPOINT}
R2__BucketName=${MINIO_BUCKET_PORTAL}
R2__AccessKeyId=${MINIO_USER}
R2__SecretAccessKey=${MINIO_PASS}
R2__Region=us-east-1
R2__PublicUrl=${MINIO_HOST_ENDPOINT}/${MINIO_BUCKET_PORTAL}
EOF

  cat > "${ENV_DIR}/clinic-api.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ-CLINIC_DB;Username=${PG_USER};Password=${PG_PASS}
ClinicApp__BaseUrl=http://localhost:8081
Clinic__PortalBaseUrl=http://localhost:3000
Verification__BaseUrl=http://localhost:3000
Facility__BaseDomain=localhost
Cors__AllowAnyOrigin=true
Hangfire__DashboardPassword=devlocal
Jwt__SigningKey=${clinic_jwt}
ClinicEncryption__MasterSecret=${clinic_enc}
Documents__SigningKey=${clinic_doc}
FacilityLicense__PublicKeyPem=${lic_pub}
Storage__Provider=S3
Storage__EnableLocalFallback=true
Storage__BasePath=/tmp/clinicez-clinic-storage
S3__ServiceUrl=${MINIO_ENDPOINT}
S3__BucketName=${MINIO_BUCKET_CLINIC}
S3__AccessKeyId=${MINIO_USER}
S3__SecretAccessKey=${MINIO_PASS}
S3__Region=us-east-1
S3__ForcePathStyle=true
Messaging__Transport=Hub
Messaging__HubUrl=http://${HUB_CONTAINER}:8080
Messaging__Service=clinic
Messaging__ClientId=${clinic_hub_id}
Messaging__ClientSecret=${clinic_hub_sec}
Messaging__SigningKey=${clinic_priv_b64}
EOF

  cat > "${ENV_DIR}/patient-api.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ-PATIENT_DB;Username=${PG_USER};Password=${PG_PASS}
Facility__BaseDomain=localhost
Clerk__Authority=${clerk_auth}
LIVEKIT_URL=${livekit_url}
R2__ServiceUrl=${MINIO_ENDPOINT}
R2__BucketName=${MINIO_BUCKET_PATIENT}
R2__AccessKeyId=${MINIO_USER}
R2__SecretAccessKey=${MINIO_PASS}
R2__Region=us-east-1
R2__PublicUrl=${MINIO_HOST_ENDPOINT}/${MINIO_BUCKET_PATIENT}
Messaging__Transport=Hub
Messaging__HubUrl=http://${HUB_CONTAINER}:8080
Messaging__Service=patient
Messaging__ClientId=${patient_hub_id}
Messaging__ClientSecret=${patient_hub_sec}
EOF

  cat > "${ENV_DIR}/media-broker.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ_MEDIA_DB;Username=${PG_USER};Password=${PG_PASS}
DbSchema=media
MediaBroker__AutoMigrate=true
MediaBroker__AutoProvisionDefaultEntitlement=true
MediaMetering__AutoProvisionDefaultEntitlement=true
LIVEKIT_URL=${livekit_url}
LIVEKIT_API_KEY=${livekit_api_key}
LIVEKIT_API_SECRET=${livekit_api_secret}
Messaging__Transport=Hub
Messaging__HubUrl=http://${HUB_CONTAINER}:8080
Messaging__Service=media
Messaging__ClientId=${media_hub_id}
Messaging__ClientSecret=${media_hub_sec}
EOF

  cat > "${ENV_DIR}/comms-api.local.env" <<EOF
ASPNETCORE_ENVIRONMENT=Development
ASPNETCORE_URLS=http://+:8080
ConnectionStrings__DefaultConnection=Host=${PG_CONTAINER};Port=5432;Database=CLINICEZ_COMMS_DB;Username=${PG_USER};Password=${PG_PASS}
DbSchema=comms
ClinicEncryption__MasterSecret=${clinic_enc}
Storage__Provider=S3
Storage__EnableLocalFallback=true
Storage__BasePath=/tmp/clinicez-comms-storage
S3__ServiceUrl=${MINIO_ENDPOINT}
S3__BucketName=${MINIO_BUCKET_COMMS}
S3__AccessKeyId=${MINIO_USER}
S3__SecretAccessKey=${MINIO_PASS}
S3__Region=us-east-1
S3__ForcePathStyle=true
Messaging__Transport=Hub
Messaging__HubUrl=http://${HUB_CONTAINER}:8080
Messaging__Service=comms
Messaging__ClientId=${comms_hub_id}
Messaging__ClientSecret=${comms_hub_sec}
EOF

  chmod 600 "${ENV_DIR}"/*.local.env
  echo "Generated secret-safe local env files in ${ENV_DIR} (source: ${cfg_file:-defaults})"
}

ensure_local_databases() {
  local db
  for db in \
    "CLINICEZ-CLINIC_DB" \
    "CLINICEZ-PATIENT_DB" \
    "CLINICEZ-PORTAL_DB" \
    "CLINICEZ-INTEROP_DB" \
    "CLINICEZ-V1_SYNC_DB" \
    "CLINICEZ_MEDIA_DB" \
    "CLINICEZ_COMMS_DB"; do
    if ! docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = '${db}'" | grep -q 1; then
      docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -c "CREATE DATABASE \"${db}\";" >/dev/null
      echo "Created local database: ${db}"
    fi
  done

  for db in \
    "CLINICEZ-CLINIC_DB" \
    "CLINICEZ-PATIENT_DB" \
    "CLINICEZ-PORTAL_DB" \
    "CLINICEZ-INTEROP_DB" \
    "CLINICEZ-V1_SYNC_DB"; do
    docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d "${db}" -c 'CREATE EXTENSION IF NOT EXISTS vector;' >/dev/null 2>&1 || true
  done
}

ensure_minio_buckets() {
  local ready=0
  for i in $(seq 1 30); do
    local code
    code="$(curl --noproxy '127.0.0.1,localhost' -s -o /dev/null -w '%{http_code}' "${MINIO_HOST_ENDPOINT}/minio/health/live" || echo 000)"
    if [[ "$code" == "200" ]]; then
      ready=1
      break
    fi
    sleep 1
  done
  if [[ "$ready" != "1" ]]; then
    echo "MinIO did not become healthy at ${MINIO_HOST_ENDPOINT}/minio/health/live" >&2
    return 1
  fi

  MINIO_ACCESS_KEY="${MINIO_USER}" \
  MINIO_SECRET_KEY="${MINIO_PASS}" \
  python3 - \
    "${MINIO_HOST_ENDPOINT}" \
    "${MINIO_BUCKET_PATIENT}" \
    "${MINIO_BUCKET_CLINIC}" \
    "${MINIO_BUCKET_PORTAL}" \
    "${MINIO_BUCKET_COMMS}" <<'PY'
import datetime
import hashlib
import hmac
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

endpoint = sys.argv[1].rstrip("/")
buckets = sys.argv[2:]
access_key = os.environ["MINIO_ACCESS_KEY"]
secret_key = os.environ["MINIO_SECRET_KEY"]
parsed = urllib.parse.urlparse(endpoint)
host = parsed.netloc
region = "us-east-1"
service = "s3"

def sign(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

def s3_request(method: str, bucket: str):
    now = datetime.datetime.now(datetime.timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    datestamp = now.strftime("%Y%m%d")
    payload_hash = hashlib.sha256(b"").hexdigest()
    canonical_uri = f"/{bucket}"
    canonical_headers = f"host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    signed_headers = "host;x-amz-content-sha256;x-amz-date"
    canonical_request = (
        f"{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    )
    algorithm = "AWS4-HMAC-SHA256"
    credential_scope = f"{datestamp}/{region}/{service}/aws4_request"
    string_to_sign = (
        f"{algorithm}\n{amz_date}\n{credential_scope}\n"
        f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
    )
    k_date = sign(("AWS4" + secret_key).encode("utf-8"), datestamp)
    k_region = sign(k_date, region)
    k_service = sign(k_region, service)
    k_signing = sign(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    auth = (
        f"{algorithm} Credential={access_key}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    headers = {
        "Host": host,
        "x-amz-date": amz_date,
        "x-amz-content-sha256": payload_hash,
        "Authorization": auth,
    }
    data = b"" if method == "PUT" else None
    req = urllib.request.Request(f"{endpoint}{canonical_uri}", data=data, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=10) as resp:
        return resp.status

for bucket in buckets:
    status_label = "verified"
    try:
        code = s3_request("PUT", bucket)
        if code == 200:
            status_label = "created"
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        if exc.code == 409 and ("BucketAlreadyOwnedByYou" in body or "BucketAlreadyExists" in body):
            status_label = "exists"
        else:
            print(f"Failed creating MinIO bucket '{bucket}': HTTP {exc.code}", file=sys.stderr)
            sys.exit(1)

    try:
        head_code = s3_request("HEAD", bucket)
    except urllib.error.HTTPError as exc:
        print(f"Failed verifying MinIO bucket '{bucket}': HTTP {exc.code}", file=sys.stderr)
        sys.exit(1)
    if head_code != 200:
        print(f"Unexpected HEAD status for MinIO bucket '{bucket}': HTTP {head_code}", file=sys.stderr)
        sys.exit(1)
    print(f"MinIO bucket {status_label}: {bucket}")
PY
}

start_infra() {
  ensure_network

  if ! docker ps --format '{{.Names}}' | grep -qx "${PG_CONTAINER}"; then
    if docker ps -a --format '{{.Names}}' | grep -qx "${PG_CONTAINER}"; then
      docker start "${PG_CONTAINER}" >/dev/null
    else
      docker run -d --name "${PG_CONTAINER}" --network "${DOCKER_NET}" \
        -p "127.0.0.1:${PG_PORT}:5432" \
        -e "POSTGRES_USER=${PG_USER}" \
        -e "POSTGRES_PASSWORD=${PG_PASS}" \
        -e "POSTGRES_DB=postgres" \
        -v "${PG_VOL}:/var/lib/postgresql/data" \
        -v "${REPO_ROOT}/deploy/v1-sync-api/init-local-dbs.sql:/docker-entrypoint-initdb.d/01-init-local-dbs.sql:ro" \
        pgvector/pgvector:pg17 >/dev/null
    fi
    echo "Started ${PG_CONTAINER} on 127.0.0.1:${PG_PORT}"
  fi

  for i in $(seq 1 30); do
    if docker exec "${PG_CONTAINER}" pg_isready -U "${PG_USER}" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  ensure_local_databases

  if ! docker ps --format '{{.Names}}' | grep -qx "${MINIO_CONTAINER}"; then
    if docker ps -a --format '{{.Names}}' | grep -qx "${MINIO_CONTAINER}"; then
      docker start "${MINIO_CONTAINER}" >/dev/null
    else
      docker run -d --name "${MINIO_CONTAINER}" --network "${DOCKER_NET}" \
        -p 127.0.0.1:9000:9000 -p 127.0.0.1:9001:9001 \
        -e "MINIO_ROOT_USER=${MINIO_USER}" \
        -e "MINIO_ROOT_PASSWORD=${MINIO_PASS}" \
        -v "${MINIO_VOL}:/data" \
        ghcr.io/coollabsio/minio:latest server /data --console-address :9001 >/dev/null
    fi
    echo "Started ${MINIO_CONTAINER} on 127.0.0.1:9000-9001"
  fi
  ensure_minio_buckets

  if ! docker ps --format '{{.Names}}' | grep -qx "${MAILPIT_CONTAINER}"; then
    if docker ps -a --format '{{.Names}}' | grep -qx "${MAILPIT_CONTAINER}"; then
      docker start "${MAILPIT_CONTAINER}" >/dev/null
    else
      docker run -d --name "${MAILPIT_CONTAINER}" --network "${DOCKER_NET}" \
        -p 127.0.0.1:8025:8025 -p 127.0.0.1:2525:2525 \
        -e MP_SMTP_BIND_ADDR=0.0.0.0:2525 \
        axllent/mailpit:latest >/dev/null
    fi
    echo "Started ${MAILPIT_CONTAINER} (UI http://127.0.0.1:8025, SMTP :2525)"
  fi
}

build_service_image() {
  local svc="$1"
  case "$svc" in
    interop-hub) docker build -f "${REPO_ROOT}/services/interop-hub/Dockerfile" -t clinicez-local-interop-hub:latest "${REPO_ROOT}" ;;
    portal-api)  docker build -f "${REPO_ROOT}/services/portal-api/Dockerfile" -t clinicez-local-portal-api:latest "${REPO_ROOT}" ;;
    clinic-api)   docker build -f "${REPO_ROOT}/services/clinic-api/Dockerfile" -t clinicez-local-clinic-api:latest "${REPO_ROOT}" ;;
    patient-api)  docker build -f "${REPO_ROOT}/services/patient-api/Dockerfile" -t clinicez-local-patient-api:latest "${REPO_ROOT}" ;;
    media-broker) docker build -f "${REPO_ROOT}/services/media-broker/Dockerfile" -t clinicez-local-media-broker:latest "${REPO_ROOT}" ;;
    comms-api)    docker build -f "${REPO_ROOT}/services/comms-api/Dockerfile" -t clinicez-local-comms-api:latest "${REPO_ROOT}" ;;
    *) echo "Unknown service: $svc (expected interop-hub|portal-api|clinic-api|patient-api|media-broker|comms-api)" >&2; exit 1 ;;
  esac
}

recreate_service_container() {
  local svc="$1"
  local cname image port env_file
  case "$svc" in
    interop-hub)  cname="${HUB_CONTAINER}";     image="clinicez-local-interop-hub:latest";  port="5290"; env_file="${ENV_DIR}/interop-hub.local.env" ;;
    portal-api)   cname="${PORTAL_CONTAINER}";  image="clinicez-local-portal-api:latest";   port="5000"; env_file="${ENV_DIR}/portal-api.local.env" ;;
    clinic-api)   cname="${CLINIC_CONTAINER}";  image="clinicez-local-clinic-api:latest";   port="5245"; env_file="${ENV_DIR}/clinic-api.local.env" ;;
    patient-api)  cname="${PATIENT_CONTAINER}"; image="clinicez-local-patient-api:latest";  port="5100"; env_file="${ENV_DIR}/patient-api.local.env" ;;
    media-broker) cname="${MEDIA_CONTAINER}";   image="clinicez-local-media-broker:latest"; port="5260"; env_file="${ENV_DIR}/media-broker.local.env" ;;
    comms-api)    cname="${COMMS_CONTAINER}";   image="clinicez-local-comms-api:latest";    port="5270"; env_file="${ENV_DIR}/comms-api.local.env" ;;
    *) echo "Unknown service: $svc" >&2; exit 1 ;;
  esac

  if [[ "$svc" == "comms-api" ]]; then
    docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -tc "SELECT 1 FROM pg_database WHERE datname = 'CLINICEZ_COMMS_DB'" | grep -q 1 \
      || docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d postgres -c 'CREATE DATABASE "CLINICEZ_COMMS_DB";' >/dev/null
  fi

  if ! docker image inspect "${image}" >/dev/null 2>&1; then
    echo "Image ${image} not found locally; building..."
    build_service_image "${svc}"
  fi

  docker rm -f "${cname}" >/dev/null 2>&1 || true
  local extra_args=()
  if [[ "$svc" == "clinic-api" ]]; then
    extra_args+=(-v "${CLINIC_STORAGE_VOL}:/tmp/clinicez-clinic-storage")
  elif [[ "$svc" == "comms-api" ]]; then
    extra_args+=(-v "${COMMS_STORAGE_VOL}:/tmp/clinicez-comms-storage")
  fi
  docker run -d --name "${cname}" --network "${DOCKER_NET}" \
    -p "127.0.0.1:${port}:8080" \
    --env-file "${env_file}" \
    ${extra_args[@]+"${extra_args[@]}"} \
    "${image}" >/dev/null
  echo "Started ${cname} -> http://127.0.0.1:${port}"
}

configure_mailpit_in_portal_db() {
  docker exec "${PG_CONTAINER}" psql -U "${PG_USER}" -d "CLINICEZ-PORTAL_DB" -v ON_ERROR_STOP=0 -q <<'SQL' >/dev/null 2>&1 || true
UPDATE "SystemSettings" SET "Value" = 'clinicez-local-mailpit', "UpdatedAt" = NOW(), "UpdatedBy" = 'local-stack' WHERE "Key" = 'Mailer:SmtpHost';
UPDATE "SystemSettings" SET "Value" = '2525', "UpdatedAt" = NOW(), "UpdatedBy" = 'local-stack' WHERE "Key" = 'Mailer:SmtpPort';
UPDATE "SystemSettings" SET "Value" = 'Auto', "UpdatedAt" = NOW(), "UpdatedBy" = 'local-stack' WHERE "Key" = 'Mailer:SmtpSecurity';
SQL
}

wait_healthy() {
  local svc="$1" url="$2"
  for i in $(seq 1 30); do
    local code
    code="$(curl --noproxy '127.0.0.1,localhost' -s -o /dev/null -w '%{http_code}' "$url" || echo 000)"
    if [[ "$code" == "200" ]]; then
      printf "  %-14s %s -> HTTP %s\n" "$svc" "$url" "$code"
      return 0
    fi
    sleep 1
  done
  printf "  %-14s %s -> FAILED (not 200 after 30s)\n" "$svc" "$url" >&2
  return 1
}

cmd_health() {
  echo "=== Local Stack Health ==="
  for entry in \
    "interop-hub|http://127.0.0.1:5290/health" \
    "portal-api|http://127.0.0.1:5000/api/v1/contact/info" \
    "clinic-api|http://127.0.0.1:5245/health" \
    "patient-api|http://127.0.0.1:5100/api/v1/directory/search?q=health" \
    "media-broker|http://127.0.0.1:5260/health" \
    "comms-api|http://127.0.0.1:5270/health" \
    "minio|http://127.0.0.1:9000/minio/health/live" \
    "mailpit|http://127.0.0.1:8025/api/v1/info" \
    "portal-web|http://127.0.0.1:3000/verify/practitioner" \
    "admin-web|http://127.0.0.1:3001/" \
    "clinic-app|http://127.0.0.1:8081/" \
    "patient-app|http://127.0.0.1:8082/"; do
    IFS='|' read -r name url <<< "$entry"
    code="$(curl --noproxy '127.0.0.1,localhost' -s -o /dev/null -w '%{http_code}' --max-time 3 "$url" || echo 000)"
    printf "  %-14s %-45s HTTP %s\n" "$name" "$url" "$code"
  done
}

cmd_status() {
  echo "=== Docker Containers ==="
  docker ps -a --filter "name=clinicez-local-" --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
  echo ""
  echo "=== Local Frontend Port Listeners (3000, 3001, 8081, 8082) ==="
  lsof -iTCP:3000,3001,8081,8082 -sTCP:LISTEN -n -P 2>/dev/null || echo "  (none listening)"
  echo ""
  cmd_health
}

cmd_up() {
  start_infra
  generate_env_files
  recreate_service_container interop-hub
  wait_healthy interop-hub "http://127.0.0.1:5290/health"
  recreate_service_container portal-api
  recreate_service_container clinic-api
  recreate_service_container patient-api
  recreate_service_container media-broker
  recreate_service_container comms-api
  wait_healthy portal-api   "http://127.0.0.1:5000/api/v1/contact/info"
  wait_healthy clinic-api   "http://127.0.0.1:5245/health"
  wait_healthy patient-api  "http://127.0.0.1:5100/api/v1/directory/search?q=health"
  wait_healthy media-broker "http://127.0.0.1:5260/health"
  wait_healthy comms-api    "http://127.0.0.1:5270/health"
  configure_mailpit_in_portal_db
  echo "Backend stack is healthy and Portal API mailer is pointed at Mailpit (clinicez-local-mailpit:2525)."
}

cmd_rebuild() {
  shift || true
  local targets=("$@")
  if [[ ${#targets[@]} -eq 0 || "${targets[0]}" == "all" ]]; then
    targets=(interop-hub portal-api clinic-api patient-api media-broker comms-api)
  fi
  start_infra
  generate_env_files
  for svc in "${targets[@]}"; do
    echo "=== Building ${svc} ==="
    build_service_image "${svc}"
    recreate_service_container "${svc}"
  done
  for svc in "${targets[@]}"; do
    case "$svc" in
      interop-hub)  wait_healthy interop-hub  "http://127.0.0.1:5290/health" ;;
      portal-api)   wait_healthy portal-api   "http://127.0.0.1:5000/api/v1/contact/info"; configure_mailpit_in_portal_db ;;
      clinic-api)   wait_healthy clinic-api   "http://127.0.0.1:5245/health" ;;
      patient-api)  wait_healthy patient-api  "http://127.0.0.1:5100/api/v1/directory/search?q=health" ;;
      media-broker) wait_healthy media-broker "http://127.0.0.1:5260/health" ;;
      comms-api)    wait_healthy comms-api    "http://127.0.0.1:5270/health" ;;
    esac
  done
}

cmd_start_frontend() {
  local app="${2:-}"
  local cfg_file=""
  cfg_file="$(find_config_file || true)"
  local pk sk clear_flag=""
  pk="$(read_clerk_pk "${cfg_file}")"
  sk="${CLERK_SECRET_KEY:-$(read_cfg_key "PORTAL_CLERK_SECRET_KEY" "${cfg_file}")}"
  [[ -z "$sk" ]] && sk="$(read_cfg_key "CLERK_SECRET_KEY" "${cfg_file}")"
  [[ "${EXPO_CLEAR:-0}" == "1" ]] && clear_flag="--clear"

  case "$app" in
    portal-web)
      cd "${REPO_ROOT}/apps/portal-web"
      exec env \
        NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1 \
        NEXT_PUBLIC_PORTAL_API_URL=http://localhost:5000/api/v1 \
        PORTAL_API_URL=http://localhost:5000/api/v1 \
        NEXT_PUBLIC_PATIENT_API_URL=http://localhost:5100/api/v1 \
        NEXT_PUBLIC_BASE_DOMAIN= \
        NEXT_PUBLIC_PORTAL_URL=http://localhost:3000 \
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY="${pk}" \
        CLERK_SECRET_KEY="${sk}" \
        NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in \
        NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up \
        NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL=/sync-auth \
        NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL=/sync-auth \
        bun run dev -- -p 3000
      ;;
    admin-web)
      cd "${REPO_ROOT}/apps/admin-web"
      exec env \
        VITE_PORTAL_API_URL=http://localhost:5000/api/v1 \
        VITE_CLERK_PUBLISHABLE_KEY="${pk}" \
        bun run dev -- --port 3001 --host 127.0.0.1
      ;;
    clinic-app)
      cd "${REPO_ROOT}/apps/clinic-app"
      exec env \
        EXPO_PUBLIC_CLINIC_API_URL=http://localhost:5245/api/v1 \
        EXPO_PUBLIC_COMMS_API_URL=http://localhost:5270 \
        EXPO_PUBLIC_ENABLE_COMMS=true \
        EXPO_PUBLIC_BASE_DOMAIN=localhost \
        EXPO_PUBLIC_PORTAL_URL=http://localhost:3000 \
        EXPO_PUBLIC_SERVICE_SUBDOMAIN=clinic \
        EXPO_PUBLIC_SERVICE_SUBDOMAINS=clinic,lab,pharmacy,org \
        bunx expo start --web --port 8081 ${clear_flag} --non-interactive
      ;;
    patient-app)
      cd "${REPO_ROOT}/apps/patient-app"
      exec env \
        EXPO_PUBLIC_API_URL=http://localhost:5100/api/v1 \
        EXPO_PUBLIC_PORTAL_URL=http://localhost:3000 \
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY="${pk}" \
        APP_VARIANT=development \
        bunx expo start --web --port 8082 ${clear_flag} --non-interactive
      ;;
    *)
      echo "Usage: $0 start-frontend <portal-web|admin-web|clinic-app|patient-app>" >&2
      exit 1
      ;;
  esac
}

cmd_mailpit() {
  curl --noproxy '127.0.0.1,localhost' -s "http://127.0.0.1:8025/api/v1/messages" | python3 -c '
import sys, json
d = json.load(sys.stdin)
print(f"Total captured emails: {d.get(\"total\", 0)}")
for m in d.get("messages", []):
    to = ", ".join(x.get("Address", "") for x in m.get("To", []))
    print(f"  - [{m.get(\"Created\",\"\")}] To: {to} | Subject: {m.get(\"Subject\",\"\")}")
'
}

cmd_logs() {
  local svc="${2:-portal-api}"
  local cname="clinicez-local-${svc}"
  docker logs --tail 80 "${cname}"
}

cmd_down() {
  docker rm -f \
    "${COMMS_CONTAINER}" "${MEDIA_CONTAINER}" "${PORTAL_CONTAINER}" "${CLINIC_CONTAINER}" "${PATIENT_CONTAINER}" \
    "${HUB_CONTAINER}" "${MAILPIT_CONTAINER}" "${MINIO_CONTAINER}" "${PG_CONTAINER}" \
    >/dev/null 2>&1 || true
  echo "Stopped and removed local containers (Docker volumes preserved)."
}

cmd_reset_data() {
  if [[ "${2:-}" != "--yes" ]]; then
    echo "Refusing destructive reset without --yes. Run: $0 reset-data --yes" >&2
    exit 1
  fi
  cmd_down
  docker volume rm -f "${PG_VOL}" "${MINIO_VOL}" "${CLINIC_STORAGE_VOL}" "${COMMS_STORAGE_VOL}" >/dev/null 2>&1 || true
  echo "Wiped local Postgres and MinIO Docker volumes."
}

case "${1:-status}" in
  status)         cmd_status ;;
  health)         cmd_health ;;
  env)            generate_env_files ;;
  up)             cmd_up ;;
  rebuild)        cmd_rebuild "$@" ;;
  start-frontend) cmd_start_frontend "$@" ;;
  mailpit)        cmd_mailpit ;;
  logs)           cmd_logs "$@" ;;
  down)           cmd_down ;;
  reset-data)     cmd_reset_data "$@" ;;
  *)
    echo "Usage: $0 {status|health|env|up|rebuild [svc...]|start-frontend <app>|mailpit|logs <svc>|down|reset-data --yes}" >&2
    exit 1
    ;;
esac
