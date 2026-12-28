# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 rc4l

# [rc4l] publish.mjs's half on the server host: host.sh for each server, going back to how it was when one doesn't start. Sourced as root from the folder it was unpacked in.
set -u
ROOT="${FUA_ROOT:-/opt/forkundera-game-server}"

compose() {
	if docker compose version >/dev/null 2>&1; then docker compose "$@"; else docker-compose "$@"; fi </dev/null
}

# [rc4l] Removes a server and its record; its logs stay.
remove_server() {
	[ -f "${ROOT}/instances/$1/docker-compose.yml" ] && compose -f "${ROOT}/instances/$1/docker-compose.yml" down >/dev/null 2>&1
	rm -rf "${ROOT:?}/instances/${1:?}" "${ROOT}/published/$1" "${ROOT}/stopped/$1"
}

# [rc4l] Whoever signs in next has to be able to read what's here, root or not.
open_records() {
	mkdir -p "${ROOT}/published" "${ROOT}/stopped"
	chmod 755 "${ROOT}" "${ROOT}/instances" "${ROOT}/published" "${ROOT}/stopped"
}

# [rc4l] Stops a server but keeps its files, record and port for the next run, and marks it for a host that can't say what's running without a password.
pause_server() {
	if ! compose -f "${ROOT}/instances/$2/docker-compose.yml" stop 2>&1; then echo "@@failed $1"; return; fi
	open_records
	: > "${ROOT}/stopped/$2"
	chmod 644 "${ROOT}/stopped/$2"
	echo "@@stopped $1"
}

restart_server() {
	local tries=0
	compose -f "${ROOT}/instances/$2/docker-compose.yml" up -d --force-recreate 2>&1
	until docker logs "fua-$2" 2>&1 | grep -q "UDP Initialized"; do
		tries=$((tries + 1))
		if [ "${tries}" -ge 30 ]; then docker logs --tail 25 "fua-$2" 2>&1 | sed 's/\(sv_[a-z]*password \)[^ ]*/\1***/g'; echo "@@failed $1"; return; fi
		sleep 2
	done
	rm -f "${ROOT}/stopped/$2"
	echo "@@restarted $1"
}

# [rc4l] start_server <id> <instance> <record> <host.sh arguments>. The first that fails ends the run, so the ones after it stay as they were.
start_server() {
	local id="$1" instance="$2" record="$3" dir="${ROOT}/instances/$2" old="" other
	shift 3
	echo "@@starting ${id}"
	if [ -f "${dir}/docker-compose.yml" ]; then
		old="$(mktemp -d)"
		cp -a "${dir}/." "${old}/"
	fi
	if bash host.sh "$@" > host.log 2>&1 </dev/null; then
		mkdir -p "${ROOT}/published"
		{
			printf '%s\n' "${record}"
			docker logs "fua-${instance}" 2>&1 | sed -n 's/.*\[fua-entry\] exec:.* -iwad \([^ ]*\).*/\1/p' | tail -1 | sed 's#.*/##'
		} > "${ROOT}/published/${instance}"
		chmod 644 "${ROOT}/published/${instance}"
		open_records
		rm -f "${ROOT}/stopped/${instance}"
		echo "@@running ${id} $(sed -n 2p "${ROOT}/published/${instance}")"
		# [rc4l] The same experience on another port is one that was moved, so its old server goes once the new one is up.
		for other in "${ROOT}/published"/*; do
			[ "${other##*/}" != "${instance}" ] && grep -qF "{\"id\":\"${id}\"," "${other}" && remove_server "${other##*/}"
		done
		[ -n "${old}" ] && rm -rf "${old}"
		return 0
	fi
	tail -25 host.log | sed 's/\(sv_[a-z]*password \)[^ ]*/\1***/g'
	if [ -n "${old}" ]; then
		rm -rf "${dir}"
		mkdir -p "${dir}"
		cp -a "${old}/." "${dir}/"
		rm -rf "${old}"
		compose -f "${dir}/docker-compose.yml" up -d --force-recreate >/dev/null 2>&1
		echo "@@kept ${id}"
	else
		remove_server "${instance}"
		echo "@@failed ${id}"
	fi
	exit 0
}

stop_server() {
	remove_server "$2"
	echo "@@stopped $1"
}
