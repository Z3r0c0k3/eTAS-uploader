#!/usr/bin/env bash
set -euo pipefail

AGENT_IP="${1:?Windows 에이전트의 IPv4 주소를 지정하세요}"
OUTPUT_DIR="${2:-tls}"

if ! [[ "$AGENT_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
  echo "IPv4 주소가 올바르지 않습니다: $AGENT_IP" >&2
  exit 1
fi
if [[ -e "$OUTPUT_DIR" ]]; then
  echo "기존 인증서를 덮어쓰지 않습니다: $OUTPUT_DIR" >&2
  echo "갱신하려면 기존 디렉터리를 안전하게 백업한 뒤 다른 출력 경로를 지정하세요." >&2
  exit 1
fi
if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl 명령이 필요합니다." >&2
  exit 1
fi

umask 077
mkdir -p "$OUTPUT_DIR/private" "$OUTPUT_DIR/windows"

CA_KEY="$OUTPUT_DIR/private/ca-key.pem"
CA_CERT="$OUTPUT_DIR/ca.pem"
CA_SERIAL="$OUTPUT_DIR/private/ca.srl"
AGENT_KEY="$OUTPUT_DIR/windows/agent-key.pem"
AGENT_CSR="$OUTPUT_DIR/private/agent.csr"
AGENT_CERT="$OUTPUT_DIR/windows/agent.pem"
CLIENT_KEY="$OUTPUT_DIR/server-client-key.pem"
CLIENT_CSR="$OUTPUT_DIR/private/server-client.csr"
CLIENT_CERT="$OUTPUT_DIR/server-client.pem"

openssl genrsa -out "$CA_KEY" 4096
openssl req -x509 -new -sha256 -days 3650 \
  -key "$CA_KEY" \
  -out "$CA_CERT" \
  -config <(printf '%s\n' \
    '[req]' \
    'distinguished_name=dn' \
    'prompt=no' \
    'x509_extensions=v3_ca' \
    '[dn]' \
    'CN=eTAS Internal CA' \
    '[v3_ca]' \
    'basicConstraints=critical,CA:TRUE' \
    'keyUsage=critical,keyCertSign,cRLSign' \
    'subjectKeyIdentifier=hash') \
  -extensions v3_ca

openssl genrsa -out "$AGENT_KEY" 2048
openssl req -new -sha256 \
  -key "$AGENT_KEY" \
  -out "$AGENT_CSR" \
  -subj "/CN=$AGENT_IP"
openssl x509 -req -sha256 -days 825 \
  -in "$AGENT_CSR" \
  -CA "$CA_CERT" \
  -CAkey "$CA_KEY" \
  -CAserial "$CA_SERIAL" \
  -CAcreateserial \
  -out "$AGENT_CERT" \
  -extfile <(printf '%s\n' \
    '[agent]' \
    'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature,keyEncipherment' \
    'extendedKeyUsage=serverAuth' \
    "subjectAltName=IP:$AGENT_IP") \
  -extensions agent

openssl genrsa -out "$CLIENT_KEY" 2048
openssl req -new -sha256 \
  -key "$CLIENT_KEY" \
  -out "$CLIENT_CSR" \
  -subj '/CN=etas-backend'
openssl x509 -req -sha256 -days 825 \
  -in "$CLIENT_CSR" \
  -CA "$CA_CERT" \
  -CAkey "$CA_KEY" \
  -CAserial "$CA_SERIAL" \
  -out "$CLIENT_CERT" \
  -extfile <(printf '%s\n' \
    '[client]' \
    'basicConstraints=critical,CA:FALSE' \
    'keyUsage=critical,digitalSignature,keyEncipherment' \
    'extendedKeyUsage=clientAuth') \
  -extensions client

cp "$CA_CERT" "$OUTPUT_DIR/windows/ca.pem"
chmod 600 "$CA_KEY" "$AGENT_KEY" "$CLIENT_KEY"
chmod 644 "$CA_CERT" "$AGENT_CERT" "$CLIENT_CERT" "$OUTPUT_DIR/windows/ca.pem"

openssl verify -CAfile "$CA_CERT" -purpose sslserver "$AGENT_CERT"
openssl verify -CAfile "$CA_CERT" -purpose sslclient "$CLIENT_CERT"

echo
echo "mTLS 인증서 생성 및 검증 완료"
echo "백엔드 Compose용:"
echo "  $CA_CERT"
echo "  $CLIENT_CERT"
echo "  $CLIENT_KEY"
echo "Windows 에이전트로 복사할 파일:"
echo "  $OUTPUT_DIR/windows/ca.pem"
echo "  $AGENT_CERT"
echo "  $AGENT_KEY"
echo "절대 배포하거나 공유하지 않을 CA 개인키:"
echo "  $CA_KEY"
