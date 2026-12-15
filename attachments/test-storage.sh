#!/bin/bash

cd "$HOME/FreeChan/attachments" || exit 1

CODE="build/freenet/freechan_attachments"

mkdir -p retrieved
mkdir -p test-results

for SIZE in 1 4 8 10; do

    FILE="test-${SIZE}MiB.bin"
    SOURCE="test-files/$FILE"
    PARAMS="$SOURCE.params"
    OUTPUT="retrieved/$FILE"

    echo
    echo "========================================"
    echo "Testing ${SIZE} MiB attachment"
    echo "========================================"

    ID=$(fdev --port 7510 local execute get-contract-id \
        --code "$CODE" \
        --parameters "$PARAMS") || continue

    echo "Contract ID: $ID"
    echo "$ID" > "test-results/${SIZE}MiB.id"

    echo
    echo "Publishing attachment..."

    START=$(date +%s%3N)

    if ! fdev --port 7510 local publish \
        --code "$CODE" \
        --parameters "$PARAMS" \
        --timeout 120 \
        contract \
        --state "$SOURCE"; then
        echo "FAIL: Publication failed"
        continue
    fi

    END=$(date +%s%3N)
    echo "Publication time: $((END-START)) ms"

    echo
    echo "Retrieving attachment..."

    rm -f "$OUTPUT"
    START=$(date +%s%3N)

    if ! fdev --port 7510 local execute get \
        "$ID" \
        --timeout 120 \
        --output "$OUTPUT"; then
        echo "FAIL: Retrieval failed"
        continue
    fi

    END=$(date +%s%3N)
    echo "Retrieval time: $((END-START)) ms"

    echo
    echo "Verifying integrity..."

    if cmp -s "$SOURCE" "$OUTPUT"; then
        echo "PASS: Files are byte-for-byte identical"
        echo "PASS" > "test-results/${SIZE}MiB.result"
    else
        echo "FAIL: File integrity mismatch"
        echo "FAIL" > "test-results/${SIZE}MiB.result"
    fi

    sha256sum "$SOURCE" "$OUTPUT"

done

echo
echo "========================================"
echo "Storage tests completed"
echo "========================================"
