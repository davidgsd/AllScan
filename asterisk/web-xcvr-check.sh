#!/usr/bin/env bash

set -u
umask 077

if [[ $# -gt 1 ]]; then
	echo "Usage: $0 [report-file]" >&2
	exit 2
fi

report=${1:-"/tmp/allscan-web-xcvr-report-$(date +%Y%m%d-%H%M%S).txt"}
if [[ -e $report ]]; then
	echo "Refusing to overwrite existing report: $report" >&2
	exit 1
fi

if [[ $EUID -ne 0 ]]; then
	if ! command -v sudo >/dev/null 2>&1; then
		echo "sudo is required to inspect Asterisk and system configuration." >&2
		exit 1
	fi
	echo "This read-only inventory uses sudo; authenticate once if prompted."
	if ! sudo -v; then
		echo "Could not obtain sudo authorization." >&2
		exit 1
	fi
	sudo_cmd=(sudo -n)
else
	sudo_cmd=()
fi

if ! touch "$report"; then
	echo "Could not create report file: $report" >&2
	exit 1
fi

run() {
	local label=$1
	shift
	{
		printf '\n### %s\n' "$label"
		printf 'Command:'
		printf ' %q' "$@"
		printf '\n'
	} >>"$report"

	if "$@" >>"$report" 2>&1; then
		printf 'Exit status: 0\n' >>"$report"
	else
		local status=$?
		printf 'Exit status: %s\n' "$status" >>"$report"
	fi
}

run_sudo() {
	local label=$1
	shift
	run "$label" "${sudo_cmd[@]}" "$@"
}

{
	echo "AllScan Web Transceiver ASL3 read-only inventory"
	echo "Generated: $(date -Is)"
	echo "Host: $(hostname)"
	echo
	echo "This report may contain hostnames, LAN/public IP addresses, node numbers,"
	echo "and local file paths. Review and redact anything you do not want to share."
	echo "It does not intentionally collect passwords, private keys, or config secrets."
	echo "Note: Asterisk CLI errors can still return shell exit status 0; read the output."
} >"$report"

run "Operating system" cat /etc/os-release
run "Kernel and architecture" uname -a
run "Node hostname" hostnamectl --static
run "Network interfaces (addresses may be sensitive)" ip -brief address
run "Network routes (addresses may be sensitive)" ip route

run_sudo "Asterisk version" asterisk -rx 'core show version'
run_sudo "Loaded PJSIP modules" asterisk -rx 'module show like pjsip'
run_sudo "Loaded WebSocket modules" asterisk -rx 'module show like websocket'
run_sudo "Loaded HTTP modules" asterisk -rx 'module show like http'
run_sudo "Asterisk HTTP server status" asterisk -rx 'http show status'
run_sudo "PJSIP transports" asterisk -rx 'pjsip show transports'
run_sudo "Asterisk core settings" asterisk -rx 'core show settings'
run_sudo "Installed PJSIP/WebSocket/RTP module files" \
	find /usr/lib -path '*/asterisk/modules/*' -type f \
	\( -name 'chan_pjsip.so' -o -name 'res_pjsip*.so' \
	-o -name 'res_http_websocket.so' -o -name 'res_websocket_client.so' \
	-o -name 'res_rtp_asterisk.so' \) -printf '%M %u:%g %p\n'

run_sudo "Listening TCP sockets" ss -lntp
run_sudo "Listening UDP sockets" ss -lnup

run_sudo "Relevant Asterisk HTTP/TLS settings (values are paths/addresses only)" \
	grep -nE '^[[:space:]]*(enabled|bindaddr|bindport|tlsenable|tlscertfile|tlsprivatekey|tlscipher)[[:space:]]*=' \
	/etc/asterisk/http.conf
run_sudo "Relevant RTP/ICE settings" \
	grep -nE '^[[:space:]]*(rtpstart|rtpend|icesupport|stunaddr|turnaddr|strictrtp)[[:space:]]*=' \
	/etc/asterisk/rtp.conf
run_sudo "PJSIP/WebSocket module load directives" \
	grep -nE '^[[:space:]]*(load|noload)[[:space:]]*=.*(pjsip|websocket|rtp)' \
	/etc/asterisk/modules.conf
run_sudo "Apache certificate directive paths" \
	grep -RniE '^[[:space:]]*SSLCertificate(File|KeyFile)[[:space:]]+' \
	/etc/apache2/sites-enabled /etc/apache2/conf-enabled
run_sudo "Asterisk certificate/key file metadata (no file contents)" \
	find /etc/asterisk -maxdepth 3 -type f \
	\( -name '*.pem' -o -name '*.crt' -o -name '*.key' \) \
	-printf '%M %u:%g %p\n'
run_sudo "Asterisk access to ASL3 snakeoil certificate and key (if present)" \
	bash -c 'for f in /etc/ssl/certs/ssl-cert-snakeoil.pem /etc/ssl/private/ssl-cert-snakeoil.key; do
		if [[ -e $f ]]; then
			stat -c "%A %U:%G %n" "$f"
			if runuser -u asterisk -- test -r "$f"; then
				echo "asterisk user can read $f"
			else
				echo "asterisk user cannot read $f"
			fi
		else
			echo "not found: $f"
		fi
	done'

run_sudo "Asterisk service state" systemctl is-active asterisk
run_sudo "Apache service state" systemctl is-active apache2
run_sudo "Lighttpd service state" systemctl is-active lighttpd
if command -v ufw >/dev/null 2>&1; then
	run_sudo "UFW firewall status" ufw status
else
	printf '\n### UFW firewall status\nUFW is not installed; this does not establish whether another firewall is active.\n' \
		>>"$report"
fi

printf '\nReport saved to: %s\n' "$report"
printf 'Review and redact hostnames/IPs/node numbers before sharing the report.\n'
