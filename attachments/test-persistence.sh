#!/bin/bash

cd "$HOME/FreeChan/attachments" || exit 1

CODE="build/freenet/freechan_attachments"

mkdir -p retrieved/persistence

PASSED=0
FAILED=0

for SIZE in 256KiB 1MiB 4MiB 8MiB 10MiB; do

    FILE="test-${SIZE}.bin"
    SOURCE="test-files/$FILE"
    OUTPUT="retrieved/persistence/$FILE"

    echo
    echo "Testing persistence: $SIZE"

    if ! ID=$(fdev --port 7510 local execute get-contract-id \
        --code "$CODE" \
        --parameters "$SOURCE.params"); then
        echo "FAIL: Contract ID generation"
        FAILED=$((FAILED+1))
        continue
    fi

    echo "Contract ID: $ID"

    rm -f "$OUTPUT"

    if fdev --port 7510 local execute get \
        "$ID" \
        --timeout 60 \
        --output "$OUTPUT" \
        && cmp -s "$SOURCE" "$OUTPUT"; then

        echo "PASS: Attachment survived restart"
        PASSED=$((PASSED+1))

    else

        echo "FAIL: Retrieval or integrity check"
        FAILED=$((FAILED+1))

    fi

done

echo
echo "========================================"
echo "Persistence test results"
echo "Passed: $PASSED"
echo "Failed: $FAILED"
echo "========================================"

[ "$FAILED" -eq 0 ]
