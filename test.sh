#!/bin/bash
# Searches in a browser, against the given image and a real Elasticsearch: test.sh <image>
set -euo pipefail

image=$1
name=hnjobs-test-$$
port=${PORT:-18080}
url=http://localhost:$port

cleanup() {
    status=$?
    [ $status = 0 ] || docker logs --tail 50 $name-webapp || true
    docker rm -f $name-webapp $name-es >/dev/null 2>&1 || true
    docker network rm $name >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() { echo "FAILED: $1"; exit 1; }

wait_for() { # <what> <command...>
    for _ in $(seq 90); do "${@:2}" >/dev/null 2>&1 && return; sleep 2; done
    fail "$1 didn't start"
}

es() { docker exec -i $name-es curl -sf -H 'Content-Type: application/json' "$@"; }

docker network create $name >/dev/null
docker run -d --name $name-es --network $name -e discovery.type=single-node -e xpack.security.enabled=false \
    -e ES_JAVA_OPTS='-Xms512m -Xmx512m' docker.elastic.co/elasticsearch/elasticsearch:7.17.29 >/dev/null
docker run -d --name $name-webapp --network $name -p "$port:8080" \
    -e ELASTICSEARCH_HOST=$name-es "$image" >/dev/null

wait_for Elasticsearch es localhost:9200
wait_for "the webapp" curl -sf "$url/healthz/live"
curl -sf "$url/healthz/ready" | grep -q '"ok"' || fail "not ready"

es -X POST 'localhost:9200/hnjobs/_bulk?refresh=true' --data-binary @- >/dev/null <<'D'
{"index":{"_id":"101"}}
{"timestamp":1767225600000,"author":"a","body":"Linux engineer","bodyHtml":"Linux engineer, <a href=\"https://example.com/linux/jobs\">apply</a>"}
{"index":{"_id":"102"}}
{"timestamp":1767225600000,"author":"b","body":"Java developer","bodyHtml":"Java developer"}
D

echo "headers"
curl -sfI "$url/hnjobs/hnjobs.nocache.js" | grep -qi '^cache-control: .*no-store' || fail "the nocache file can be cached"

node "$(dirname "$0")/test.js" "$url"

echo "the search log"
es -X POST localhost:9200/hnjobs_search_log/_refresh >/dev/null
es 'localhost:9200/hnjobs_search_log/_search?q=query:nosuchword' | grep -q '"query":"nosuchword"' || fail "the search isn't logged"

echo "all passed"
