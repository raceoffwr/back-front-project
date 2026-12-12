#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ ! -s api.pid ]]; then echo 'Crona уже остановлена'; exit 0; fi
pid="$(cat api.pid)"
if [[ "$pid" =~ ^[0-9]+$ ]] && [[ "$(ps -p "$pid" -o command=)" == "bin/crona" ]] &&
  /usr/sbin/lsof -a -p "$pid" -d cwd -Fn | grep -Fxq "n$PWD"; then
  kill -TERM "$pid"
  echo 'Crona завершает работу'
else
  echo 'Не удалось подтвердить процесс Crona. Никакие программы не остановлены.'
  exit 1
fi
