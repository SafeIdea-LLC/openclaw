#!/usr/bin/env bash
# Execute only inside the disposable network-none runtime container.
set -euo pipefail
umask 077
command -v openssl >/dev/null
mkdir "$PROBE_PROOF_ROOT/runtime/tls"
cd "$PROBE_PROOF_ROOT/runtime/tls"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 \
  -keyout ca.key -out ca.crt -subj '/CN=Isolated continuation probe CA' \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign'
openssl req -new -newkey rsa:2048 -nodes -sha256 \
  -keyout server.key -out server.csr -subj '/CN=api.openai.com'
printf '%s\n' 'subjectAltName=DNS:api.openai.com' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' 'extendedKeyUsage=serverAuth' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out server.crt -days 2 -sha256 -extfile server.ext
openssl verify -CAfile ca.crt -verify_hostname api.openai.com server.crt
sha256sum ca.crt server.crt > certificate-sha256.txt
