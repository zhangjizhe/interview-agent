#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$repo_root"
fixture_image="${1:-interview-api:verification}"
fixture_browser_scope="${FIXTURE_BROWSER_SCOPE:-all}"
case "$fixture_browser_scope" in
  all) ;;
  auth) test "${FIXTURE_BROWSER_TEST:-}" = "1"; echo 'Focused auth browser run: API smoke, other browser and recovery suites are not included.' ;;
  golden) test "${FIXTURE_BROWSER_TEST:-}" = "1"; test "${FIXTURE_GOLDEN_PROBE:-}" = "1"; echo 'Focused golden browser run: Lab and candidate-policy browser suites are not included.' ;;
  *) echo 'Invalid FIXTURE_BROWSER_SCOPE' >&2; exit 2 ;;
esac
fixture_network="interview-built-check-$$"
fixture_pg="$fixture_network-pg"
fixture_redis="$fixture_network-redis"
fixture_etcd="$fixture_network-etcd"
fixture_milvus="$fixture_network-milvus"
fixture_qdrant="$fixture_network-qdrant"
fixture_smtp="$fixture_network-smtp"
fixture_api="$fixture_network-api"
fixture_lab="$fixture_network-lab"
fixture_web="$fixture_network-web"
fixture_backup="$(mktemp -d "${TMPDIR:-/tmp}/interview-recovery.XXXXXX")"
chmod 700 "$fixture_backup"
qdrant_image='qdrant/qdrant@sha256:75eab8c4ba42096724fdcfde8b4de0b5713d529dde32f285a1f86fdcb2c9e50c'
cleanup() {
  local status=$?
  if [[ "$status" -ne 0 ]]; then
    docker logs --tail 120 "$fixture_milvus" >&2 2>/dev/null || true
    docker logs --tail 120 "$fixture_etcd" >&2 2>/dev/null || true
    docker logs --tail 120 "$fixture_qdrant" >&2 2>/dev/null || true
  fi
  docker rm -fv "$fixture_web" "$fixture_lab" "$fixture_api" "$fixture_smtp" "$fixture_pg" "$fixture_redis" "$fixture_milvus" "$fixture_etcd" "$fixture_qdrant" >/dev/null 2>&1 || true
  docker network rm "$fixture_network" >/dev/null 2>&1 || true
  if [[ "$status" -ne 0 && "${FIXTURE_KEEP_FAILURE:-}" == "1" ]]; then
    echo "Synthetic recovery diagnostics retained: $fixture_backup" >&2
  else
    rm -rf "$fixture_backup"
  fi
}
trap cleanup EXIT
# Internal Docker network blocks external providers. No host ports or real .env.
docker network create --internal "$fixture_network" >/dev/null
mkdir -m 700 "$fixture_backup/smtp" "$fixture_backup/auth-mail"
touch "$fixture_backup/auth-mail/outbox.jsonl"
chmod 600 "$fixture_backup/auth-mail/outbox.jsonl"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 \
  -keyout "$fixture_backup/smtp/key.pem" -out "$fixture_backup/smtp/cert.pem" \
  -subj '/CN=fixture-smtp' -addext 'subjectAltName=DNS:fixture-smtp' >/dev/null 2>&1
chmod 600 "$fixture_backup/smtp/key.pem" "$fixture_backup/smtp/cert.pem"
docker create --name "$fixture_smtp" --network "$fixture_network" --network-alias fixture-smtp \
  -e FIXTURE_SMTP_KEY=/tmp/fixture-auth-mail-key.pem -e FIXTURE_SMTP_CERT=/tmp/fixture-auth-mail-cert.pem \
  -e FIXTURE_SMTP_OUTBOX=/tmp/fixture-auth-mail-outbox/outbox.jsonl \
  -e FIXTURE_SMTP_STALL_FIRST_GREETING=1 \
  -v "$fixture_backup/smtp/key.pem:/tmp/fixture-auth-mail-key.pem:ro" \
  -v "$fixture_backup/smtp/cert.pem:/tmp/fixture-auth-mail-cert.pem:ro" \
  -v "$fixture_backup/auth-mail:/tmp/fixture-auth-mail-outbox" \
  --entrypoint node "$fixture_image" /tmp/fixture-auth-smtp.mjs >/dev/null
docker cp scripts/ci/fixture-auth-smtp.mjs "$fixture_smtp:/tmp/fixture-auth-smtp.mjs"
docker start "$fixture_smtp" >/dev/null
docker run -d --name "$fixture_pg" --network "$fixture_network" --network-alias fixture-pg -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
docker run -d --name "$fixture_redis" --network "$fixture_network" --network-alias fixture-redis redis:7-alpine >/dev/null
docker run -d --name "$fixture_qdrant" --network "$fixture_network" --network-alias fixture-qdrant "$qdrant_image" >/dev/null
docker run -d --name "$fixture_etcd" --network "$fixture_network" --network-alias fixture-etcd quay.io/coreos/etcd:v3.5.5 \
  etcd -advertise-client-urls=http://fixture-etcd:2379 -listen-client-urls http://0.0.0.0:2379 --data-dir /etcd >/dev/null
docker run -d --name "$fixture_milvus" --network "$fixture_network" --network-alias fixture-milvus \
  -e ETCD_ENDPOINTS=fixture-etcd:2379 -e COMMON_STORAGETYPE=local milvusdb/milvus:v2.5.3 milvus run standalone >/dev/null
for attempt in {1..30}; do
  if docker exec "$fixture_pg" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
fixture_vector_ready=false
for attempt in {1..90}; do
  if docker exec "$fixture_milvus" curl --fail --silent http://127.0.0.1:9091/healthz >/dev/null 2>&1; then fixture_vector_ready=true; break; fi
  sleep 1
done
test "$fixture_vector_ready" = true
docker exec "$fixture_pg" createdb -U postgres fixture
docker run --rm --network "$fixture_network" -e DATABASE_URL=postgresql://postgres@fixture-pg:5432/fixture --entrypoint /usr/local/bin/migration-entrypoint.sh "$fixture_image" >/dev/null
docker run -d --name "$fixture_api" --network "$fixture_network" --network-alias api \
  -v "$fixture_backup/smtp/cert.pem:/tmp/fixture-auth-mail-ca.pem:ro" \
  -v "$fixture_backup/auth-mail:/tmp/fixture-auth-mail-outbox:ro" \
  -e PORTFOLIO_ASSISTANT_ENABLED=true -e PORTFOLIO_ASSISTANT_OWNER_ID=fixture-portfolio-admin \
  -e PORTFOLIO_ASSISTANT_VERSION_ID=fixture-portfolio-v1 -e PORTFOLIO_ASSISTANT_ORIGINS=http://localhost:5173 \
  -e PORTFOLIO_ASSISTANT_TICKET_SECRET=isolated_portfolio_ticket_secret_at_least_32_chars \
  -e DATABASE_URL=postgresql://postgres@fixture-pg:5432/fixture -e REDIS_URL=redis://fixture-redis:6379 \
  -e JWT_SECRET=isolated_ci_fixture_secret_at_least_32_characters \
  -e NODE_EXTRA_CA_CERTS=/tmp/fixture-auth-mail-ca.pem \
  -e AUTH_EMAIL_OTP_SECRET=isolated_synthetic_auth_otp_secret_at_least_32_chars \
  -e AUTH_EMAIL_SMTP_HOST=fixture-smtp -e AUTH_EMAIL_SMTP_PORT=2465 -e AUTH_EMAIL_SMTP_SECURE=true \
  -e AUTH_EMAIL_SMTP_USER=fixture-only -e AUTH_EMAIL_SMTP_PASSWORD=fixture-only \
  -e AUTH_EMAIL_FROM=noreply@example.test \
  -e ADMIN_USER_IDS=fixture-ci-admin,fixture-auth-admin -e NODE_ENV=production \
  -e QWEN_API_KEY=synthetic-fixture -e QWEN_BASE_URL=http://127.0.0.1:3335/v1 -e QWEN_RERANK_URL=http://127.0.0.1:3335/fixture/rerank \
  -e DEEPSEEK_API_KEY=synthetic-fixture -e DEEPSEEK_BASE_URL=http://127.0.0.1:1 \
  -e MILVUS_URL=http://fixture-milvus:19530 -e QDRANT_URL=http://fixture-qdrant:6333 "$fixture_image" >/dev/null
fixture_ready=false
for attempt in {1..60}; do
  if docker exec "$fixture_api" node -e "fetch('http://127.0.0.1:3001/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then fixture_ready=true; break; fi
  sleep 1
done
if [[ "$fixture_ready" != true ]]; then
  echo 'Isolated fixture API failed readiness.' >&2
  # Only synthetic CI configuration exists in this isolated container.
  docker logs "$fixture_api" >&2
  exit 1
fi
docker cp scripts/ci/fixture-model-server.mjs "$fixture_api:/tmp/fixture-model-server.mjs"
docker cp scripts/ci/fixture-auth-email.mjs "$fixture_api:/tmp/fixture-auth-email.mjs"
docker cp scripts/ci/fixture-auth-http.mjs "$fixture_api:/tmp/fixture-auth-http.mjs"
docker cp scripts/ci/read-fixture-auth-code.mjs "$fixture_api:/tmp/read-fixture-auth-code.mjs"
docker cp scripts/ci/verify-configured-release.mjs "$fixture_api:/tmp/verify-configured-release.mjs"
docker cp scripts/ci/poll-evaluation.mjs "$fixture_api:/tmp/poll-evaluation.mjs"
docker cp scripts/ci/verify-question-gateway.mjs "$fixture_api:/tmp/verify-question-gateway.mjs"
docker cp scripts/ci/verify-question-catalog.mjs "$fixture_api:/tmp/verify-question-catalog.mjs"
docker cp scripts/ci/verify-portfolio-assistant.mjs "$fixture_api:/tmp/verify-portfolio-assistant.mjs"
docker cp scripts/ci/verify-configured-runtime.mjs "$fixture_api:/tmp/verify-configured-runtime.mjs"
docker cp scripts/ci/golden-model-contract.mjs "$fixture_api:/tmp/golden-model-contract.mjs"
docker exec -d "$fixture_api" node /tmp/fixture-model-server.mjs
docker cp scripts/ci/fixture-mcp-server.cjs "$fixture_api:/tmp/fixture-mcp-server.cjs"
docker cp scripts/ci/verify-mcp-protocol.cjs "$fixture_api:/tmp/verify-mcp-protocol.cjs"
docker exec -d "$fixture_api" node /tmp/fixture-mcp-server.cjs
docker exec "$fixture_api" node /tmp/verify-mcp-protocol.cjs
docker cp scripts/ci/verify-runtime-adapters.cjs "$fixture_api:/tmp/verify-runtime-adapters.cjs"
docker cp scripts/ci/verify-external-run-init.cjs "$fixture_api:/tmp/verify-external-run-init.cjs"
docker cp scripts/ci/verify-training-loop.cjs "$fixture_api:/tmp/verify-training-loop.cjs"
docker cp scripts/ci/verify-question-store.cjs "$fixture_api:/tmp/verify-question-store.cjs"
docker cp scripts/ci/verify-vector-recovery.cjs "$fixture_api:/tmp/verify-vector-recovery.cjs"
if [[ "$fixture_browser_scope" != "auth" ]]; then
  docker cp scripts/ci/verify-session-isolation.mjs "$fixture_api:/tmp/verify-session-isolation.mjs"
  docker exec -i "$fixture_api" node --input-type=module < scripts/ci/verify-built-api.mjs
fi
if [[ "${FIXTURE_PRESENTATION_STORE:-}" == "1" ]]; then
  docker cp scripts/ci/verify-question-presentation-store.cjs "$fixture_api:/tmp/verify-question-presentation-store.cjs"
  docker exec -e GOLDEN_FIXTURE_SYNTHETIC=1 "$fixture_api" node /tmp/verify-question-presentation-store.cjs
fi
if [[ "${FIXTURE_PRESENTATION_PROBE:-}" == "1" ]]; then
  docker cp scripts/ci/verify-question-presentation.mjs "$fixture_api:/tmp/verify-question-presentation.mjs"
  docker exec -e GOLDEN_FIXTURE_SYNTHETIC=1 "$fixture_api" node /tmp/verify-question-presentation.mjs
fi
if [[ "${FIXTURE_GOLDEN_PROBE:-}" == "1" ]]; then
  docker cp scripts/ci/verify-golden-interview.mjs "$fixture_api:/tmp/verify-golden-interview.mjs"
  docker exec -e GOLDEN_FIXTURE_SYNTHETIC=1 "$fixture_api" node /tmp/verify-golden-interview.mjs
fi
if [[ "${FIXTURE_BROWSER_GATE:-}" != "" || "${FIXTURE_BROWSER_TEST:-}" == "1" ]]; then
  docker run -d --name "$fixture_lab" --network "$fixture_network" -p 127.0.0.1:5176:80 "${FIXTURE_LAB_IMAGE:-interview-agent-agent-lab}" >/dev/null
  # Docker internal networks do not expose published ports to the host browser.
  # Only the static frontend joins bridge; API and synthetic providers stay isolated.
  docker network connect bridge "$fixture_lab"
  fixture_lab_ready=false
  for attempt in {1..20}; do
    if docker exec "$fixture_lab" wget -q -O /dev/null http://127.0.0.1/; then fixture_lab_ready=true; break; fi
    sleep 1
  done
  test "$fixture_lab_ready" = true
  if [[ "${FIXTURE_BROWSER_TEST:-}" == "1" && "$fixture_browser_scope" == "all" ]]; then
    LAB_FIXTURE_SYNTHETIC=1 LAB_FIXTURE_API_CONTAINER="$fixture_api" pnpm --filter @interview-agent/web exec node e2e/lab-isolated-acceptance.mjs
  elif [[ "${FIXTURE_BROWSER_TEST:-}" != "1" ]]; then
    echo 'BROWSER FIXTURE READY at http://localhost:5176; waiting for local gate file'
    fixture_browser_ready=false
    for attempt in {1..900}; do
      if [[ -f "$FIXTURE_BROWSER_GATE" ]]; then fixture_browser_ready=true; break; fi
      sleep 1
    done
    test "$fixture_browser_ready" = true
  fi
  if [[ "${FIXTURE_BROWSER_TEST:-}" == "1" && ( "$fixture_browser_scope" == "all" || "$fixture_browser_scope" == "auth" ) ]]; then
    pnpm --filter @interview-agent/web exec node e2e/fixture-login-helper-contract.mjs
    LAB_FIXTURE_SYNTHETIC=1 LAB_FIXTURE_API_CONTAINER="$fixture_api" pnpm --filter @interview-agent/web exec node e2e/auth-email-runtime.mjs
  fi
  docker rm -fv "$fixture_lab" >/dev/null
  if [[ "$fixture_browser_scope" != "auth" ]]; then
  docker run -d --name "$fixture_web" --network "$fixture_network" -p 127.0.0.1:5177:80 "${FIXTURE_WEB_IMAGE:-interview-web:verification}" >/dev/null
  docker network connect bridge "$fixture_web"
  docker cp scripts/ci/fixture-policy-browser.cjs "$fixture_api:/tmp/fixture-policy-browser.cjs"
  if [[ "$fixture_browser_scope" == "all" ]]; then
    LAB_FIXTURE_SYNTHETIC=1 LAB_FIXTURE_API_CONTAINER="$fixture_api" pnpm --filter @interview-agent/web exec node e2e/interview-policy-admission.mjs
  fi
  if [[ "${FIXTURE_GOLDEN_PROBE:-}" == "1" ]]; then
    docker cp scripts/ci/fixture-golden-inspect.cjs "$fixture_api:/tmp/fixture-golden-inspect.cjs"
    LAB_FIXTURE_SYNTHETIC=1 LAB_FIXTURE_API_CONTAINER="$fixture_api" pnpm --filter @interview-agent/web exec node e2e/golden-interview-loop.mjs
  fi
  docker rm -fv "$fixture_web" >/dev/null
  fi
fi
# The first verified TLS connection intentionally received no greeting. Normal
# code registration/login must complete through a resolved-IP connection while
# still verifying the original hostname certificate; no OTP bypass is used.
docker logs "$fixture_smtp" 2>&1 | grep -F 'Synthetic SMTP first greeting stalled before any message.' >/dev/null
docker logs "$fixture_api" 2>&1 | grep -F 'SMTP setup timed out; trying bounded resolved addresses before message delivery.' >/dev/null
echo 'PASS synthetic SMTP pre-message fallback with original-hostname TLS verification'

if [[ "$fixture_browser_scope" == "auth" ]]; then
  echo 'PASS focused auth browser scope; full API/browser/recovery gate remains separate'
  exit 0
fi
docker exec "$fixture_api" node /tmp/verify-vector-recovery.cjs seed

# Fault only the isolated Redis; public probes must be bounded and truthful.
docker stop "$fixture_redis" >/dev/null
docker exec "$fixture_api" node -e "(async()=>{const start=Date.now();const r=await fetch('http://127.0.0.1:3001/api/health/ready',{signal:AbortSignal.timeout(9000)});if(r.status!==503)throw Error('readiness must fail');const alive=await fetch('http://127.0.0.1:3001/api/health');if(!alive.ok)throw Error('liveness must survive');console.log('PASS isolated Redis fault: readiness503/liveness200',Date.now()-start,'ms')})().catch(e=>{console.error(e);process.exit(1)})"
docker start "$fixture_redis" >/dev/null
for attempt in {1..30}; do
  if docker exec "$fixture_api" node -e "fetch('http://127.0.0.1:3001/api/health/ready',{signal:AbortSignal.timeout(9000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$fixture_api" node -e "(async()=>{const start=Date.now();const r=await Promise.all(Array.from({length:25},()=>fetch('http://127.0.0.1:3001/api/health/ready',{signal:AbortSignal.timeout(9000)})));if(!r.every(x=>x.ok))throw Error('probe recovery');console.log('PASS isolated concurrent readiness 25/25',Date.now()-start,'ms; not a production capacity benchmark')})().catch(e=>{console.error(e);process.exit(1)})"

# Quiesce synthetic writes. Portable SQL dump and paired Milvus/etcd/Qdrant
# offline storage are restored into newly created fixture engines.
docker stop "$fixture_api" >/dev/null
docker exec "$fixture_pg" pg_dump -U postgres -Fc fixture > "$fixture_backup/database.dump"
node --test scripts/ci/pg-dump-compare.test.mjs
PG_DUMP_FIXTURE_CONTAINER="$fixture_pg" node --test scripts/ci/pg-dump-compare.database.test.mjs
docker exec "$fixture_pg" createdb -U postgres fixture_restored
docker exec -i "$fixture_pg" pg_restore -U postgres -d fixture_restored < "$fixture_backup/database.dump"
for database in fixture fixture_restored; do
  docker exec "$fixture_pg" pg_dump -U postgres --no-owner --no-privileges "$database" | sed '/^\\restrict /d; /^\\unrestrict /d' > "$fixture_backup/$database.sql"
done
node scripts/ci/pg-dump-compare.mjs "$fixture_backup/fixture.sql" "$fixture_backup/fixture_restored.sql"

docker stop "$fixture_milvus" "$fixture_qdrant" >/dev/null
docker stop "$fixture_etcd" >/dev/null
mkdir "$fixture_backup/milvus" "$fixture_backup/etcd" "$fixture_backup/qdrant"
docker cp "$fixture_milvus:/var/lib/milvus/." "$fixture_backup/milvus"
docker cp "$fixture_etcd:/etcd/." "$fixture_backup/etcd"
docker cp "$fixture_qdrant:/qdrant/storage/." "$fixture_backup/qdrant"
docker rm -fv "$fixture_milvus" "$fixture_etcd" "$fixture_qdrant" >/dev/null
docker create --name "$fixture_etcd" --network "$fixture_network" --network-alias fixture-etcd quay.io/coreos/etcd:v3.5.5 etcd -advertise-client-urls=http://fixture-etcd:2379 -listen-client-urls http://0.0.0.0:2379 --data-dir /etcd >/dev/null
docker create --name "$fixture_milvus" --network "$fixture_network" --network-alias fixture-milvus -e ETCD_ENDPOINTS=fixture-etcd:2379 -e COMMON_STORAGETYPE=local milvusdb/milvus:v2.5.3 milvus run standalone >/dev/null
docker create --name "$fixture_qdrant" --network "$fixture_network" --network-alias fixture-qdrant "$qdrant_image" >/dev/null
docker cp "$fixture_backup/milvus/." "$fixture_milvus:/var/lib/milvus"
docker cp "$fixture_backup/etcd/." "$fixture_etcd:/etcd"
docker cp "$fixture_backup/qdrant/." "$fixture_qdrant:/qdrant/storage"
docker start "$fixture_etcd" >/dev/null
fixture_etcd_ready=false
for attempt in {1..30}; do
  if docker exec "$fixture_etcd" etcdctl endpoint health --endpoints=http://127.0.0.1:2379 >/dev/null 2>&1; then fixture_etcd_ready=true; break; fi
  sleep 1
done
test "$fixture_etcd_ready" = true
docker start "$fixture_milvus" "$fixture_qdrant" >/dev/null
fixture_vector_ready=false
for attempt in {1..90}; do
  if docker exec "$fixture_milvus" curl --fail --silent http://127.0.0.1:9091/healthz >/dev/null 2>&1; then fixture_vector_ready=true; break; fi
  sleep 1
done
test "$fixture_vector_ready" = true
docker start "$fixture_api" >/dev/null
vector_restore_ready=false
for attempt in {1..6}; do
  if docker exec "$fixture_api" node /tmp/verify-vector-recovery.cjs restored > "$fixture_backup/vector-restore.log" 2>&1; then
    cat "$fixture_backup/vector-restore.log"
    vector_restore_ready=true
    break
  fi
  if [[ "$attempt" -eq 6 ]]; then
    cat "$fixture_backup/vector-restore.log" >&2
  else
    sleep 5
  fi
done
test "$vector_restore_ready" = true
echo 'PASS isolated recovery drill; synthetic data only, no production RPO/RTO claim'
