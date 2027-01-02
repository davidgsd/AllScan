# Web Transceiver SIP test utility

`web-xcvr-test.html` is a standalone browser test page for SIP over WSS and
WebRTC audio. It supports manually entered WSS URL, SIP domain, username, and
password, plus test calls to echo extension 700 and local-node extension 701.
It is a diagnostic utility, not a general-purpose SIP phone or installer.

The page is not protected by a login. Use a temporary SIP account with
permissions limited to the test extensions, serve the page over trusted HTTPS,
and do not use production credentials. The SIP password is entered in the
browser and used for SIP registration.

## Requirements

- Asterisk with PJSIP WebSocket over TLS enabled at `/ws`.
- A trusted/test certificate acceptable to the browser for both the web page
  and the WSS hostname.
- A PJSIP WebRTC endpoint with `dtmf_mode=info`, a temporary password, and a
  restricted dialplan context.
- `res_pjsip_dtmf_info.so` loaded to pass SIP INFO DTMF to the channel.
- Browser microphone permission and a working WebRTC UDP media path.

The repository includes JsSIP v3.10.1 in `js/jssip.min.js`. Its source URL and
MIT license are recorded in the file header.

This utility authenticates the browser to Asterisk with a dedicated PJSIP
username and password. That is separate from AllStarLink ASL002 AppAuth, which
authenticates an IAX2 connection to AllStarLink using a portal callsign,
password, installation UUIDv4 `client-id`, and a fresh single-use token. The
SIP password cannot replace or be presented as an ASL002 IAX token.

## Install and run

Copy the test page and its script to a web-served directory that preserves
their relative paths, and place `js/jssip.min.js` in that web root's `js/`
directory. For example, if the page is served from `WEBROOT/asterisk/`, the
library must be served from `WEBROOT/js/`.

Open `web-xcvr-test.html` over HTTPS, enter the WSS URL, SIP domain, test
username, and password, then click **Register**. After registration, choose
**Call Echo (700)** to verify microphone uplink and receive audio. Choose
**Call Local ASL Node (701)** to test radio receive audio and PTT. The PTT
control is available only after that call is established; it sends `*99` to
key and `#` to unkey, and resets off when the call ends.

Only add extension 701 to the restricted test context after verifying the
local node number and confirming that transmission is authorized and safe:

```ini
exten => 701,1,Answer()
 same => n,Rpt(LOCAL_NODE_NUMBER,P)
 same => n,Hangup()
```

Replace `LOCAL_NODE_NUMBER` with the intended local node number. Keep the echo
route and any other required test extensions in the same restricted context.
Do not give this endpoint a general outbound context.

## Troubleshooting

The read-only `web-xcvr-check.sh` script collects Asterisk version, module,
network, and certificate diagnostics. Review its report for hostnames, IP
addresses, and paths before sharing it; it does not print private-key
contents.

- **Registration fails:** verify the SIP username/password, AOR, endpoint
  identification, WSS port, and that the browser accepts the TLS certificate.
- **Call fails with Not Found:** check the endpoint's configured dialplan
  context and confirm the requested extension is loaded there.
- **Call connects but has no audio:** inspect the browser's WebRTC diagnostics
  and verify the selected ICE candidate pair and RTP firewall path.
- **PTT does not key:** confirm SIP INFO requests receive successful SIP
  responses, `dtmf_mode=info` is active, and `res_pjsip_dtmf_info.so` is loaded.
  Then verify the `Rpt()` route and local node number.

Do not expose the WSS, SIP, or RTP test ports to the public Internet unless
they are intentionally secured and the network path has been tested.

## Remove after testing

Remove the standalone HTML and JavaScript page, temporary SIP credentials,
test endpoint, test dialplan routes, and any temporary firewall rules. Remove
the JsSIP bundle only after confirming no other local browser client uses it.
