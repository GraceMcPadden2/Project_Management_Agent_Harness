#!/bin/bash

# Update story progress in Harness
# Usage: ./update-progress.sh {story-id} {percent} {notes}
# Example: ./update-progress.sh abc123 50 "✓ Step 1 complete\n✓ Step 2 complete"

STORY_ID=$1
PERCENT=${2:-50}
NOTES=${3:-"Working..."}

if [ -z "$STORY_ID" ]; then
  echo "Usage: ./update-progress.sh {story-id} {percent} {notes}"
  echo "Example: ./update-progress.sh abc123 50 'Step 1 done'"
  exit 1
fi

curl -X POST http://localhost:3001/api/stories/$STORY_ID/progress \
  -H "Content-Type: application/json" \
  -d "{
    \"status\": \"in-progress\",
    \"percentComplete\": $PERCENT,
    \"notes\": \"$NOTES\"
  }"

echo ""
echo "✓ Progress updated!"
