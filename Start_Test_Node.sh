#!/bin/bash

exec "$HOME/.local/bin/freenet" local local \
  --ws-api-address 127.0.0.1 \
  --ws-api-port 7510 \
  --network-address 127.0.0.1 \
  --network-port 31338 \
  --config-dir "$HOME/FreeChan/test-node/config" \
  --data-dir "$HOME/FreeChan/test-node/data" \
  --log-dir "$HOME/FreeChan/test-node/logs" \
  --hosted-mode=false \
  --skip-load-from-network \
  --disable-auto-update \
  --otel-telemetry-enabled=false
