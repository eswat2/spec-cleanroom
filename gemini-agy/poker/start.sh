#!/usr/bin/env bash
set -e

# Ensure Redis is running
if ! redis-cli ping >/dev/null 2>&1; then
  echo "Starting Redis server..."
  redis-server --daemonize yes || redis-server &
  sleep 1
fi

echo "Starting Planning Poker Application..."
npm start
